'use strict';

require('dotenv').config();

const fs = require('node:fs/promises');
const path = require('node:path');
const mariadb = require('mariadb');
const { readMariaDbConfig } = require('./mariadb-runtime');

const MIGRATIONS = [
  { id: '001_public_intake', file: '001_public_intake.sql' },
  { id: '002_tenant_customers_cases', file: '002_tenant_customers_cases.sql' },
  { id: '003_tenant_management', file: '003_tenant_management.sql' },
  { id: '004_identity_tenant_platform', file: '004_identity_tenant_platform.sql' },
  { id: '005_marketplace', file: '005_marketplace.sql' },
  { id: '006_provider_portal', file: '006_provider_portal.sql' },
  { id: '007_tenant_cutover_constraints', file: '007_tenant_cutover_constraints.sql' }
];

function splitSql(sql) {
  return sql
    .split(/\r?\n/)
    .filter(line => !/^\s*--/.test(line))
    .join('\n')
    .split(';')
    .map(statement => statement.trim())
    .filter(Boolean);
}


const TENANT_FOREIGN_KEYS = [
  'customers', 'funeral_cases', 'staff', 'vehicles', 'inventory_items',
  'stock_movements', 'tasks', 'invoices', 'payments'
];

async function rows(connection, sql, params = []) {
  return connection.query(sql, params);
}

async function ensureTenantUniqueIndex(connection) {
  const found = await rows(connection,
    `SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles'
        AND INDEX_NAME IN ('uq_vehicles_plate', 'uq_vehicles_company_plate')
      ORDER BY INDEX_NAME, SEQ_IN_INDEX`);
  const byName = new Map();
  for (const row of found) {
    const name = String(row.INDEX_NAME || row.index_name);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(row);
  }
  const oldRows = byName.get('uq_vehicles_plate') || [];
  const newRows = byName.get('uq_vehicles_company_plate') || [];
  const valid = (items, columns) => items.length === columns.length &&
    items.every((item, index) =>
      Number(item.NON_UNIQUE ?? item.non_unique) === 0 &&
      String(item.COLUMN_NAME || item.column_name).toLowerCase() === columns[index] &&
      Number(item.SEQ_IN_INDEX ?? item.seq_in_index) === index + 1);
  if (oldRows.length && newRows.length) {
    throw new Error('MariaDB migration 007 stopped: both legacy and tenant vehicle indexes exist; manual review required.');
  }
  if (newRows.length) {
    if (!valid(newRows, ['company_id', 'plate'])) {
      throw new Error('MariaDB migration 007 stopped: uq_vehicles_company_plate has an unexpected definition.');
    }
    return;
  }
  if (oldRows.length && !valid(oldRows, ['plate'])) {
    throw new Error('MariaDB migration 007 stopped: uq_vehicles_plate has an unexpected definition.');
  }
  // No target index can mean a retry stopped immediately after DROP INDEX.
  // Only resume when no differently named global unique plate index exists.
  const globalUnique = await rows(connection,
    `SELECT s.INDEX_NAME
       FROM information_schema.STATISTICS s
      WHERE s.TABLE_SCHEMA = DATABASE() AND s.TABLE_NAME = 'vehicles'
        AND s.NON_UNIQUE = 0 AND s.COLUMN_NAME = 'plate'
        AND NOT EXISTS (
          SELECT 1 FROM information_schema.STATISTICS c
           WHERE c.TABLE_SCHEMA = s.TABLE_SCHEMA AND c.TABLE_NAME = s.TABLE_NAME
             AND c.INDEX_NAME = s.INDEX_NAME AND c.COLUMN_NAME = 'company_id'
        )`);
  if (globalUnique.some(item => !['uq_vehicles_plate', 'uq_vehicles_company_plate'].includes(String(item.INDEX_NAME || item.index_name)))) {
    throw new Error('MariaDB migration 007 stopped: an unexpected global unique vehicle plate index exists.');
  }
  if (oldRows.length) {
    await connection.query('ALTER TABLE vehicles DROP INDEX uq_vehicles_plate');
  }
  await connection.query('ALTER TABLE vehicles ADD UNIQUE KEY uq_vehicles_company_plate (company_id, plate)');
}

