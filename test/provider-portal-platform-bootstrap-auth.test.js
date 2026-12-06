'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createPostgresInvitationRouter = require('../provider-portal-invitation-routes');
const createMariaDbInvitationRouter = require('../provider-portal-invitation-routes-mariadb');

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

async function invokeBootstrap({ dialect, user, grant }) {
  const pool = {
    dialect,
    async query(sql, values) {
      assert.match(sql, /FROM platform_access/);
      if (dialect === 'mariadb') assert.deepEqual(values, [user.id, 'owner']);
      else assert.deepEqual(values, [user.id, ['owner']]);
      return grant;
    },
    async connect() { assert.fail('authorization/UUID rejection must happen before opening a transaction'); },
    async transaction() { assert.fail('authorization/UUID rejection must happen before opening a transaction'); }
  };
  const options = {
    pool,
    authenticate: (_req, _res, next) => next(),
    sendInvitationEmail: async () => true,
    publicAppUrl: 'https://portal.example.test'
  };
  const router = dialect === 'mariadb'
    ? createMariaDbInvitationRouter(options)
    : createPostgresInvitationRouter(options);
  const route = router.stack.find(layer => layer.route?.path === '/providers/:providerId/invitations');
  assert.ok(route);
  const req = { user, params: { providerId: 'not-a-uuid' }, body: {} };
  const res = response();
  let passed = false;
  await route.route.stack[0].handle(req, res, () => { passed = true; });
  if (passed) await route.route.stack.at(-1).handle(req, res, error => { throw error; });
  return res;
}

for (const dialect of ['postgres', 'mariadb']) {
  test(dialect + ': legacy admin without active platform_access cannot provision a provider invitation', async () => {
    const res = await invokeBootstrap({
      dialect,
      user: { id: 'user-admin', role: 'admin' },
      grant: { rowCount: 0, rows: [] }
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /Permessi di piattaforma insufficienti/);
  });

  test(dialect + ': platform owner without MFA cannot provision a provider invitation', async () => {
    const res = await invokeBootstrap({
      dialect,
      user: { id: 'user-owner', role: 'admin' },
      grant: { rowCount: 1, rows: [{ role: 'owner', mfaEnabled: dialect === 'mariadb' ? 0 : false }] }
    });
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /verifica in due passaggi/);
  });

  test(dialect + ': active platform owner with MFA passes authorization independently of app_users.role', async () => {
    const res = await invokeBootstrap({
      dialect,
      user: { id: 'user-owner', role: 'operator' },
      grant: { rowCount: 1, rows: [{ role: 'owner', mfaEnabled: dialect === 'mariadb' ? 1 : true }] }
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Identificativo impresa non valido/);
  });
}
