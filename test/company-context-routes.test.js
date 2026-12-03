'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createCompanyContextRouter = require('../company-context-routes');

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function routeHandler(router, path, method) {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, 'expected route ' + method.toUpperCase() + ' ' + path);
  return layer.route.stack[0].handle;
}

test('lists only active companies belonging to the authenticated user', async () => {
  let received;
  const router = createCompanyContextRouter({
    connect: async () => { throw new Error('connect must not be used'); },
    query: async (sql, args) => {
      assert.match(sql, /m\.status = 'active'/);
      assert.match(sql, /c\.status = 'active'/);
      received = args;
      return { rowCount: 1, rows: [{ id: 'company-1', legalName: 'Impresa Alfa', membershipId: 'member-1', role: 'admin' }] };
    }
  }, (_req, _res, next) => next(), token => 'hash:' + token);

  const req = { user: { id: 'user-1' } };
  const res = response();
  let nextError;
  await routeHandler(router, '/companies', 'get')(req, res, error => { nextError = error; });
  assert.equal(nextError, undefined);
  assert.deepEqual(received, ['user-1']);
  assert.equal(res.body.data[0].legalName, 'Impresa Alfa');
});

test('rejects invalid company identifiers before opening a transaction', async () => {
  const router = createCompanyContextRouter({
    connect: async () => { throw new Error('must not connect'); },
    query: async () => ({ rowCount: 0, rows: [] })
  }, (_req, _res, next) => next(), token => token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-1' }, cookies: { fs_session: 'x'.repeat(40) }, body: { companyId: 'not-a-uuid' }
  }, res, () => {});
  assert.equal(res.statusCode, 400);
});

test('selects only a membership verified for the current user and session', async () => {
  const calls = [];
  const client = {
    async query(sql, args) {
      calls.push({ sql, args });
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rowCount: null, rows: [] };
      if (/SELECT id/.test(sql)) return { rowCount: 1, rows: [{ id: 'session-1' }] };
      if (/SELECT m\.id/.test(sql)) return { rowCount: 1, rows: [{ membershipId: 'member-2', companyId: '22222222-2222-4222-8222-222222222222', role: 'warehouse', legalName: 'Impresa Beta' }] };
      if (/UPDATE app_sessions/.test(sql)) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected query: ' + sql);
    },
    release() { calls.push({ released: true }); }
  };
  const router = createCompanyContextRouter({ query: async () => ({ rowCount: 0, rows: [] }), connect: async () => client }, (_req, _res, next) => next(), token => 'hashed-' + token);
  const res = response();
  let nextError;
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-2' },
    cookies: { fs_session: 's'.repeat(40) },
    body: { companyId: '22222222-2222-4222-8222-222222222222' }
  }, res, error => { nextError = error; });

  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.role, 'warehouse');
  assert.deepEqual(calls[1].args, ['hashed-' + 's'.repeat(40), 'user-2']);
  assert.deepEqual(calls[2].args, ['user-2', '22222222-2222-4222-8222-222222222222']);
  assert.ok(calls.some(call => call.sql === 'COMMIT'));
  assert.ok(calls.some(call => call.released));
});

test('rolls back when the user is not a member of the requested company', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rowCount: null, rows: [] };
      if (/SELECT id/.test(sql)) return { rowCount: 1, rows: [{ id: 'session-1' }] };
      if (/SELECT m\.id/.test(sql)) return { rowCount: 0, rows: [] };
      throw new Error('Unexpected query: ' + sql);
    },
    release() {}
  };
  const router = createCompanyContextRouter({ query: async () => ({ rowCount: 0, rows: [] }), connect: async () => client }, (_req, _res, next) => next(), token => token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-3' },
    cookies: { fs_session: 't'.repeat(40) },
    body: { companyId: '33333333-3333-4333-8333-333333333333' }
  }, res, () => {});

  assert.equal(res.statusCode, 403);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
});

