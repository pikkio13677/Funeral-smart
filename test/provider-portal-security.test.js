'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createProviderPortalSecurity = require('../provider-portal-security');

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('provider portal mutation rejects foreign Origin and requires configured HTTPS origin', () => {
  const security = createProviderPortalSecurity({ dialect: 'mariadb', async query() { throw new Error('not expected'); } }, {
    PUBLIC_APP_URL: 'https://portal.example.test'
  });
  const denied = response();
  security.requireSameOrigin({ method: 'POST', get: () => 'https://attacker.example' }, denied, () => assert.fail('foreign origin must stop'));
  assert.equal(denied.statusCode, 403);
  const missing = response();
  const invalid = createProviderPortalSecurity({ async query() {} }, { PUBLIC_APP_URL: 'http://portal.example.test' });
  invalid.requireSameOrigin({ method: 'POST', get: () => 'http://portal.example.test' }, missing, () => assert.fail('HTTP origin must stop'));
  assert.equal(missing.statusCode, 503);
});

test('provider portal safe methods do not require Origin header', () => {
  const security = createProviderPortalSecurity({ async query() {} }, { PUBLIC_APP_URL: 'https://portal.example.test' });
  let continued = false;
  security.requireSameOrigin({ method: 'GET', get: () => undefined }, response(), () => { continued = true; });
  assert.equal(continued, true);
});

test('MariaDB provider_admin without MFA is denied; invitee without membership can accept invite', async () => {
  let sql = '';
  const pool = {
    dialect: 'mariadb',
    async query(statement) { sql = statement; return { rowCount: 1, rows: [{ role: 'provider_admin', mfaEnabled: 0 }] }; }
  };
  const security = createProviderPortalSecurity(pool);
  const denied = response();
  await security.requireProviderAdminMfa({ user: { id: 'admin-user' } }, denied, () => assert.fail('MFA must be required'));
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.body.code, 'PROVIDER_ADMIN_MFA_REQUIRED');
  assert.match(sql, /provider_user_access/);
  const noMembershipPool = { dialect: 'mariadb', async query() { return { rowCount: 0, rows: [] }; } };
  let continued = false;
  await createProviderPortalSecurity(noMembershipPool).requireProviderAdminMfa(
    { user: { id: 'new-invitee' } }, response(), () => { continued = true; }
  );
  assert.equal(continued, true);
});

test('provider_admin with MFA and ordinary operator pass the MFA gate', async () => {
  const pool = { dialect: 'postgres', async query() { return { rowCount: 1, rows: [{ role: 'provider_admin', mfaEnabled: true }] }; } };
  let continued = false;
  await createProviderPortalSecurity(pool).requireProviderAdminMfa(
    { user: { id: 'admin-user' } }, response(), () => { continued = true; }
  );
  assert.equal(continued, true);
});

test('provider MFA lookup errors fail closed through Express error handling', async () => {
  const security = createProviderPortalSecurity({ async query() { throw new Error('db unavailable'); } });
  let caught;
  await security.requireProviderAdminMfa({ user: { id: 'admin-user' } }, response(), error => { caught = error; });
  assert.match(caught.message, /db unavailable/);
});
