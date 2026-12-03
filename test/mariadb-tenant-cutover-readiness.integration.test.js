'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMariaDbRuntime } = require('../mariadb-runtime');
const assertTenantSchemaReady = require('../tenant-cutover-readiness');
const assertMariaDbTenantSchemaReady = require('../tenant-cutover-readiness-mariadb');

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
    const statements = [];
    const readOnlyPool = {
      dialect: 'mariadb',
      async query(sql, params) {
        statements.push(sql);
        assert.match(sql.trim(), /^SELECT\b/i, 'tenant preflight must remain read-only');
        return runtime.adapter.query(sql, params);
      }
    };
    const indexRows = await runtime.adapter.query('SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS sequenceNumber, COLUMN_NAME AS columnName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?,?,?,?) ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX', ['funeral_cases','vehicles','inventory_items','invoices']);
    console.log('MariaDB tenant preflight index metadata:', JSON.stringify(indexRows.rows));
    const result = await assertTenantSchemaReady(readOnlyPool);

    assert.equal(result.ready, true);
    assert.equal(result.dialect, 'mariadb');
    assert.equal(result.checkedTables, 18);
    assert.equal(result.checkedForeignKeys, 21);
    assert.equal(result.checkedUniqueIndexes, 4);
    assert.equal(result.checkedTenantRows, 9);
    assert.equal(result.checkedRelations, 8);
    assert.ok(statements.length > 10, 'preflight must inspect the full schema and data invariants');
  } finally {
    await runtime.close();
  }
});

test('MariaDB tenant preflight refuses a non-MariaDB pool before issuing SQL', async () => {
  let queried = false;
  await assert.rejects(
    () => assertMariaDbTenantSchemaReady({ dialect: 'postgres', async query() { queried = true; } }),
    /MariaDB adapter is required/
  );
  assert.equal(queried, false);
});
