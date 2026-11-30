'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');

const connectionUrl = process.env.MARIADB_TEST_URL;

test('MariaDB marketplace schema supports verified providers, price lists and single active inquiry assignments', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: marketplace integration requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 2, acquireTimeout: 10000
  });
  const providerId = crypto.randomUUID();
  const priceListId = crypto.randomUUID();
  const inquiryId = null;
  const firstAssignmentId = crypto.randomUUID();
  const secondAssignmentId = crypto.randomUUID();
  let createdInquiryId;

  try {
    const [serviceRows] = await pool.query(
      "SELECT id FROM service_types WHERE code = 'burial' AND active = TRUE LIMIT 1"
    );
    assert.equal(serviceRows.length, 1);
    const serviceId = serviceRows[0].id;

    await pool.query(
      "INSERT INTO providers(id,business_name,vat_number,city,province,status,verification_date) VALUES(?,?,?,?,?,'verified',NOW(3))",
      [providerId, 'Impresa Marketplace Test', 'TEST' + providerId.slice(0, 8), 'Brescia', 'BS']
    );
    await pool.query(
      'INSERT INTO provider_services(provider_id,service_type_id) VALUES(?,?)',
      [providerId, serviceId]
    );
    await pool.query(
      "INSERT INTO price_lists(id,provider_id,service_type_id,title,total_euro,vat_included,included_items,excluded_items,published) VALUES(?,?,?,?,?,?,?, ?, FALSE)",
      [priceListId, providerId, serviceId, 'Listino test', 1250.00, true, JSON.stringify(['Voce inclusa']), JSON.stringify([])]
    );

    const inquiryResult = await pool.query(
      "INSERT INTO inquiries(city,service_type,contact_email,privacy_consent,status) VALUES(?,?,?,TRUE,'reviewed')",
      ['Brescia', 'burial', 'marketplace-test@example.invalid']
    );
    createdInquiryId = Number(inquiryResult.insertId);
    assert.ok(createdInquiryId > 0);

    await pool.query(
      "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,status) VALUES(?,?,?,'active')",
      [firstAssignmentId, createdInquiryId, providerId]
    );
    await assert.rejects(
      pool.query(
        "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,status) VALUES(?,?,?,'active')",
        [secondAssignmentId, createdInquiryId, providerId]
      ),
      error => error.code === 'ER_DUP_ENTRY'
    );

    await pool.query(
      "UPDATE inquiry_provider_assignments SET status='revoked',revoked_at=NOW(3),revocation_reason='Test revocation' WHERE id=?",
      [firstAssignmentId]
    );
    await pool.query(
      "INSERT INTO inquiry_provider_assignments(id,inquiry_id,provider_id,status) VALUES(?,?,?,'active')",
      [secondAssignmentId, createdInquiryId, providerId]
    );

    const [rows] = await pool.query(
      'SELECT COUNT(*) AS total FROM inquiry_provider_assignments WHERE inquiry_id=?',
      [createdInquiryId]
    );
    assert.equal(Number(rows[0].total), 2);
    const [priceRows] = await pool.query('SELECT included_items FROM price_lists WHERE id=?', [priceListId]);
    assert.deepEqual(JSON.parse(priceRows[0].included_items), ['Voce inclusa']);
  } finally {
    if (createdInquiryId) {
      await pool.query('DELETE FROM inquiry_provider_assignments WHERE inquiry_id=?', [createdInquiryId]);
      await pool.query('DELETE FROM inquiries WHERE id=?', [createdInquiryId]);
    }
    await pool.query('DELETE FROM price_lists WHERE id=?', [priceListId]);
    await pool.query('DELETE FROM provider_services WHERE provider_id=?', [providerId]);
    await pool.query('DELETE FROM providers WHERE id=?', [providerId]);
    await pool.end();
  }
});
