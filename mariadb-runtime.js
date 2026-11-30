'use strict';

const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('./database-adapter-mariadb');

const SAFE_DATABASE_SUFFIX = /_(?:test|staging)$/;

function readMariaDbConfig(env = process.env) {
  const host = String(env.MARIADB_HOST || '').trim().toLowerCase();
  const database = String(env.MARIADB_DATABASE || '').trim();
  const user = String(env.MARIADB_USER || '').trim();
  const password = env.MARIADB_PASSWORD;

  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('MariaDB staging connection blocked: MARIADB_HOST must be loopback.');
  }
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database) || !SAFE_DATABASE_SUFFIX.test(database)) {
    throw new Error('MariaDB staging connection blocked: database name must end in _test or _staging.');
  }
  if (!user || user.toLowerCase() === 'root' || typeof password !== 'string' || password.length < 12) {
    throw new Error('MariaDB staging connection blocked: use a dedicated non-root user and a configured password.');
  }

  const port = Number(env.MARIADB_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('MARIADB_PORT is invalid.');
  }

  return Object.freeze({ host, port, user, password, database });
}

function createMariaDbRuntime({ env = process.env, connectionLimit = 5 } = {}) {
  const config = readMariaDbConfig(env);
  const pool = mariadb.createPool({
    ...config,
    connectionLimit,
    connectTimeout: 5000,
    acquireTimeout: 10000,
    charset: 'utf8mb4',
    timezone: 'Z',
    multipleStatements: false
  });
  const adapter = createMariaDbAdapter(pool);
  return Object.freeze({
    adapter,
    async ping() {
      const result = await adapter.query('SELECT DATABASE() AS databaseName, VERSION() AS serverVersion');
      return result.rows[0];
    },
    async close() {
      await adapter.close();
    }
  });
}

module.exports = { createMariaDbRuntime, readMariaDbConfig };
