'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createTenantInvitationRouter = require('../tenant-invitation-routes');
const createTenantInvitationRegistrationRouter = require('../tenant-invitation-registration-routes');

const connectionUrl = process.env.MARIADB_TEST_URL;

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function routeHandler(router, routePath, method) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, 'missing route ' + method.toUpperCase() + ' ' + routePath);
  return layer.route.stack.at(-1).handle;
}

test('MariaDB tenant invitations create, accept and revoke with email stub only', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: invitation integration test requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 2, acquireTimeout: 10000
  });
  const adapter = createMariaDbAdapter(pool);
  const ids = { company: crypto.randomUUID(), admin: crypto.randomUUID(), invited: crypto.randomUUID(), membership: crypto.randomUUID() };
  const registeredUsername = 'invite-register-' + crypto.randomUUID().slice(0, 8);
  const tenant = { companyId: ids.company, membershipId: ids.membership, role: 'admin' };
  const reqBase = { tenant, user: { id: ids.admin, username: 'invite-admin' }, ip: '127.0.0.1' };
  const sent = [];
  const router = createTenantInvitationRouter({
    pool: adapter,
    publicAppUrl: 'https://funeralsmart.test',
    sendInvitationEmail: async message => { sent.push(message); }
  });

  try {
    await adapter.query(
      'INSERT INTO app_users (id, username, display_name, password_hash, role) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
      [ids.admin, 'invite-admin-' + ids.admin.slice(0, 8), 'Invite Admin', 'test-hash', 'admin',
       ids.invited, 'invite-user-' + ids.invited.slice(0, 8), 'Invited User', 'test-hash', 'operator']
    );
    await adapter.query('INSERT INTO companies (id, legal_name, status) VALUES (?, ?, ?)', [ids.company, 'Azienda Inviti Test', 'active']);
    await adapter.query(
      'INSERT INTO company_memberships (id, company_id, user_id, role, status) VALUES (?, ?, ?, ?, ?)',
      [ids.membership, ids.company, ids.admin, 'admin', 'active']
    );

    const created = response();
    await routeHandler(router, '/company/invitations', 'post')({
      ...reqBase, body: { email: 'nuovo.membro@example.test', role: 'manager' }
    }, created, error => { throw error; });
    assert.equal(created.statusCode, 201);
    assert.equal(sent.length, 1);
    const token = new URL(sent[0].invitationUrl).searchParams.get('token');
    assert.ok(token);

    const accepted = response();
    await routeHandler(router.acceptanceRouter, '/company/invitations/accept', 'post')({
      user: { id: ids.invited }, body: { token }
    }, accepted, error => { throw error; });
    assert.equal(accepted.statusCode, 201);
    assert.equal(accepted.body.data.companyId, ids.company);

    const invitedUser = await adapter.query('SELECT email, email_verified_at AS emailVerifiedAt FROM app_users WHERE id = ?', [ids.invited]);
    assert.equal(invitedUser.rows[0].email, 'nuovo.membro@example.test');
    assert.ok(invitedUser.rows[0].emailVerifiedAt);

    const list = response();
    await routeHandler(router, '/company/invitations', 'get')({ ...reqBase }, list, error => { throw error; });
    assert.equal(list.body.data[0].status, 'accepted');

    const registrationInvite = response();
    await routeHandler(router, '/company/invitations', 'post')({
      ...reqBase, body: { email: 'nuovo.account@example.test', role: 'operator' }
    }, registrationInvite, error => { throw error; });
    assert.equal(registrationInvite.statusCode, 201);
    const registrationToken = new URL(sent[1].invitationUrl).searchParams.get('token');
    const registrationRouter = createTenantInvitationRegistrationRouter({
      pool: adapter,
      passwordHasher: async () => 'test-only-password-hash'
    });
    const registration = response();
    await routeHandler(registrationRouter, '/invitation/register', 'post')({
      body: { token: registrationToken, username: registeredUsername, displayName: 'Nuovo Account', password: 'a-test-password-that-is-long-enough' }
    }, registration, error => { throw error; });
    assert.equal(registration.statusCode, 201);
    assert.equal(registration.body.data.username, registeredUsername);

    const second = response();
    await routeHandler(router, '/company/invitations', 'post')({
      ...reqBase, body: { email: 'altro.membro@example.test', role: 'operator' }
    }, second, error => { throw error; });
    assert.equal(second.statusCode, 201);
    const revoke = response();
    await routeHandler(router, '/company/invitations/:invitationId/revoke', 'post')({
      ...reqBase, params: { invitationId: second.body.data.id }
    }, revoke, error => { throw error; });
    assert.equal(revoke.statusCode, 200);

    const statuses = await adapter.query('SELECT status FROM company_invitations WHERE company_id = ? ORDER BY created_at', [ids.company]);
    assert.deepEqual(statuses.rows.map(row => row.status), ['accepted', 'accepted', 'revoked']);
    assert.equal(sent.length, 3);
  } finally {
    await adapter.query('DELETE FROM audit_log WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM company_invitations WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM company_memberships WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM companies WHERE id = ?', [ids.company]);
    await adapter.query('DELETE FROM app_users WHERE id IN (?, ?)', [ids.admin, ids.invited]);
    await adapter.query('DELETE FROM app_users WHERE username = ?', [registeredUsername]);
    await adapter.close();
  }
});
