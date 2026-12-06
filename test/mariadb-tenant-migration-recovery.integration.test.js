'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMariaDbRuntime } = require('../mariadb-runtime');
const { runMariaDbMigrations } = require('../migrate-mariadb');

const TABLES = [
  'customers', 'funeral_cases', 'staff', 'vehicles', 'inventory_items',
  'stock_movements', 'tasks', 'invoices', 'payments'
];

function runtimeFromTestUrl() {
  const url = new URL(process.env.MARIADB_TEST_URL);
  return createMariaDbRuntime({
    env: {
      MARIADB_HOST: url.hostname,
      MARIADB_PORT: url.port || '3306',
      MARIADB_DATABASE: url.pathname.slice(1),
      MARIADB_USER: decodeURIComponent(url.username),
      MARIADB_PASSWORD: decodeURIComponent(url.password)
    }
  });
}

test('MariaDB migration 007 resumes safely after a simulated partial DDL interruption', {
  skip: !process.env.MARIADB_TEST_URL
}, async () => {
  let runtime = runtimeFromTestUrl();
  try {
    // Simulate a crash after the legacy index was dropped and some foreign
    // keys were already installed, but before schema_migrations was updated.
    await runtime.adapter.query('DELETE FROM schema_migrations WHERE id = ?', ['007_tenant_cutover_constraints']);
    for (const table of TABLES.slice(3)) {
      await runtime.adapter.query(`ALTER TABLE ${table} DROP FOREIGN KEY fk_${table}_company_id`);
    }
    await runtime.adapter.query('ALTER TABLE vehicles DROP INDEX uq_vehicles_company_plate');
  } finally {
    await runtime.close();
  }

  await runMariaDbMigrations({ env: process.env });

  runtime = runtimeFromTestUrl();
  try {
    const recorded = await runtime.adapter.query(
      'SELECT id FROM schema_migrations WHERE id = ?',
      ['007_tenant_cutover_constraints']
    );
    assert.equal(recorded.rowCount, 1, 'recovered migration must be recorded only after completion');

    const index = await runtime.adapter.query(
      `SELECT NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX
         FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles'
          AND INDEX_NAME = 'uq_vehicles_company_plate'
        ORDER BY SEQ_IN_INDEX`
    );
    assert.deepEqual(index.rows.map(row => ({
      nonUnique: Number(row.NON_UNIQUE ?? row.non_unique),
      column: String(row.COLUMN_NAME || row.column_name).toLowerCase(),
      position: Number(row.SEQ_IN_INDEX ?? row.seq_in_index)
    })), [
      { nonUnique: 0, column: 'company_id', position: 1 },
      { nonUnique: 0, column: 'plate', position: 2 }
    ]);

    for (const table of TABLES) {
      const fk = await runtime.adapter.query(
        `SELECT k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
                r.UPDATE_RULE, r.DELETE_RULE
           FROM information_schema.KEY_COLUMN_USAGE k
           JOIN information_schema.REFERENTIAL_CONSTRAINTS r
             ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
            AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
            AND r.TABLE_NAME = k.TABLE_NAME
          WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME = ?
            AND k.CONSTRAINT_NAME = ?`,
        [table, `fk_${table}_company_id`]
      );
      assert.equal(fk.rowCount, 1, `expected recovered company FK on ${table}`);
      assert.equal(String(fk.rows[0].COLUMN_NAME || fk.rows[0].column_name).toLowerCase(), 'company_id');
      assert.equal(String(fk.rows[0].REFERENCED_TABLE_NAME || fk.rows[0].referenced_table_name).toLowerCase(), 'companies');
      assert.equal(String(fk.rows[0].REFERENCED_COLUMN_NAME || fk.rows[0].referenced_column_name).toLowerCase(), 'id');
      assert.equal(String(fk.rows[0].UPDATE_RULE || fk.rows[0].update_rule).toUpperCase(), 'RESTRICT');
      assert.equal(String(fk.rows[0].DELETE_RULE || fk.rows[0].delete_rule).toUpperCase(), 'RESTRICT');
    }
  } finally {
    await runtime.close();
  }
});
