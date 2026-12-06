'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createTenantContext = require('../tenant-context');
const createCompanyContextRouter = require('../company-context-routes');

const connectionUrl = process.env.MARIADB_TEST_URL;

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function tokenHash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function routeHandler(router, routePath, method) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, 'missing route ' + method.toUpperCase() + ' ' + routePath);
  return layer.route.stack[0].handle;
}

test('MariaDB identity schema enforces active tenant session context', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: identity integration test requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 2, acquireTimeout: 10000
  });
  const adapter = createMariaDbAdapter(pool);
  const userId = crypto.randomUUID();
  const companyId = crypto.randomUUID();
  const membershipId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  const hash = tokenHash(sessionToken);
  const tenantContext = createTenantContext(adapter, tokenHash);

  try {
    await adapter.query(
      'INSERT INTO app_users (id, username, display_name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      [userId, 'tenant-context-' + userId.slice(0, 8), 'Tenant Test', 'not-a-real-password-hash', 'manager']
    );
    await adapter.query(
      'INSERT INTO companies (id, legal_name, status) VALUES (?, ?, ?)',
      [companyId, 'Company Test', 'active']
    );
    await adapter.query(
      'INSERT INTO company_memberships (id, company_id, user_id, role, status) VALUES (?, ?, ?, ?, ?)',
      [membershipId, companyId, userId, 'manager', 'active']
    );
    await adapter.query(
      'INSERT INTO app_sessions (id, user_id, token_hash, active_membership_id, expires_at) VALUES (?, ?, ?, NULL, DATE_ADD(NOW(3), INTERVAL 1 DAY))',
      [sessionId, userId, hash]
    );

    const companyContextRouter = createCompanyContextRouter(
      adapter,
      (_req, _res, next) => next(),
      tokenHash
    );
    const companiesResponse = response();
    await routeHandler(companyContextRouter, '/companies', 'get')(
      { user: { id: userId } }, companiesResponse, error => { throw error; }
    );
    assert.equal(companiesResponse.body.data.length, 1);
    assert.equal(companiesResponse.body.data[0].id, companyId);

    const selectionResponse = response();
    await routeHandler(companyContextRouter, '/active-company', 'post')({
      user: { id: userId },
      cookies: { fs_session: sessionToken },
      body: { companyId }
    }, selectionResponse, error => { throw error; });
    assert.equal(selectionResponse.statusCode, 200);
    assert.equal(selectionResponse.body.data.membershipId, membershipId);
    const selectedSession = await adapter.query(
      'SELECT active_membership_id AS activeMembershipId FROM app_sessions WHERE id = ?',
      [sessionId]
    );
    assert.equal(selectedSession.rows[0].activeMembershipId, membershipId);

    const req = { user: { id: userId, mfaEnabled: true }, cookies: { fs_session: sessionToken } };
    const res = response();
    let nextError = null;
    await tenantContext(req, res, error => { nextError = error || null; });
    assert.equal(nextError, null);
    assert.deepEqual(req.tenant, { membershipId, companyId, role: 'manager' });

    await adapter.query('UPDATE company_memberships SET status = ? WHERE id = ? AND company_id = ?', ['suspended', membershipId, companyId]);
    const deniedReq = { user: { id: userId, mfaEnabled: true }, cookies: { fs_session: sessionToken } };
    const deniedRes = response();
    await tenantContext(deniedReq, deniedRes, error => { nextError = error || null; });
    assert.equal(nextError, null);
    assert.equal(deniedRes.statusCode, 403);
    assert.equal(deniedReq.tenant, undefined);
  } finally {
    await adapter.query('DELETE FROM app_sessions WHERE id = ?', [sessionId]);
    await adapter.query('DELETE FROM company_memberships WHERE id = ?', [membershipId]);
    await adapter.query('DELETE FROM companies WHERE id = ?', [companyId]);
    await adapter.query('DELETE FROM app_users WHERE id = ?', [userId]);
    await adapter.close();
  }
});
