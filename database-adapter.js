'use strict';

const { createMariaDbAdapter } = require('./database-adapter-mariadb');

/**
 * Small database boundary for incremental route migration.
 *
 * The factory exposes PostgreSQL and an explicit MariaDB adapter.
 * It does not translate PostgreSQL SQL into MariaDB SQL: each migrated
 * route must provide explicit dialect-specific statements and pass tests
 * against a disposable MariaDB instance before runtime wiring is approved.
 */

function createPostgresAdapter(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool exposing query() and connect() is required.');
  }

  return Object.freeze({
    dialect: 'postgres',

    async query(sql, params = []) {
      if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('SQL query must be a non-empty string.');
      if (!Array.isArray(params)) throw new TypeError('SQL parameters must be an array.');
      const result = await pool.query(sql, params);
      return Object.freeze({
        rows: result.rows || [],
        rowCount: Number.isInteger(result.rowCount) ? result.rowCount : (result.rows || []).length
      });
    },

    async transaction(work) {
      if (typeof work !== 'function') throw new TypeError('Transaction callback is required.');
      const client = await pool.connect();
      let settled = false;
      try {
        await client.query('BEGIN');
        const tx = Object.freeze({
          async query(sql, params = []) {
            if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('SQL query must be a non-empty string.');
            if (!Array.isArray(params)) throw new TypeError('SQL parameters must be an array.');
            const result = await client.query(sql, params);
            return Object.freeze({
              rows: result.rows || [],
              rowCount: Number.isInteger(result.rowCount) ? result.rowCount : (result.rows || []).length
            });
          }
        });
        const value = await work(tx);
        await client.query('COMMIT');
        settled = true;
        return value;
      } catch (error) {
        if (!settled) await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async close() {
      if (typeof pool.end === 'function') await pool.end();
    }
  });
}

function createDatabaseAdapter({ driver = 'postgres', postgresPool, mariaDbPool } = {}) {
  if (driver === 'postgres') return createPostgresAdapter(postgresPool);
  if (driver === 'mariadb') return createMariaDbAdapter(mariaDbPool);
  throw new Error('Unsupported DATABASE_DRIVER. Supported: postgres, mariadb.');
}

module.exports = { createDatabaseAdapter, createPostgresAdapter };