test('uses the configured session cookie name when selecting a company', async () => {
  let receivedArgs;
  const client = {
    async query(sql, args) {
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rowCount: null, rows: [] };
      if (/SELECT id/.test(sql)) { receivedArgs = args; return { rowCount: 1, rows: [{ id: 'session-custom' }] }; }
      if (/SELECT m\.id/.test(sql)) return { rowCount: 1, rows: [{ membershipId: 'member-custom', companyId: '44444444-4444-4444-8444-444444444444', role: 'admin', legalName: 'Impresa Custom' }] };
      if (/UPDATE app_sessions/.test(sql)) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected query: ' + sql);
    },
    release() {}
  };
  const router = createCompanyContextRouter(
    { query: async () => ({ rowCount: 0, rows: [] }), connect: async () => client },
    (_req, _res, next) => next(),
    token => 'custom-hash:' + token,
    'custom_session'
  );
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-custom' },
    cookies: { custom_session: 'z'.repeat(40) },
    body: { companyId: '44444444-4444-4444-8444-444444444444' }
  }, res, () => {});
  assert.equal(res.statusCode, 200);
  assert.deepEqual(receivedArgs, ['custom-hash:' + 'z'.repeat(40), 'user-custom']);
});

test('rejects an invalid configured cookie name', () => {
  assert.throws(() => createCompanyContextRouter(
    { connect: async () => ({}) },
    (_req, _res, next) => next(),
    token => token,
    'bad cookie name'
  ), TypeError);
});


test('rejects a missing session cookie without opening a database connection', async () => {
  let connected = false;
  const router = createCompanyContextRouter({
    connect: async () => { connected = true; throw new Error('must not connect'); },
    query: async () => ({ rowCount: 0, rows: [] })
  }, (_req, _res, next) => next(), token => token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-1' }, cookies: {}, body: { companyId: '11111111-1111-4111-8111-111111111111' }
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 401);
  assert.equal(connected, false);
});

test('rejects an expired or unknown session before checking company membership', async () => {
  const calls = [];
  const client = {
    async query(sql, args) {
      calls.push({ sql, args });
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (/SELECT id/.test(sql)) return { rowCount: 0, rows: [] };
      throw new Error('Membership lookup must not run for an invalid session');
    },
    release() {}
  };
  const router = createCompanyContextRouter({ query: async () => ({ rowCount: 0, rows: [] }), connect: async () => client }, (_req, _res, next) => next(), token => 'digest:' + token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-2' }, cookies: { fs_session: 'q'.repeat(40) },
    body: { companyId: '22222222-2222-4222-8222-222222222222' }
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 401);
  assert.ok(calls.some(call => /expires_at > NOW\(\)/.test(call.sql)));
  assert.ok(calls.some(call => call.sql === 'ROLLBACK'));
  assert.equal(calls.some(call => /SELECT m\.id/.test(call.sql)), false);
  assert.ok(calls.some(call => call.sql === 'ROLLBACK'));
});

test('rejects selection when the company is inactive even if a membership row is returned by an unsafe mock', async () => {
  const calls = [];
  const client = {
    async query(sql, args) {
      calls.push({ sql, args });
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (/SELECT id/.test(sql)) return { rowCount: 1, rows: [{ id: 'session-3' }] };
      if (/SELECT m\.id/.test(sql)) {
        assert.match(sql, /c\.status = 'active'/);
        return { rowCount: 0, rows: [] };
      }
      throw new Error('No session update should occur for an inactive company');
    },
    release() {}
  };
  const router = createCompanyContextRouter({ query: async () => ({ rowCount: 0, rows: [] }), connect: async () => client }, (_req, _res, next) => next(), token => token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-3' }, cookies: { fs_session: 'r'.repeat(40) },
    body: { companyId: '33333333-3333-4333-8333-333333333333' }
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 403);
  assert.ok(calls.some(call => call.sql === 'ROLLBACK'));
  assert.equal(calls.some(call => /UPDATE app_sessions/.test(call.sql)), false);
});


