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

      const sql = await fs.readFile(path.join(__dirname, 'migrations', 'mariadb', migration.file), 'utf8');
      const statements = splitSql(sql);
      if (!statements.length) throw new Error('Empty MariaDB migration: ' + migration.file);

      for (const statement of statements) {
        await connection.query(statement);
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

module.exports = { runMariaDbMigrations, splitSql, MIGRATIONS };
