'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createMariaDb = require('../db-mariadb');

test('MariaDB configuration requires explicit credentials', () => {
  assert.throws(
    () => createMariaDb({ driver: { createPool() {} }, env: {} }),
    /MARIADB_HOST.*MARIADB_DATABASE.*MARIADB_USER.*MARIADB_PASSWORD/
  );
});

test('MariaDB adapter normalizes select and mutation results', async () => {
  const calls = [];
  const driver = {
    createPool(options) {
      calls.push(options);
      return {
        async query(sql, params) {
          if (sql === 'SELECT 1') return [{ value: 1 }];
          return { affectedRows: 2, insertId: 17 };
        },
        async getConnection() {
          return {
            async query() { return [{ id: 3 }]; },
            async beginTransaction() {},
            async commit() {},
            async rollback() {},
            release() {}
          };
        },
        async end() {}
      };
    }
  };
  const db = createMariaDb({
    driver,
    env: {
      MARIADB_HOST: 'localhost',
      MARIADB_DATABASE: 'funeral_test',
      MARIADB_USER: 'test_user',
      MARIADB_PASSWORD: 'test_password'
    }
  });

  assert.equal(calls[0].charset, 'utf8mb4');
  assert.deepEqual(await db.query('SELECT 1'), {
    rows: [{ value: 1 }], rowCount: 1, insertId: null
  });
  assert.deepEqual(await db.query('UPDATE example SET active = 1'), {
    rows: [], rowCount: 2, insertId: 17
  });
  const connection = await db.connect();
  assert.deepEqual(await connection.query('SELECT id FROM example'), {
    rows: [{ id: 3 }], rowCount: 1, insertId: null
  });
  await connection.beginTransaction();
  await connection.commit();
  await connection.rollback();
  connection.release();
  await db.end();
});