test('MariaDB lists only active companies belonging to the authenticated user', async () => {
  let received;
  const router = createCompanyContextRouter({
    dialect: 'mariadb',
    query: async (sql, args) => {
      assert.match(sql, /m\.status = 'active'/);
      assert.match(sql, /c\.status = 'active'/);
      assert.match(sql, /m\.user_id = \\?/);
      received = args;
      return { rowCount: 1, rows: [{ id: 'company-maria', legalName: 'Impresa Maria', membershipId: 'member-maria', role: 'admin' }] };
    },
    transaction: async work => work({ query: async () => ({ rowCount: 0, rows: [] }) })
  }, (_req, _res, next) => next(), token => 'hash:' + token);

  const res = response();
  await routeHandler(router, '/companies', 'get')({ user: { id: 'user-maria' } }, res, error => { throw error; });
  assert.deepEqual(received, ['user-maria']);
  assert.equal(res.body.data[0].legalName, 'Impresa Maria');
});

test('MariaDB selects the active company inside a database transaction bound to the session user', async () => {
  const calls = [];
  const pool = {
    dialect: 'mariadb',
    async query() { assert.fail('active-company must use the transaction connection'); },
    async transaction(work) {
      return work({
        async query(sql, args) {
          calls.push({ sql, args });
          if (/SELECT id FROM app_sessions/.test(sql)) return { rowCount: 1, rows: [{ id: 'session-maria' }] };
          if (/SELECT m\.id AS membershipId/.test(sql)) return { rowCount: 1, rows: [{ membershipId: 'member-maria', companyId: '22222222-2222-4222-8222-222222222222', role: 'manager', legalName: 'Impresa Maria' }] };
          if (/UPDATE app_sessions/.test(sql)) return { rowCount: 1, rows: [] };
          throw new Error('Unexpected MariaDB query: ' + sql);
        }
      });
    }
  };
  const router = createCompanyContextRouter(pool, (_req, _res, next) => next(), token => 'digest:' + token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-maria' },
    cookies: { fs_session: 'm'.repeat(40) },
    body: { companyId: '22222222-2222-4222-8222-222222222222' }
  }, res, error => { throw error; });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.membershipId, 'member-maria');
  assert.deepEqual(calls[0].args, ['digest:' + 'm'.repeat(40), 'user-maria']);
  assert.deepEqual(calls[1].args, ['user-maria', '22222222-2222-4222-8222-222222222222']);
  assert.deepEqual(calls[2].args, ['member-maria', 'session-maria']);
});

test('MariaDB refuses a company selection when the user has no active membership', async () => {
  const calls = [];
  const router = createCompanyContextRouter({
    dialect: 'mariadb',
    query: async () => ({ rowCount: 0, rows: [] }),
    transaction: async work => work({
      async query(sql) {
        calls.push(sql);
        if (/SELECT id FROM app_sessions/.test(sql)) return { rowCount: 1, rows: [{ id: 'session-maria' }] };
        if (/SELECT m\.id AS membershipId/.test(sql)) return { rowCount: 0, rows: [] };
        throw new Error('Session must not be updated for a non-member.');
      }
    })
  }, (_req, _res, next) => next(), token => token);
  const res = response();
  await routeHandler(router, '/active-company', 'post')({
    user: { id: 'user-maria' }, cookies: { fs_session: 'n'.repeat(40) },
    body: { companyId: '33333333-3333-4333-8333-333333333333' }
  }, res, error => { throw error; });
  assert.equal(res.statusCode, 403);
  assert.equal(calls.some(sql => /UPDATE app_sessions/.test(sql)), false);
});

test('MariaDB company context requires a transaction-capable adapter', () => {
  assert.throws(() => createCompanyContextRouter({
    dialect: 'mariadb', query: async () => ({ rows: [] })
  }, (_req, _res, next) => next(), token => token), /transaction support/);
});
