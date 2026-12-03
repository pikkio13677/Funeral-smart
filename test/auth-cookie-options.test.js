'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createAuth = require('../auth');

function fakeResponse() {
  return {
    cookies: [],
    body: null,
    cookie(name, value, options) { this.cookies.push({ name, value, options }); return this; },
    json(body) { this.body = body; return this; },
    status(code) { this.statusCode = code; return this; }
  };
}

function loginHandler(auth) {
  const layer = auth.router.stack.find(item => item.route?.path === '/login');
  assert.ok(layer, 'login route must exist');
  return layer.route.stack[0].handle;
}

async function runLogin(user) {
  const password = 'Test-only-password-123!';
  user.password_hash = await createAuth.hashPassword(password);
  const pool = {
    async query(sql) {
      if (sql.includes('FROM app_users WHERE username=$1')) return { rowCount: 1, rows: [user] };
      if (sql.includes('INSERT INTO app_mfa_challenges')) return { rowCount: 1, rows: [] };
      if (sql.includes('DELETE FROM app_mfa_challenges')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO app_sessions')) return { rowCount: 1, rows: [] };
      if (sql.includes('UPDATE app_users SET last_login_at')) return { rowCount: 1, rows: [] };
      if (sql.includes('INSERT INTO audit_log')) return { rowCount: 1, rows: [] };
      throw new Error('Unexpected query: ' + sql);
    }
  };
  const auth = createAuth(pool);
  const res = fakeResponse();
  await loginHandler(auth)(
    { body: { username: user.username, password }, cookies: {}, ip: '127.0.0.1' },
    res,
    error => { throw error; }
  );
  return res;
}

test('Render HTTPS login session cookie is cross-site compatible', async () => {
  const previous = process.env.RENDER;
  process.env.RENDER = 'true';
  try {
    const res = await runLogin({
      id: 'user-1', username: 'operator', display_name: 'Operator',
      role: 'operator', active: true, totp_enabled_at: null
    });
    const cookie = res.cookies.find(item => item.name === 'fs_session');
    assert.ok(cookie);
    assert.equal(cookie.options.httpOnly, true);
    assert.equal(cookie.options.secure, true);
    assert.equal(cookie.options.sameSite, 'none');
    assert.equal(cookie.options.path, '/');
  } finally {
    if (previous === undefined) delete process.env.RENDER;
    else process.env.RENDER = previous;
  }
});

test('Render HTTPS MFA challenge cookie is cross-site compatible', async () => {
  const previous = process.env.RENDER;
  process.env.RENDER = 'true';
  try {
    const res = await runLogin({
      id: 'user-2', username: 'admin', display_name: 'Admin',
      role: 'admin', active: true, totp_enabled_at: new Date()
    });
    const cookie = res.cookies.find(item => item.name === 'fs_mfa_challenge');
    assert.ok(cookie);
    assert.equal(cookie.options.httpOnly, true);
    assert.equal(cookie.options.secure, true);
    assert.equal(cookie.options.sameSite, 'none');
    assert.equal(cookie.options.path, '/');
  } finally {
    if (previous === undefined) delete process.env.RENDER;
    else process.env.RENDER = previous;
  }
});
