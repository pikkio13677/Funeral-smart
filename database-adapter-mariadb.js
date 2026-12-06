'use strict';

/**
 * Explicit MariaDB adapter for isolated conversion work.
 * Runtime access remains restricted by mariadb-runtime.js to loopback _test/_staging databases.
 */
function normalizeRow(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key,
    typeof value === 'bigint'
      ? (value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString())
      : value
  ]));
}

function createMariaDbAdapter(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.getConnection !== 'function') {
    throw new TypeError('A MariaDB pool exposing query() and getConnection() is required.');
  }

  return Object.freeze({
    dialect: 'mariadb',

    async query(sql, params = []) {
      if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('SQL query must be a non-empty string.');
      if (!Array.isArray(params)) throw new TypeError('SQL parameters must be an array.');
      const result = await pool.query(sql, params);
      if (Array.isArray(result)) return Object.freeze({ rows: result.map(normalizeRow), rowCount: result.length, insertId: null });
      return Object.freeze({
        rows: [],
        rowCount: Number(result.affectedRows || 0),
        insertId: result.insertId == null ? null : Number(result.insertId)
      });
    },

    async transaction(work) {
      if (typeof work !== 'function') throw new TypeError('Transaction callback is required.');
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const tx = Object.freeze({
          async query(sql, params = []) {
            if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('SQL query must be a non-empty string.');
            if (!Array.isArray(params)) throw new TypeError('SQL parameters must be an array.');
            const result = await connection.query(sql, params);
            if (Array.isArray(result)) return Object.freeze({ rows: result.map(normalizeRow), rowCount: result.length, insertId: null });
            return Object.freeze({
              rows: [],
              rowCount: Number(result.affectedRows || 0),
              insertId: result.insertId == null ? null : Number(result.insertId)
            });
          }
        });
        const value = await work(tx);
        await connection.commit();
        return value;
      } catch (error) {
        try { await connection.rollback(); } catch (_rollbackError) { /* preserve original error */ }
        throw error;
      } finally {
        connection.release();
      }
    },

    async close() {
      if (typeof pool.end === 'function') await pool.end();
    }
  });
}

module.exports = { createMariaDbAdapter };
