'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const express = require('express');
const http = require('node:http');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createAuth = require('../auth');
const mountApiRouters = require('../api-route-mounts');

const urlValue = process.env.MARIADB_TEST_URL;

test('mounted MariaDB provider portal enforces real cookie session, MFA, Origin and rate limit over HTTP', {
  skip: !urlValue,
  timeout: 30000
}, async (t) => {
  const url = new URL(urlValue);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: provider portal security integration requires loopback and _test database.');
  }

  const rawPool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    connectionLimit: 6
  });
  const pool = createMariaDbAdapter(rawPool);
  const userId = crypto.randomUUID();
  const providerId = crypto.randomUUID();
  const accessId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const sessionToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
  let server;
  let rateLimitCalls = 0;

  try {
    await pool.query(
      "INSERT INTO app_users(id,username,display_name,password_hash,role,email,email_verified_at) VALUES(?,?,?,'integration-test-hash','operator',?,NOW(3))",
      [userId, 'portal-security-' + userId.slice(0, 8), 'Portal Security Test', 'portal-security-' + userId.slice(0, 8) + '@example.invalid']
    );
    await pool.query(
      "INSERT INTO providers(id,business_name,vat_number,city,status,verification_date) VALUES(?,?,?,'Brescia','verified',NOW(3))",
      [providerId, 'Impresa Sicurezza Test', 'PS' + providerId.slice(0, 8)]
    );
    await pool.query(
      "INSERT INTO provider_user_access(id,provider_id,user_id,role,invited_by_user_id,status) VALUES(?,?,?,'provider_admin',?,'active')",
      [accessId, providerId, userId, userId]
    );
    await pool.query(
      'INSERT INTO app_sessions(id,user_id,token_hash,expires_at) VALUES(?,?,?,DATE_ADD(NOW(3), INTERVAL 1 HOUR))',
      [sessionId, userId, tokenHash]
    );

    const auth = createAuth(pool);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.cookies = Object.fromEntries(String(req.headers.cookie || '').split(';').map(part => {
        const separator = part.indexOf('=');
        if (separator < 0) return ['', ''];
        return [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
      }).filter(([key]) => key));
      next();
    });
    const rateLimit = () => (_req, _res, next) => { rateLimitCalls++; next(); };
    const mounts = mountApiRouters({
      app,
      pool,
      auth,
      rateLimit,
      emailNotifications: { async notifyProviderUserInvitation() {} },
      env: {
        NODE_ENV: 'test',
        ENABLE_MULTI_TENANT: 'false',
        ENABLE_PROVIDER_PORTAL: 'true',
        ENABLE_MARIADB_PROVIDER_PORTAL_STAGING: 'true',
        PUBLIC_APP_URL: 'https://funeralsmart.app'
      }
    });
    assert.deepEqual(mounts.providerPortal, { enabled: true, dialect: 'mariadb', environment: 'staging' });

    app.use((error, _req, res, _next) => {
      t.diagnostic('Unexpected provider portal integration error: ' + error.message);
      res.status(500).json({ error: 'Integration test request failed.' });
    });

    server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + server.address().port;
    const cookie = 'fs_session=' + encodeURIComponent(sessionToken);

    t.diagnostic('checkpoint: mounted router authenticates the real fs_session cookie and denies provider_admin without MFA');
    const withoutMfa = await fetch(baseUrl + '/api/v1/provider-portal/me', {
      headers: { cookie, origin: 'https://funeralsmart.app' },
      signal: AbortSignal.timeout(10000)
    });
    assert.equal(withoutMfa.status, 403);
    assert.equal((await withoutMfa.json()).code, 'PROVIDER_ADMIN_MFA_REQUIRED');

    t.diagnostic('checkpoint: enable MFA fixture and verify the actual mounted /me route');
    await pool.query('UPDATE app_users SET totp_enabled_at=NOW(3) WHERE id=?', [userId]);
    const withMfa = await fetch(baseUrl + '/api/v1/provider-portal/me', {
      headers: { cookie, origin: 'https://funeralsmart.app' },
      signal: AbortSignal.timeout(10000)
    });
    assert.equal(withMfa.status, 200);
    const me = await withMfa.json();
    assert.equal(me.data.providerId, providerId);
    assert.equal(me.data.permissions.manageMembers, true);

    t.diagnostic('checkpoint: mounted mutation rejects foreign and missing Origin');
    const foreignOrigin = await fetch(baseUrl + '/api/v1/provider-portal/invitations/accept', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', origin: 'https://attacker.example' },
      body: JSON.stringify({ token: 'invalid-token-value-that-is-long-enough-1234567890' }),
      signal: AbortSignal.timeout(10000)
    });
    assert.equal(foreignOrigin.status, 403);

    const missingOrigin = await fetch(baseUrl + '/api/v1/provider-portal/invitations/accept', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'invalid-token-value-that-is-long-enough-1234567890' }),
      signal: AbortSignal.timeout(10000)
    });
    assert.equal(missingOrigin.status, 403);

    const sameOrigin = await fetch(baseUrl + '/api/v1/provider-portal/invitations/accept', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', origin: 'https://funeralsmart.app' },
      body: JSON.stringify({ token: 'invalid-token-value-that-is-long-enough-1234567890' }),
      signal: AbortSignal.timeout(10000)
    });
    assert.equal(sameOrigin.status, 400);
    assert.ok(rateLimitCalls >= 4, 'provider portal rate limiter must run for each request');
    t.diagnostic('checkpoint: real mounted router, session, MFA, Origin and rate limiting passed');
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
    await pool.query('DELETE FROM app_sessions WHERE id=?', [sessionId]).catch(() => {});
    await pool.query('DELETE FROM provider_user_access WHERE id=?', [accessId]).catch(() => {});
    await pool.query('DELETE FROM providers WHERE id=?', [providerId]).catch(() => {});
    await pool.query('DELETE FROM app_users WHERE id=?', [userId]).catch(() => {});
    await pool.close();
  }
});
