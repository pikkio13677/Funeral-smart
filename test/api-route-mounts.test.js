'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mountApiRouters = require('../api-route-mounts');

function fixtures(enabled, approved = enabled) {
  const mounts = [];
  const app = { use(path, ...handlers) { mounts.push({ path, handlers }); } };
  const pool = {
    async query() { return { rowCount: 0, rows: [] }; },
    async connect() { throw new Error('No connection expected while mounting routers.'); }
  };
  const auth = {
    router: express.Router(),
    authenticate(_req, _res, next) { next(); },
    authorize(_req, _res, next) { next(); }
  };
  const rateLimit = () => (_req, _res, next) => next();
  const emailNotifications = { async notifyCompanyInvitation() { return true; } };
  const result = mountApiRouters({
    app, pool, auth, emailNotifications, rateLimit,
    env: {
      ENABLE_MULTI_TENANT: enabled ? 'true' : 'false',
      MULTI_TENANT_CUTOVER_APPROVED: approved ? 'true' : 'false',
      PUBLIC_APP_URL: 'https://example.invalid'
    }
  });
  return { mounts, result };
}

test('legacy mode mounts only the existing authentication router', () => {
  const { mounts, result } = fixtures(false);
  assert.equal(result.multiTenantEnabled, false);
  assert.equal(mounts.length, 1);
  assert.equal(mounts[0].path, '/api/v1/auth');
  assert.equal(mounts.some(item => item.path === '/api/v1/platform'), false);
});

test('tenant mode mounts company, tenant and platform APIs on separate prefixes', () => {
  const { mounts, result } = fixtures(true);
  assert.equal(result.multiTenantEnabled, true);
  assert.equal(mounts.filter(item => item.path === '/api/v1/auth').length, 3);
  assert.equal(mounts.filter(item => item.path === '/api/v1/admin').length, 1);
  assert.equal(mounts.filter(item => item.path === '/api/v1/platform').length, 2);
  assert.equal(mounts.find(item => item.path === '/api/v1/admin').handlers[0], result.tenantApi.router);
  assert.equal(result.tenantApi.router.stack[0].handle.name, 'authenticate');
  assert.ok(result.marketplaceRouter);
  assert.ok(mounts.some(item => item.path === '/api/v1/platform' && item.handlers[0] === result.marketplaceRouter));
});

test('tenant mode refuses to mount without explicit cutover approval', () => {
  assert.throws(
    () => fixtures(true, false),
    /MULTI_TENANT_CUTOVER_APPROVED/
  );
});

test('tenant mode blocks legacy global user administration before auth routes', () => {
  const { result } = fixtures(true);
  const guard = result.authRouter.stack[0].handle;
  let statusCode;
  let payload;
  guard({ path: '/users' }, {
    status(code) { statusCode = code; return this; },
    json(body) { payload = body; return this; }
  }, () => assert.fail('global user route should be blocked'));
  assert.equal(statusCode, 404);
  assert.match(payload.error, /gestione globale degli utenti/);
});

test('tenant mode leaves ordinary authentication endpoints reachable', () => {
  const { result } = fixtures(true);
  const guard = result.authRouter.stack[0].handle;
  let continued = false;
  guard({ path: '/login' }, {}, () => { continued = true; });
  assert.equal(continued, true);
});


test('tenant mode blocks URL-encoded global user administration paths', () => {
  const { result } = fixtures(true);
  const guard = result.authRouter.stack[0].handle;
  let statusCode;
  guard({ path: '/us%65rs' }, {
    status(code) { statusCode = code; return this; },
    json() { return this; }
  }, () => assert.fail('encoded global user route should be blocked'));
  assert.equal(statusCode, 404);
});


test('platform console gate can mount without enabling tenant routes and fails closed on missing schema', async () => {
  const app = express();
  const pool = {
    async query() { return { rowCount: 1, rows: [{ app_users: true, companies: false, company_memberships: true, platform_access: true, platform_audit_log: true, inquiries: true, providers: true, provider_applications: true, price_lists: true, service_types: true, inquiry_provider_assignments: true }] }; },
    async connect() { throw new Error('No write connection expected.'); }
  };
  const auth = {
    router: express.Router(),
    authenticate(_req, _res, next) { next(); },
    authorize(_req, _res, next) { next(); }
  };
  const rateLimit = () => (_req, _res, next) => next();
  const result = mountApiRouters({
    app, pool, auth, rateLimit,
    env: { NODE_ENV: 'test', ENABLE_MULTI_TENANT: 'false', MULTI_TENANT_CUTOVER_APPROVED: 'false', ENABLE_PLATFORM_CONSOLE: 'true' }
  });
  assert.equal(result.multiTenantEnabled, false);
  assert.equal(result.platformConsoleEnabled, true);
  assert.ok(result.platformRouter);
  assert.ok(result.marketplaceRouter);
  const server = require('node:http').createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/platform/companies');
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /schema richiesto non disponibile/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('platform console remains disabled by default and in production', () => {
  const disabled = fixtures(false);
  assert.equal(disabled.result.platformConsoleEnabled, false);
  assert.equal(disabled.mounts.some(item => item.path === '/api/v1/platform'), false);

  const app = express();
  const auth = { router: express.Router(), authenticate(_req, _res, next) { next(); } };
  const result = mountApiRouters({
    app,
    pool: { async query() { throw new Error('Must not query when disabled.'); }, async connect() { throw new Error('unexpected'); } },
    auth,
    rateLimit: () => (_req, _res, next) => next(),
    env: { NODE_ENV: 'production', ENABLE_MULTI_TENANT: 'false', MULTI_TENANT_CUTOVER_APPROVED: 'false', ENABLE_PLATFORM_CONSOLE: 'true' }
  });
  assert.equal(result.platformConsoleEnabled, false);
  assert.equal(result.platformRouter, null);
});
