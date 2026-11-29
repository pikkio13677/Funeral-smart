'use strict';

// MariaDB connection foundation. This module is intentionally not wired into
// the running API until all PostgreSQL SQL has been ported and tested.
function createMariaDb({ driver = require('mariadb'), env = process.env } = {}) {
  const required = ['MARIADB_HOST', 'MARIADB_DATABASE', 'MARIADB_USER', 'MARIADB_PASSWORD'];
  const missing = required.filter(key => !env[key]);
  if (missing.length) {
    throw new Error('Configurazione MariaDB incompleta: ' + missing.join(', '));
  }

  const pool = driver.createPool({
    host: env.MARIADB_HOST,
    port: Number(env.MARIADB_PORT || 3306),
    database: env.MARIADB_DATABASE,
    user: env.MARIADB_USER,
    password: env.MARIADB_PASSWORD,
    connectionLimit: Number(env.MARIADB_CONNECTION_LIMIT || 10),
    acquireTimeout: Number(env.MARIADB_ACQUIRE_TIMEOUT_MS || 10000),
    connectTimeout: Number(env.MARIADB_CONNECT_TIMEOUT_MS || 10000),
    charset: 'utf8mb4',
    multipleStatements: true, // trusted, version-controlled migration files only
    timezone: 'Z',
    ssl: env.MARIADB_TLS === 'true'
      ? { rejectUnauthorized: env.MARIADB_TLS_REJECT_UNAUTHORIZED !== 'false' }
      : undefined
  });

  function normalize(result) {
    const isRows = Array.isArray(result);
    return {
      rows: isRows ? result : [],
      rowCount: isRows ? result.length : Number(result && result.affectedRows || 0),
      insertId: result && result.insertId != null ? result.insertId : null
    };
  }

  return {
    async query(sql, params = []) {
      return normalize(await pool.query(sql, params));
    },
    async connect() {
      const connection = await pool.getConnection();
      return {
        async query(sql, params = []) {
          return normalize(await connection.query(sql, params));
        },
        beginTransaction: () => connection.beginTransaction(),
        commit: () => connection.commit(),
        rollback: () => connection.rollback(),
        release: () => connection.release()
      };
    },
    end: () => pool.end()
  };
}

module.exports = createMariaDb;
