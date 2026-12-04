'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabaseAdapter, createPostgresAdapter } = require('../database-adapter');

test('database adapter requires a PostgreSQL pool', () => {
  assert.throws(() => createPostgresAdapter({}), /PostgreSQL pool/);
});

test('PostgreSQL adapter normalizes query results', async () => {
  const pool = {
    query: async () => ({ rows: [{ id: 7 }], rowCount: 1 }),
    connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release() {} })
  };
  const db = createDatabaseAdapter({ postgresPool: pool });
  assert.equal(db.dialect, 'postgres');
  assert.deepEqual(await db.query('SELECT 1'), { rows: [{ id: 7 }], rowCount: 1 });
});

test('transaction commits and releases its connection', async () => {
  const calls = [];
  const pool = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({
    query: async sql => { calls.push(sql); return { rows: [{ ok: true }], rowCount: 1 }; },
    release: () => calls.push('RELEASE')
  }) };
  const db = createPostgresAdapter(pool);
  const result = await db.transaction(async tx => (await tx.query('SELECT 1')).rows[0]);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, ['BEGIN', 'SELECT 1', 'COMMIT', 'RELEASE']);
});

test('transaction rolls back on callback failure and releases connection', async () => {
  const calls = [];
  const pool = { query: async () => ({ rows: [], rowCount: 0 }), connect: async () => ({
    query: async sql => { calls.push(sql); return { rows: [], rowCount: 0 }; },
    release: () => calls.push('RELEASE')
  }) };
  const db = createPostgresAdapter(pool);
  await assert.rejects(() => db.transaction(async () => { throw new Error('expected'); }), /expected/);
  assert.deepEqual(calls, ['BEGIN', 'ROLLBACK', 'RELEASE']);
});

test('MariaDB factory requires a compatible pool and returns the MariaDB adapter', async () => {
  assert.throws(() => createDatabaseAdapter({ driver: 'mariadb' }), /MariaDB pool/);
  const pool = {
    query: async () => [{ id: 9 }],
    getConnection: async () => ({
      beginTransaction: async () => {},
      query: async () => [{ id: 10 }],
      commit: async () => {}, rollback: async () => {}, release() {}
    }),
    end: async () => {}
  };
  const db = createDatabaseAdapter({ driver: 'mariadb', mariaDbPool: pool });
  assert.equal(db.dialect, 'mariadb');
  assert.deepEqual((await db.query('SELECT 1')).rows, [{ id: 9 }]);
});
