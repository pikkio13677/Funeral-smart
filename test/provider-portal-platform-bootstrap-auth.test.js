'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createPostgresInvitationRouter = require('../provider-portal-invitation-routes');

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

async function invokeBootstrap(pool, user) {
  const router = createPostgresInvitationRouter({
    pool,
    authenticate: (_req, _res, next) => next(),
    sendInvitationEmail: async () => true,
    publicAppUrl: 'https://portal.example.test'
  });
  const route = router.stack.find(layer => layer.route?.path === '/providers/:providerId/invitations');
  assert.ok(route);
  const req = { user, params: { providerId: 'not-a-uuid' }, body: {} };
  const res = response();
  let passed = false;
  await route.route.stack[0].handle(req, res, () => { passed = true; });
  if (passed) {
    await route.route.stack.at(-1).handle(req, res, error => { throw error; });
  }
  return res;
}

test('legacy admin without active platform_access cannot provision a provider invitation', async () => {
  const pool = {
    async query(sql, values) {
      assert.match(sql, /FROM platform_access/);
      assert.deepEqual(values, ['user-admin', ['owner']]);
      return { rowCount: 0, rows: [] };
    },
    async connect() { assert.fail('denied caller must not open a transaction'); }
  };
  const res = await invokeBootstrap(pool, { id: 'user-admin', role: 'admin' });
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /Permessi di piattaforma insufficienti/);
});

test('platform owner without MFA cannot provision a provider invitation', async () => {
  const pool = {
    async query() {
      return { rowCount: 1, rows: [{ role: 'owner', mfaEnabled: false }] };
    },
    async connect() { assert.fail('denied caller must not open a transaction'); }
  };
  const res = await invokeBootstrap(pool, { id: 'user-owner', role: 'admin' });
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /verifica in due passaggi/);
});

test('active platform owner with MFA passes platform authorization before provider bootstrap validation', async () => {
  const pool = {
    async query() {
      return { rowCount: 1, rows: [{ role: 'owner', mfaEnabled: true }] };
    },
    async connect() { assert.fail('invalid provider UUID must stop before opening a transaction'); }
  };
  const res = await invokeBootstrap(pool, { id: 'user-owner', role: 'operator' });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /Identificativo impresa non valido/);
});
