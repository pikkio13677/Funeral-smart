'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readMariaDbConfig, createMariaDbRuntime } = require('../mariadb-runtime');

test('MariaDB runtime refuses production, remote and root configurations', () => {
  const base = { MARIADB_HOST: '127.0.0.1', MARIADB_DATABASE: 'funeral_smart_test', MARIADB_USER: 'funeral_test', MARIADB_PASSWORD: 'a-long-test-password' };
  assert.equal(readMariaDbConfig(base).database, 'funeral_smart_test');
  assert.throws(() => readMariaDbConfig({ ...base, MARIADB_DATABASE: 'funeral_smart' }), /end in _test or _staging/);
  assert.throws(() => readMariaDbConfig({ ...base, MARIADB_HOST: 'db.example.com' }), /loopback/);
  assert.throws(() => readMariaDbConfig({ ...base, MARIADB_USER: 'root' }), /non-root/);
  assert.throws(() => readMariaDbConfig({ ...base, MARIADB_PASSWORD: '' }), /non-root/);
});

test('MariaDB runtime connects only to disposable local database and closes cleanly', { skip: !process.env.MARIADB_TEST_URL }, async () => {
  const url = new URL(process.env.MARIADB_TEST_URL);
  const runtime = createMariaDbRuntime({
    env: {
      MARIADB_HOST: url.hostname,
      MARIADB_PORT: url.port || '3306',
      MARIADB_DATABASE: url.pathname.slice(1),
      MARIADB_USER: decodeURIComponent(url.username),
      MARIADB_PASSWORD: decodeURIComponent(url.password)
    }
  });
  try {
    const info = await runtime.ping();
    assert.equal(info.databaseName, url.pathname.slice(1));
    assert.match(info.serverVersion, /^11\./);
    const result = await runtime.adapter.query('SELECT 1 AS ok');
    assert.equal(Number(result.rows[0].ok), 1);
  } finally {
    await runtime.close();
  }
});
