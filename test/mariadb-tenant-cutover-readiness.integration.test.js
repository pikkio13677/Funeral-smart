'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMariaDbRuntime } = require('../mariadb-runtime');
const assertTenantSchemaReady = require('../tenant-cutover-readiness');

test('MariaDB tenant preflight accepts the fully migrated disposable schema without writing data', {
  skip: !process.env.MARIADB_TEST_URL
}, async () => {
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
    const before = await runtime.adapter.query('SELECT COUNT(*) AS count FROM schema_migrations');
    const result = await assertTenantSchemaReady(runtime.adapter);
    const after = await runtime.adapter.query('SELECT COUNT(*) AS count FROM schema_migrations');

    assert.equal(result.ready, true);
    assert.equal(result.dialect, 'mariadb');
    assert.equal(result.checkedTables, 18);
    assert.equal(result.checkedForeignKeys, 21);
    assert.equal(result.checkedUniqueIndexes, 4);
    assert.equal(result.checkedTenantRows, 9);
    assert.equal(result.checkedRelations, 8);
    assert.equal(Number(after.rows[0].count), Number(before.rows[0].count));
  } finally {
    await runtime.close();
  }
});

test('MariaDB tenant preflight refuses a non-MariaDB pool before issuing SQL', async () => {
  let queried = false;
  await assert.rejects(
    () => assertTenantSchemaReady({ dialect: 'postgres', async query() { queried = true; } }),
    /MariaDB adapter is required/
  );
  assert.equal(queried, false);
});
