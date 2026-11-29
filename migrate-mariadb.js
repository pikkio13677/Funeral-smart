'use strict';

require('dotenv').config();

const fs = require('node:fs/promises');
const path = require('node:path');
const createMariaDb = require('./db-mariadb');

async function runMariaDbMigrations() {
  const db = createMariaDb();
  try {
    const connection = await db.connect();
    try {
      await connection.beginTransaction();
      try {
        const schema = await fs.readFile(path.join(__dirname, 'schema.mariadb.sql'), 'utf8');
        // MariaDB DDL may auto-commit; this transaction protects the migration marker,
        // not an all-or-nothing rollback of every CREATE TABLE.
        await connection.query(schema);
        await connection.query(
          'INSERT INTO schema_migrations (id) VALUES (?) ON DUPLICATE KEY UPDATE id = VALUES(id)',
          ['001_mariadb_core_schema']
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    } finally {
      connection.release();
    }
    console.log('Schema base MariaDB applicato/verificato.');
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

module.exports = { runMariaDbMigrations };
