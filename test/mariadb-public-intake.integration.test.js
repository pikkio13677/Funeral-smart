'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');

const connectionUrl = process.env.MARIADB_TEST_URL;
const enabled = Boolean(connectionUrl);

function assertDisposableTestDatabase(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!loopback || !database.endsWith('_test')) {
    throw new Error('Safety stop: MariaDB integration tests require loopback host and a database name ending in _test.');
  }
}

test('MariaDB public-intake integration (disposable database)', { skip: !enabled }, async () => {
  assertDisposableTestDatabase(connectionUrl);
  const parsedUrl = new URL(connectionUrl);\n  const pool = mariadb.createPool({\n    host: parsedUrl.hostname,\n    port: Number(parsedUrl.port || 3306),\n    user: decodeURIComponent(parsedUrl.username),\n    password: decodeURIComponent(parsedUrl.password),\n    database: decodeURIComponent(parsedUrl.pathname.replace(/^\\//, '')),\n    connectionLimit: 2,\n    acquireTimeout: 10000\n  });
  const db = createMariaDbAdapter(pool);
  try {
    const schema = await fs.readFile(path.join(__dirname, '../migrations/mariadb/001_public_intake.sql'), 'utf8');
    for (const statement of schema.split(';').map(part => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }

    await db.query('DELETE FROM inquiries');
    await db.query('DELETE FROM provider_applications');

    const inquiry = await db.query(
      'INSERT INTO inquiries (city, service_type, contact_email, privacy_consent) VALUES (?, ?, ?, TRUE)',
      ['Torino', 'Cremazione + Sepoltura', 'family@example.invalid']
    );
    assert.equal(inquiry.rowCount, 1);
    assert.ok(inquiry.insertId > 0);

    const provider = await db.query(
      'INSERT INTO provider_applications (business_name, vat_number, city, email) VALUES (?, ?, ?, ?)',
      ['Impresa Test', 'ITTEST000000001', 'Torino', 'provider@example.invalid']
    );
    assert.equal(provider.rowCount, 1);
    assert.ok(provider.insertId > 0);

    await assert.rejects(
      () => db.query(
        'INSERT INTO provider_applications (business_name, vat_number, city, email) VALUES (?, ?, ?, ?)',
        ['Impresa Duplicata', 'ITTEST000000001', 'Torino', 'duplicate@example.invalid']
      ),
      error => Number(error.errno) === 1062 || error.code === 'ER_DUP_ENTRY'
    );

    await assert.rejects(
      () => db.transaction(async tx => {
        await tx.query(
          'INSERT INTO inquiries (city, service_type, contact_phone, privacy_consent) VALUES (?, ?, ?, TRUE)',
          ['Milano', 'Sepoltura', '+390000000000']
        );
        throw new Error('rollback-probe');
      }),
      /rollback-probe/
    );

    const rows = await db.query('SELECT city FROM inquiries ORDER BY id');
    assert.equal(rows.rows.length, 1, 'transaction rollback must leave only the first inquiry');
    assert.equal(rows.rows[0].city, 'Torino');
  } finally {
    await db.query('DELETE FROM inquiries').catch(() => {});
    await db.query('DELETE FROM provider_applications').catch(() => {});
    await db.close();
  }
});
