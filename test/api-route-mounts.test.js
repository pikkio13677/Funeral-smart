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

test('MariaDB staging mounts the platform console without enabling tenant cutover and keeps unconverted provider portal disabled', () => {
  const mounts = [];
  const app = { use(path, ...handlers) { mounts.push({ path, handlers }); } };
  const pool = {
    dialect: 'mariadb',
    async query() { return { rowCount: 0, rows: [] }; },
    async transaction(work) { return work({ query: this.query }); }
  };
  const auth = { router: express.Router(), authenticate(_req,_res,next){next();}, authorize(_req,_res,next){next();} };
  const result = mountApiRouters({
    app,pool,auth,rateLimit:()=> (_req,_res,next)=>next(),
    emailNotifications:{},
    env:{ENABLE_MULTI_TENANT:'false',ENABLE_PROVIDER_PORTAL:'true',PUBLIC_APP_URL:'https://example.invalid'}
  });
  assert.equal(result.multiTenantEnabled,false);
  assert.equal(result.providerPortal.enabled,false);
  assert.equal(mounts.filter(x=>x.path==='/api/v1/platform').length,2);
  assert.ok(result.platformRouter);
  assert.ok(result.marketplaceRouter);
  assert.equal(mounts.some(x=>x.path==='/api/v1/provider-portal'),false);
});


test('PostgreSQL provider portal mount applies rate limiting and rejects a foreign Origin before invitation mutation routes', async () => {
  const app = express();
  let rateLimitCalls = 0;
  let authCalls = 0;
  const pool = {
    dialect: 'postgres',
    async connect() { throw new Error('No database connection expected for a rejected Origin.'); },
    async query() {
      return { rowCount: 1, rows: [{
        providers: true,
        provider_user_access: true,
        provider_user_invitations: true,
        provider_inquiry_responses: true,
        provider_portal_audit_log: true,
        inquiry_provider_assignments: true,
        inquiries: true
      }] };
    }
  };
  const auth = {
    router: express.Router(),
    authenticate(req, _res, next) { authCalls++; req.user = { id: 'test-user', role: 'user' }; next(); }
  };
  const rateLimit = () => (_req, _res, next) => { rateLimitCalls++; next(); };
  mountApiRouters({
    app, pool, auth, rateLimit, emailNotifications: { async notifyProviderUserInvitation() {} },
    env: {
      ENABLE_MULTI_TENANT: 'false',
      ENABLE_PROVIDER_PORTAL: 'true',
      PUBLIC_APP_URL: 'https://portal.example.invalid'
    }
  });
  const server = require('node:http').createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/provider-portal/invitations/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
      body: JSON.stringify({ token: 'x'.repeat(48) })
    });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /Origine della richiesta non autorizzata/);
    assert.equal(rateLimitCalls, 1);
    assert.equal(authCalls, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});


test('provider portal mount enforces provider-admin MFA after cookie authentication and keeps rate limiting active', async () => {
  const app = express();
  let rateLimitCalls = 0;
  let authCalls = 0;
  const schema = {
    providers: true, provider_user_access: true, provider_user_invitations: true,
    provider_inquiry_responses: true, provider_portal_audit_log: true,
    inquiry_provider_assignments: true, inquiries: true
  };
  const pool = {
    dialect: 'postgres',
    async connect() { throw new Error('No route database access expected after MFA denial.'); },
    async query(sql) {
      if (sql.includes('to_regclass')) return { rowCount: 1, rows: [schema] };
      if (sql.includes('provider_user_access')) return { rowCount: 1, rows: [{ role: 'provider_admin', mfaEnabled: false }] };
      throw new Error('Unexpected SQL in mount security test.');
    }
  };
  const auth = {
    router: express.Router(),
    authenticate(req, _res, next) { authCalls++; req.user = { id: 'provider-admin-user' }; next(); }
  };
  const rateLimit = () => (_req, _res, next) => { rateLimitCalls++; next(); };
  mountApiRouters({
    app, pool, auth, rateLimit, emailNotifications: { async notifyProviderUserInvitation() {} },
    env: { ENABLE_MULTI_TENANT: 'false', ENABLE_PROVIDER_PORTAL: 'true', PUBLIC_APP_URL: 'https://portal.example.invalid' }
  });
  const server = require('node:http').createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/provider-portal/me', {
      headers: { origin: 'https://portal.example.invalid' }
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'PROVIDER_ADMIN_MFA_REQUIRED');
    assert.equal(rateLimitCalls, 1);
    assert.equal(authCalls, 1);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});

test('MariaDB provider portal remains fail-closed without both explicit staging gates', () => {
  for (const env of [
    { ENABLE_PROVIDER_PORTAL: 'true', NODE_ENV: 'test' },
    { ENABLE_PROVIDER_PORTAL: 'true', ENABLE_MARIADB_PROVIDER_PORTAL_STAGING: 'true', NODE_ENV: 'production' },
    { ENABLE_PROVIDER_PORTAL: 'true', ENABLE_MARIADB_PROVIDER_PORTAL_STAGING: 'false', NODE_ENV: 'test' }
  ]) {
    const mounts = [];
    const app = { use(path, ...handlers) { mounts.push({ path, handlers }); } };
    const pool = {
      dialect: 'mariadb',
      async query() { throw new Error('Schema must not be queried while the gate is closed.'); },
      async transaction(work) { return work({ query: this.query }); }
    };
    const auth = { router: express.Router(), authenticate(_req,_res,next){next();}, authorize(_req,_res,next){next();} };
    const result = mountApiRouters({
      app, pool, auth, rateLimit:()=> (_req,_res,next)=>next(), emailNotifications:{},
      env: { ENABLE_MULTI_TENANT:'false', PUBLIC_APP_URL:'https://example.invalid', ...env }
    });
    assert.equal(result.providerPortal.enabled, false);
    assert.equal(mounts.some(item => item.path === '/api/v1/provider-portal'), false);
  }
});

test('MariaDB provider portal mounts only with explicit non-production staging gates', () => {
  const mounts = [];
  const app = { use(path, ...handlers) { mounts.push({ path, handlers }); } };
  const pool = {
    dialect: 'mariadb',
    async query() { return { rowCount: 7, rows: [] }; },
    async transaction(work) { return work({ query: this.query }); }
  };
  const auth = { router: express.Router(), authenticate(_req,_res,next){next();}, authorize(_req,_res,next){next();} };
  const result = mountApiRouters({
    app, pool, auth, rateLimit:()=> (_req,_res,next)=>next(), emailNotifications:{},
    env: {
      NODE_ENV:'test', ENABLE_MULTI_TENANT:'false', ENABLE_PROVIDER_PORTAL:'true',
      ENABLE_MARIADB_PROVIDER_PORTAL_STAGING:'true', PUBLIC_APP_URL:'https://example.invalid'
    }
  });
  assert.deepEqual(result.providerPortal, { enabled:true, dialect:'mariadb', environment:'staging' });
  assert.equal(mounts.filter(item => item.path === '/api/v1/provider-portal').length, 1);
});
