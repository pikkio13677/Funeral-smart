'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const mariadb = require('mariadb');

const connectionUrl = process.env.MARIADB_TEST_URL;

function assertDisposableTestDatabase(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  const database = decodeURIComponent(url.pathname.substring(1));
  if (!loopback || !database.endsWith('_test')) {
    throw new Error('Safety stop: tenant schema tests require loopback and a database ending in _test.');
  }
}

test('MariaDB tenant customers/cases schema enforces company boundaries', { skip: !connectionUrl }, async () => {
  assertDisposableTestDatabase(connectionUrl);
  const url = new URL(connectionUrl);
  const pool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.substring(1)),
    connectionLimit: 2,
    acquireTimeout: 10000
  });

  try {
    const schema = await fs.readFile(
      path.join(__dirname, '../migrations/mariadb/002_tenant_customers_cases.sql'),
      'utf8'
    );
    const executable = schema.replace(/^\\s*--.*$/gm, '');
    for (const statement of executable.split(';').map(s => s.trim()).filter(Boolean)) {
      await pool.query(statement);
    }

    await pool.query('DELETE FROM funeral_cases');
    await pool.query('DELETE FROM customers');

    const companyA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const companyB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const customerA = '11111111-1111-4111-8111-111111111111';
    const customerB = '22222222-2222-4222-8222-222222222222';
    const caseA = '33333333-3333-4333-8333-333333333333';
    const caseB = '44444444-4444-4444-8444-444444444444';

    await pool.query(
      'INSERT INTO customers (id, company_id, first_name, last_name) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
      [customerA, companyA, 'Mario', 'Rossi', customerB, companyB, 'Luigi', 'Bianchi']
    );
    await pool.query(
      `INSERT INTO funeral_cases
        (id, company_id, case_code, customer_id, deceased_first_name, deceased_last_name, service_type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [caseA, companyA, 'FS-001', customerA, 'Anna', 'Rossi', 'Cremazione + Sepoltura']
    );

    const visibleA = await pool.query(
      'SELECT id, first_name FROM customers WHERE company_id = ? ORDER BY id',
      [companyA]
    );
    assert.equal(visibleA.length, 1);
    assert.equal(visibleA[0].id, customerA);

    const visibleCasesA = await pool.query(
      'SELECT case_code, service_type FROM funeral_cases WHERE company_id = ?',
      [companyA]
    );
    assert.equal(visibleCasesA.length, 1);
    assert.equal(visibleCasesA[0].service_type, 'Cremazione + Sepoltura');

    await assert.rejects(
      pool.query(
        `INSERT INTO funeral_cases
          (id, company_id, case_code, customer_id, deceased_first_name, deceased_last_name, service_type)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [caseB, companyA, 'FS-002', customerB, 'Paolo', 'Bianchi', 'Sepoltura']
      ),
      error => error && error.code === 'ER_NO_REFERENCED_ROW_2'
    );

    await pool.query(
      `INSERT INTO funeral_cases
        (id, company_id, case_code, customer_id, deceased_first_name, deceased_last_name, service_type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [caseB, companyB, 'FS-001', customerB, 'Paolo', 'Bianchi', 'Sepoltura']
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO funeral_cases
          (id, company_id, case_code, deceased_first_name, deceased_last_name, service_type)
         VALUES (?, ?, ?, ?, ?, ?)`,
        ['55555555-5555-4555-8555-555555555555', companyA, 'FS-001', 'Altro', 'Cliente', 'Sepoltura']
      ),
      error => error && error.code === 'ER_DUP_ENTRY'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO funeral_cases
          (id, company_id, case_code, deceased_first_name, deceased_last_name, service_type, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['66666666-6666-4666-8666-666666666666', companyA, 'FS-003', 'Altro', 'Cliente', 'Sepoltura', 'unknown']
      ),
      error => error && error.code === 'ER_CHECK_CONSTRAINT_VIOLATED'
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO funeral_cases
          (id, company_id, case_code, deceased_first_name, deceased_last_name, service_type, estimated_total)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['77777777-7777-4777-8777-777777777777', companyA, 'FS-004', 'Altro', 'Cliente', 'Sepoltura', -1]
      ),
      error => error && error.code === 'ER_CHECK_CONSTRAINT_VIOLATED'
    );
  } finally {
    await pool.query('DELETE FROM funeral_cases').catch(() => {});
    await pool.query('DELETE FROM customers').catch(() => {});
    await pool.end();
  }
});