async function ensureTenantForeignKey(connection, table) {
  const name = `fk_${table}_company_id`;
  const found = await rows(connection,
    `SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME,
            k.REFERENCED_COLUMN_NAME, k.ORDINAL_POSITION,
            r.UPDATE_RULE, r.DELETE_RULE
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
        AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
        AND r.TABLE_NAME = k.TABLE_NAME
      WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME = ?
        AND k.CONSTRAINT_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
    [table, name]);
  if (found.length) {
    const fk = found[0];
    const valid = found.length === 1 &&
      String(fk.COLUMN_NAME || fk.column_name).toLowerCase() === 'company_id' &&
      String(fk.REFERENCED_TABLE_NAME || fk.referenced_table_name).toLowerCase() === 'companies' &&
      String(fk.REFERENCED_COLUMN_NAME || fk.referenced_column_name).toLowerCase() === 'id' &&
      Number(fk.ORDINAL_POSITION ?? fk.ordinal_position) === 1 &&
      String(fk.UPDATE_RULE || fk.update_rule).toUpperCase() === 'RESTRICT' &&
      String(fk.DELETE_RULE || fk.delete_rule).toUpperCase() === 'RESTRICT';
    if (!valid) throw new Error(`MariaDB migration 007 stopped: ${name} exists with an unexpected definition.`);
    return;
  }
  const equivalent = await rows(connection,
    `SELECT CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
      WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ?
        AND COLUMN_NAME = 'company_id' AND REFERENCED_TABLE_NAME = 'companies'`,
    [table]);
  if (equivalent.length) {
    throw new Error(`MariaDB migration 007 stopped: an equivalent company foreign key exists under an unexpected name on ${table}.`);
  }
  await connection.query(
    `ALTER TABLE ${table} ADD CONSTRAINT ${name}
       FOREIGN KEY (company_id) REFERENCES companies(id)
       ON UPDATE RESTRICT ON DELETE RESTRICT`);
}

async function applyTenantCutoverConstraints(connection) {
  await ensureTenantUniqueIndex(connection);
  for (const table of TENANT_FOREIGN_KEYS) {
    await ensureTenantForeignKey(connection, table);
  }
}

async function runMariaDbMigrations({ env = process.env } = {}) {
  const config = readMariaDbConfig(env);
  const pool = mariadb.createPool({
    ...config,
    connectionLimit: 1,
    connectTimeout: 5000,
    acquireTimeout: 10000,
    charset: 'utf8mb4',
    timezone: 'Z',
    multipleStatements: false
  });
  let connection;
  let lockAcquired = false;

  try {
    connection = await pool.getConnection();
    const lock = await connection.query("SELECT GET_LOCK('funeral_smart_migrations', 10) AS acquired");
    if (Number(lock[0]?.acquired) !== 1) throw new Error('Could not acquire MariaDB migration lock.');
    lockAcquired = true;

    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(120) NOT NULL PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

    for (const migration of MIGRATIONS) {
      const [existing] = await connection.query(
        'SELECT id FROM schema_migrations WHERE id = ? LIMIT 1',
        [migration.id]
      );
      if (existing) continue;

      if (migration.id === '007_tenant_cutover_constraints') {
        await applyTenantCutoverConstraints(connection);
      } else {
        const sql = await fs.readFile(path.join(__dirname, 'migrations', 'mariadb', migration.file), 'utf8');
        const statements = splitSql(sql);
        if (!statements.length) throw new Error('Empty MariaDB migration: ' + migration.file);
        for (const statement of statements) await connection.query(statement);
      }
      await connection.query('INSERT INTO schema_migrations (id) VALUES (?)', [migration.id]);
      process.stdout.write('MariaDB migration applied: ' + migration.id + '\n');
    }

    return { database: config.database, migrations: MIGRATIONS.map(item => item.id) };
  } finally {
    if (connection) {
      if (lockAcquired) {
        try { await connection.query("SELECT RELEASE_LOCK('funeral_smart_migrations')"); } catch (_) {}
      }
      connection.release();
    }
    await pool.end();
  }
}

if (require.main === module) {
  runMariaDbMigrations()
    .then(result => process.stdout.write('MariaDB staging migrations complete for ' + result.database + '.\n'))
    .catch(error => {
      process.stderr.write('MariaDB staging migrations blocked/failed: ' + error.message + '\n');
      process.exitCode = 1;
    });
}

module.exports = { runMariaDbMigrations, splitSql, MIGRATIONS, applyTenantCutoverConstraints };
