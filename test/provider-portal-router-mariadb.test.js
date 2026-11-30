'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const createRouter = require('../provider-portal-router-mariadb');

const PROVIDER = '22222222-2222-4222-8222-222222222222';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACCESS = '33333333-3333-4333-8333-333333333333';

async function withServer(pool, fn, role = 'provider_admin') {
  const app = express();
  app.use(express.json());
  app.use('/portal', createRouter({
    pool,
    authenticate(req, _res, next) {
      req.user = { id: USER, role: 'user' };
      next();
    },
    sendInvitationEmail: async () => {},
    publicAppUrl: 'https://funeralsmart.app'
  }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function fakePool(role = 'provider_admin') {
  const calls = [];
  return {
    dialect: 'mariadb',
    calls,
    async query(sql, args) {
      calls.push({ kind: 'query', sql, args });
      if (/FROM provider_user_access access\\s+JOIN providers/.test(sql)) {
        return { rowCount: 1, rows: [{ providerId: PROVIDER, role, businessName: 'Impresa collaudo' }] };
      }
      if (/SELECT access.id, access.user_id/.test(sql)) {
        return { rowCount: 1, rows: [{ id: ACCESS, userId: USER, email: 'admin@example.invalid', role, status: 'active' }] };
      }
      return { rowCount: 0, rows: [] };
    },
    async transaction(work) {
      return work({
        async query(sql, args) {
          calls.push({ kind: 'transaction', sql, args });
          if (/FROM provider_user_invitations WHERE token_hash/.test(sql)) {
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 1, rows: [] };
        }
      });
    }
  };
}

test('composed router accepts MariaDB only', () => {
  assert.throws(() => createRouter({
    pool: { dialect: 'postgres', query() {}, transaction() {} },
    authenticate(_req, _res, next) { next(); }
  }), /MariaDB adapter/);
});

test('invitation acceptance is dispatched before provider membership context', async () => {
  const pool = fakePool();
  await withServer(pool, async url => {
    const response = await fetch(url + '/portal/invitations/accept', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'x'.repeat(48) })
    });
    assert.equal(response.status, 400);
    assert.equal(pool.calls.length, 1);
    assert.match(pool.calls[0].sql, /FROM provider_user_invitations WHERE token_hash/);
    assert.equal(pool.calls.some(call => /FROM provider_user_access access\\s+JOIN providers/.test(call.sql)), false);
  });
});

test('composed router resolves authenticated provider and exposes admin capabilities', async () => {
  const pool = fakePool();
  await withServer(pool, async url => {
    const me = await fetch(url + '/portal/me');
    assert.equal(me.status, 200);
    const body = await me.json();
    assert.equal(body.data.providerId, PROVIDER);
    assert.equal(body.data.conversionStatus, 'mariadb-staging');
    assert.equal(body.data.permissions.manageInvitations, true);
    assert.equal(body.data.permissions.manageMembers, true);

    const members = await fetch(url + '/portal/members');
    assert.equal(members.status, 200);
    assert.equal(members.headers.get('cache-control'), 'no-store');
    assert.equal((await members.json()).data.length, 1);
    assert.ok(pool.calls.some(call => /FROM provider_user_access access\\s+JOIN providers/.test(call.sql)));
    assert.ok(pool.calls.some(call => /SELECT access.id, access.user_id/.test(call.sql)));
  });
});

test('composed router keeps provider-operator administration blocked', async () => {
  const pool = fakePool('provider_operator');
  await withServer(pool, async url => {
    const me = await fetch(url + '/portal/me');
    assert.equal(me.status, 200);
    const permissions = (await me.json()).data.permissions;
    assert.equal(permissions.manageInvitations, false);
    assert.equal(permissions.manageMembers, false);
    assert.equal(permissions.manageMemberRoles, false);
    const members = await fetch(url + '/portal/members');
    assert.equal(members.status, 403);
    const invitations = await fetch(url + '/portal/invitations');
    assert.equal(invitations.status, 403);
  });
});
