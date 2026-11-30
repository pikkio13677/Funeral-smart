'use strict';

const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('./database-adapter-mariadb');

const SAFE_DATABASE_SUFFIX = /_(?:test|staging)$/;

function readMariaDbConfig(env = process.env) {
  // CI may supply a single disposable URL; production/staging runtime uses
  // explicit fields. Both paths pass through the same loopback and DB-suffix guards.
  let urlConfig = null;
  if (env.MARIADB_TEST_URL) {
    let parsed;
    try { parsed = new URL(env.MARIADB_TEST_URL); }
    catch (_) { throw new Error('MARIADB_TEST_URL is invalid.'); }
    if (parsed.protocol !== 'mariadb:' && parsed.protocol !== 'mysql:') {
      throw new Error('MARIADB_TEST_URL must use the mariadb:// or mysql:// protocol.');
    }
    urlConfig = {
      host: parsed.hostname,
      port: parsed.port || '3306',
      database: decodeURIComponent(parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname),
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password)
    };
  }
  const host = String(env.MARIADB_HOST || urlConfig?.host || '').trim().toLowerCase();
  const database = String(env.MARIADB_DATABASE || urlConfig?.database || '').trim();
  const user = String(env.MARIADB_USER || urlConfig?.user || '').trim();
  const password = env.MARIADB_PASSWORD ?? urlConfig?.password;

  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error('MariaDB staging connection blocked: MARIADB_HOST must be loopback.');
  }
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(database) || !SAFE_DATABASE_SUFFIX.test(database)) {
    throw new Error('MariaDB staging connection blocked: database name must end in _test or _staging.');
  }
  if (!user || user.toLowerCase() === 'root' || typeof password !== 'string' || password.length < 12) {
    throw new Error('MariaDB staging connection blocked: use a dedicated non-root user and a configured password.');
  }

  const port = Number(env.MARIADB_PORT || urlConfig?.port || 3306);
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
