'use strict';

require('dotenv').config();

const fs = require('node:fs/promises');
const path = require('node:path');
const createMariaDb = require('./db-mariadb');

const migrations = [
  { id: '001_mariadb_core_schema', file: 'schema.mariadb.sql' },
  { id: '002_mariadb_tenant_foundation', file: 'migrations/mariadb/002_tenant_foundation.sql' }
];

async function runMariaDbMigrations() {
  const db = createMariaDb();
  try {
    const connection = await db.connect();
    try {
      await connection.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (' +
        'id VARCHAR(120) NOT NULL PRIMARY KEY, ' +
        'applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ' +
        'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
      );

      for (const migration of migrations) {
        const existing = await connection.query(
          'SELECT id FROM schema_migrations WHERE id = ?',
          [migration.id]
        );
        if (existing.rowCount > 0) {
          console.log('Migrazione MariaDB già applicata: ' + migration.id);
          continue;
        }

        const sql = await fs.readFile(path.join(__dirname, migration.file), 'utf8');
        console.log('Avvio migrazione MariaDB: ' + migration.id);
        // MariaDB DDL auto-commits. A failed DDL migration may be partially applied:
        // stop and inspect information_schema before retrying; never auto-replay blindly.
        await connection.query(sql);
        await connection.query(
          'INSERT INTO schema_migrations (id) VALUES (?)',
          [migration.id]
        );
        console.log('Migrazione MariaDB completata: ' + migration.id);
      }
    } finally {
      connection.release();
    }
    console.log('Migrazioni MariaDB completate.');
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  runMariaDbMigrations().catch(error => {
    console.error('ERRORE MIGRAZIONI MARIADB:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { runMariaDbMigrations, migrations };
