'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const createRouter = require('../provider-portal-analytics-routes-mariadb');
const PROVIDER = '22222222-2222-4222-8222-222222222222';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function withServer(pool, role, fn) {
  const app = express();
  app.use('/portal', (req, res, next) => {
    req.user = { id: USER };
    req.provider = { providerId: PROVIDER, role };
    next();
  }, createRouter(pool));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn('http://127.0.0.1:' + server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function fakePool() {
  const calls = [];
  return {
    dialect: 'mariadb', calls,
    async query(sql, args) {
      calls.push({ sql, args });
      if (/activeMembers/.test(sql)) return { rowCount: 1, rows: [{
        currentMonth: '2026-11', monthRequests: '4', monthAccepted: '2', monthRejected: '1',
        averageResponseHours: '3.5', activeMembers: '2'
      }] };
      if (/requestCount/.test(sql)) return { rowCount: 2, rows: [{ month: '2026-10', requestCount: '3' }] };
      return { rowCount: 1, rows: [{ month: '2026-10', responseCount: '2', acceptedCount: '1', rejectedCount: '1' }] };
    }
  };
}

test('analytics router rejects non-MariaDB adapters', () => {
  assert.throws(() => createRouter({ dialect: 'postgres', query() {} }), /MariaDB adapter/);
});

test('provider operators cannot view analytics', async () => {
  const pool = fakePool();
  await withServer(pool, 'provider_operator', async url => {
    const response = await fetch(url + '/portal/dashboard/analytics');
    assert.equal(response.status, 403);
    assert.equal(pool.calls.length, 0);
  });
});

test('provider admin receives scoped monthly summary and six zero-filled trend months', async () => {
  const pool = fakePool();
  await withServer(pool, 'provider_admin', async url => {
    const response = await fetch(url + '/portal/dashboard/analytics');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.deepEqual(body.data.summary, {
      monthRequests: 4, monthAccepted: 2, monthRejected: 1,
      averageResponseHours: 3.5, activeMembers: 2
    });
    assert.equal(body.data.trend.length, 6);
    assert.equal(body.data.trend.at(-2).month, '2026-10');
    assert.deepEqual(body.data.trend.at(-2), {
      month: '2026-10', requestCount: 3, responseCount: 2, acceptedCount: 1, rejectedCount: 1
    });
    assert.equal(body.data.trend.at(-1).requestCount, 0);
    for (const call of pool.calls) {
      assert.deepEqual(call.args, [PROVIDER, PROVIDER, PROVIDER, PROVIDER, PROVIDER].slice(0, call.args.length));
      assert.match(call.sql, /\?/);
      assert.doesNotMatch(call.sql, /\$1|date_trunc|generate_series|FILTER \(/i);
    }
  });
});
