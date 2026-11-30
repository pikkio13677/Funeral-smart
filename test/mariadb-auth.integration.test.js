'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createAuth = require('../auth');
const createPlatformAccess = require('../platform-access');
const createPlatformCompanyRouter = require('../platform-company-routes');
const createProviderPortalSecurity = require('../provider-portal-security');

const connectionUrl = process.env.MARIADB_TEST_URL;

function response() {
  return {
    statusCode: 200, body: null, cookies: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    cookie(name, value) { this.cookies[name] = value; return this; },
    clearCookie(name) { delete this.cookies[name]; return this; }
  };
}

function routeHandler(router, routePath, method) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, 'missing route ' + method.toUpperCase() + ' ' + routePath);
  return layer.route.stack.at(-1).handle;
}

test('MariaDB auth bootstrap, login, session and platform MFA gate', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: auth integration test requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 2, acquireTimeout: 10000
  });
  const adapter = createMariaDbAdapter(pool);
  const auth = createAuth(adapter);
  const platform = createPlatformAccess(adapter);
  const platformCompanyId = crypto.randomUUID();
  const providerId = crypto.randomUUID();
  const testId = crypto.randomUUID();
  let userId = null;
  const username = 'auth-maria-' + testId.slice(0, 8);
  const oldToken = process.env.BOOTSTRAP_ADMIN_TOKEN;
  const bootstrapToken = 'maria-db-isolated-bootstrap-token-2026';
  process.env.BOOTSTRAP_ADMIN_TOKEN = bootstrapToken;

  try {
    const bootstrapResponse = response();
    await routeHandler(auth.router, '/bootstrap', 'post')({
      body: { token: bootstrapToken, username, displayName: 'MariaDB Auth Test', password: 'a-test-password-that-is-long-enough' },
      ip: '127.0.0.1'
    }, bootstrapResponse, error => { throw error; });
    assert.equal(bootstrapResponse.statusCode, 201);
    assert.equal(bootstrapResponse.body.data.role, 'platform_owner');
    const createdId = bootstrapResponse.body.data.id;
    userId = createdId;

    const duplicateBootstrap = response();
    await routeHandler(auth.router, '/bootstrap', 'post')({
      body: { token: bootstrapToken, username: username + '-second', displayName: 'Second Owner', password: 'a-test-password-that-is-long-enough' },
      ip: '127.0.0.1'
    }, duplicateBootstrap, error => { throw error; });
    assert.equal(duplicateBootstrap.statusCode, 409);

    const loginResponse = response();
    await routeHandler(auth.router, '/login', 'post')({
      body: { username, password: 'a-test-password-that-is-long-enough' }
    }, loginResponse, error => { throw error; });
    assert.equal(loginResponse.statusCode, 200);
    assert.ok(loginResponse.cookies.fs_session);

    const authReq = { cookies: { fs_session: loginResponse.cookies.fs_session }, path: '/me' };
    const authRes = response();
    let authError = null;
    await auth.authenticate(authReq, authRes, error => { authError = error || null; });
    assert.equal(authError, null);
    assert.equal(authReq.user.id, createdId);
    assert.equal(authReq.user.role, 'platform_owner');

    // Exercise the real fs_session cookie through the provider-admin MFA gate.
    await adapter.query(
      "INSERT INTO providers (id,business_name,vat_number,city,status,verification_date) VALUES (?,?,?,?, 'verified', NOW(3))",
      [providerId, 'Provider MFA Integration Test', 'MFA' + testId.replace(/-/g, '').slice(0, 17), 'Roma']
    );
    await adapter.query(
      "INSERT INTO provider_user_access (id,provider_id,user_id,role,status) VALUES (?,?,?,'provider_admin','active')",
      [crypto.randomUUID(), providerId, createdId]
    );
    const membershipCheck = await adapter.query(
      "SELECT access.role, u.totp_enabled_at AS mfaAt, provider.status AS providerStatus FROM provider_user_access access JOIN providers provider ON provider.id=access.provider_id JOIN app_users u ON u.id=access.user_id WHERE access.provider_id=? AND access.user_id=?",
      [providerId, createdId]
    );
    assert.equal(membershipCheck.rowCount, 1);
    assert.equal(membershipCheck.rows[0].role, 'provider_admin');
    assert.equal(membershipCheck.rows[0].providerStatus, 'verified');
    assert.equal(membershipCheck.rows[0].mfaAt, null);
    const providerSecurity = createProviderPortalSecurity(adapter);
    const mfaDenied = response();
    let mfaNextError = null;
    await providerSecurity.requireProviderAdminMfa(authReq, mfaDenied, error => { mfaNextError = error || null; });
    assert.equal(mfaNextError, null);
    assert.equal(mfaDenied.statusCode, 403);
    assert.equal(mfaDenied.body.code, 'PROVIDER_ADMIN_MFA_REQUIRED');
    await adapter.query('UPDATE app_users SET totp_enabled_at = NOW(3) WHERE id = ?', [createdId]);
    let mfaAllowed = false;
    await providerSecurity.requireProviderAdminMfa(authReq, response(), error => { mfaNextError = error || null; mfaAllowed = !error; });
    assert.equal(mfaNextError, null);
    assert.equal(mfaAllowed, true);

    const meResponse = response();
    routeHandler(auth.router, '/me', 'get')(authReq, meResponse);
    assert.equal(meResponse.body.data.id, createdId);

    const deniedAccess = response();
    let nextError = null;
    await platform.requirePlatformRole('owner')({ user: { id: createdId } }, deniedAccess, error => { nextError = error || null; });
    assert.equal(nextError, null);
    assert.equal(deniedAccess.statusCode, 403);

    await adapter.query('UPDATE app_users SET totp_enabled_at = NOW(3) WHERE id = ?', [createdId]);
    await adapter.query('INSERT INTO companies (id, legal_name, city, status) VALUES (?, ?, ?, ?)', [platformCompanyId, 'Company Platform Test', 'Roma', 'active']);
    const platformCompanyRouter = createPlatformCompanyRouter(adapter, {
      authenticate: (_req, _res, next) => next(),
      requirePlatformRole: () => (_req, _res, next) => next()
    });
    const companyList = response();
    await routeHandler(platformCompanyRouter, '/companies', 'get')({ query: { status: 'active', q: 'platform', limit: '10' } }, companyList, error => { throw error; });
    assert.ok(companyList.body.data.some(row => row.id === platformCompanyId));
    const companyDetail = response();
    await routeHandler(platformCompanyRouter, '/companies/:companyId', 'get')({ params: { companyId: platformCompanyId } }, companyDetail, error => { throw error; });
    assert.equal(companyDetail.body.data.legalName, 'Company Platform Test');
    assert.equal(Number(companyDetail.body.data.memberCount), 0);
    const companyMembers = response();
    await routeHandler(platformCompanyRouter, '/companies/:companyId/members', 'get')({ params: { companyId: platformCompanyId }, query: { limit: '10' } }, companyMembers, error => { throw error; });
    assert.equal(companyMembers.body.data.length, 0);
    const statusChange = response();
    await routeHandler(platformCompanyRouter, '/companies/:companyId/status', 'patch')({
      params: { companyId: platformCompanyId },
      body: { status: 'suspended', reason: 'Sospensione di test controllata' },
      user: { id: createdId, username }, ip: '127.0.0.1'
    }, statusChange, error => { throw error; });
    assert.equal(statusChange.body.data.status, 'suspended');
    const platformAudit = response();
    await routeHandler(platformCompanyRouter, '/audit', 'get')({
      query: { resource: 'company', resourceId: platformCompanyId, limit: '10' }
    }, platformAudit, error => { throw error; });
    assert.equal(platformAudit.body.data[0].action, 'platform.company.suspended');

    const allowedAccess = response();
    const platformReq = { user: { id: createdId } };
    await platform.requirePlatformRole('owner')(platformReq, allowedAccess, error => { nextError = error || null; });
    assert.equal(nextError, null);
    assert.equal(platformReq.platformAccess.role, 'owner');

    const counts = await adapter.query(
      'SELECT (SELECT COUNT(*) FROM app_sessions WHERE user_id = ?) AS sessions, (SELECT COUNT(*) FROM audit_log WHERE user_id = ?) AS auditRows',
      [createdId, createdId]
    );
    assert.equal(Number(counts.rows[0].sessions), 1);
    assert.ok(Number(counts.rows[0].auditRows) >= 2);
  } finally {
    if (userId) {
      await adapter.query('DELETE FROM provider_user_access WHERE provider_id = ? AND user_id = ?', [providerId, userId]);
      await adapter.query('DELETE FROM providers WHERE id = ?', [providerId]);
      await adapter.query('DELETE FROM platform_audit_log WHERE resource_id = ?', [platformCompanyId]);
      await adapter.query('DELETE FROM companies WHERE id = ?', [platformCompanyId]);
      await adapter.query('DELETE FROM app_sessions WHERE user_id = ?', [userId]);
      await adapter.query('DELETE FROM audit_log WHERE user_id = ?', [userId]);
      await adapter.query('DELETE FROM platform_access WHERE user_id = ?', [userId]);
      await adapter.query('UPDATE platform_bootstrap_state SET consumed_at = NULL, consumed_by = NULL WHERE singleton = 1');
      await adapter.query('DELETE FROM app_users WHERE id = ?', [userId]);
    }
    if (oldToken === undefined) delete process.env.BOOTSTRAP_ADMIN_TOKEN;
    else process.env.BOOTSTRAP_ADMIN_TOKEN = oldToken;
    await adapter.close();
  }
});
