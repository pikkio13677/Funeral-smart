'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

test('MariaDB baseline and tenant schema integration', { skip: process.env.RUN_MARIADB_TESTS !== 'true' }, async () => {
  const { runMariaDbMigrations } = require('../migrate-mariadb');
  await runMariaDbMigrations();

  const createMariaDb = require('../db-mariadb');
  const db = createMariaDb();
  try {
    const tables = await db.query(
      "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()"
    );
    const names = new Set(tables.rows.map(row => row.TABLE_NAME));
    for (const required of [
      'service_types', 'providers', 'price_lists', 'inquiries', 'customers',
      'funeral_cases', 'staff', 'vehicles', 'inventory_items', 'stock_movements',
      'tasks', 'invoices', 'payments', 'app_users', 'app_sessions',
      'audit_log', 'app_mfa_challenges', 'schema_migrations', 'companies',
      'company_memberships', 'company_invitations', 'email_verification_challenges'
    ]) assert.ok(names.has(required), 'missing table: ' + required);

    const types = await db.query(
      "SELECT code, label FROM service_types WHERE code = ?",
      ['cremation-burial']
    );
    assert.equal(types.rows.length, 1);
    assert.equal(types.rows[0].label, 'Cremazione + sepoltura');

    const migrationIds = await db.query(
      "SELECT id FROM schema_migrations WHERE id IN (?, ?)",
      ['001_mariadb_core_schema', '002_mariadb_tenant_foundation']
    );
    assert.equal(migrationIds.rows.length, 2);

    const columns = await db.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'funeral_cases'"
    );
    assert.ok(columns.rows.some(row => row.COLUMN_NAME === 'company_id'));
    assert.ok(columns.rows.some(row => row.COLUMN_NAME === 'id'));
  } finally {
    await db.end();
  }
});
