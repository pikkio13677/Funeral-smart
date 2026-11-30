'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const mariadb = require('mariadb');
const crypto = require('node:crypto');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createPublicIntakeRouter = require('../public-intake-routes');

const connectionUrl = process.env.MARIADB_TEST_URL;
const enabled = Boolean(connectionUrl);

function assertDisposableTestDatabase(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
  const database = decodeURIComponent(url.pathname.substring(1));
  if (!loopback || !database.endsWith('_test')) {
    throw new Error('Safety stop: MariaDB integration tests require loopback host and a database name ending in _test.');
  }
}

test('MariaDB public-intake routes against disposable database', { skip: !enabled }, async () => {
  assertDisposableTestDatabase(connectionUrl);
  const parsedUrl = new URL(connectionUrl);
  const pool = mariadb.createPool({
    host: parsedUrl.hostname,
    port: Number(parsedUrl.port || 3306),
    user: decodeURIComponent(parsedUrl.username),
    password: decodeURIComponent(parsedUrl.password),
    database: decodeURIComponent(parsedUrl.pathname.substring(1)),
    connectionLimit: 3,
    acquireTimeout: 10000
  });
  const db = createMariaDbAdapter(pool);
  let server;
  const testSuffix = crypto.randomUUID().slice(0, 8);
  const inquiryIds = [];
  const providerApplicationIds = [];
  try {
    const schema = await fs.readFile(path.join(__dirname, '../migrations/mariadb/001_public_intake.sql'), 'utf8');
    const executableSchema = schema.replace(/^\s*--.*$/gm, '');
    for (const statement of executableSchema.split(';').map(part => part.trim()).filter(Boolean)) {
      await db.query(statement);
    }

    const app = express();
    app.use(express.json({ limit: '30kb' }));
    const allowStagingTest = (_req, _res, next) => next();
    const allowRateLimitedTest = (_req, _res, next) => next();
    const notificationCalls = [];
    const emailNotifications = {
      async notifyInquiry(payload) { notificationCalls.push({ type: 'inquiry', payload }); },
      async notifyProviderApplication(payload) { notificationCalls.push({ type: 'provider', payload }); }
    };
    app.use('/api/v1', createPublicIntakeRouter({
      database: db,
      emailNotifications,
      stagingSubmissionGuard: allowStagingTest,
      submissionLimiter: allowRateLimitedTest
    }));
    app.use((error, _req, res, _next) => {
      res.status(500).json({ error: 'test route error', detail: error.message });
    });

    server = http.createServer(app);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    const inquiryResponse = await fetch(`${baseUrl}/inquiries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        city: 'Torino-' + testSuffix,
        serviceType: 'Cremazione + Sepoltura',
        contactEmail: 'family@example.invalid',
        privacyConsent: true
      })
    });
    const inquiryBody = await inquiryResponse.json();
    assert.equal(inquiryResponse.status, 201, JSON.stringify(inquiryBody));
    assert.ok(inquiryBody.data.id > 0);
    inquiryIds.push(inquiryBody.data.id);
    assert.ok(inquiryBody.data.createdAt);
    assert.equal(inquiryBody.message, 'Richiesta ricevuta. Non è ancora stata inoltrata a un’impresa.');

    const providerPayload = {
      businessName: 'Impresa Test',
      vatNumber: 'ITTEST' + testSuffix.toUpperCase(),
      city: 'Torino',
      email: 'provider@example.invalid',
      acceptsVerification: true
    };
    const providerResponse = await fetch(`${baseUrl}/provider-applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(providerPayload)
    });
    const providerBody = await providerResponse.json();
    assert.equal(providerResponse.status, 201, JSON.stringify(providerBody));
    assert.ok(providerBody.data.id > 0);
    providerApplicationIds.push(providerBody.data.id);
    assert.ok(providerBody.data.createdAt);

    const duplicateResponse = await fetch(`${baseUrl}/provider-applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...providerPayload, businessName: 'Impresa Duplicata', email: 'duplicate@example.invalid' })
    });
    assert.equal(duplicateResponse.status, 409);

    const invalidResponse = await fetch(`${baseUrl}/inquiries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ city: 'T', serviceType: 'Altro', privacyConsent: true })
    });
    assert.equal(invalidResponse.status, 400);

    assert.equal(notificationCalls.length, 2, 'only successful submissions should trigger notification stubs');
    assert.deepEqual(notificationCalls.map(call => call.type), ['inquiry', 'provider']);
    const stored = await db.query('SELECT city, service_type AS serviceType FROM inquiries WHERE id = ?', [inquiryBody.data.id]);
    assert.equal(stored.rows.length, 1);

    assert.equal(stored.rows[0].serviceType, 'Cremazione + Sepoltura');

    const committed = await db.transaction(async tx => {
      const insert = await tx.query(
        `INSERT INTO inquiries
          (city, service_type, contact_email, privacy_consent, status)
         VALUES (?, ?, ?, ?, ?)`,
        ['Bologna-transaction-commit-' + testSuffix, 'Sepoltura', 'commit-' + testSuffix + '@example.invalid', true, 'received']
      );
      assert.ok(insert.insertId > 0);
      inquiryIds.push(insert.insertId);
      const selected = await tx.query(
        'SELECT city FROM inquiries WHERE id = ?',
        [insert.insertId]
      );
      assert.equal(selected.rows[0].city, 'Bologna-transaction-commit-' + testSuffix);
      return selected.rows[0].city;
    });
    assert.equal(committed, 'Bologna-transaction-commit-' + testSuffix);

    await assert.rejects(() => db.transaction(async tx => {
      await tx.query(
        `INSERT INTO inquiries
          (city, service_type, contact_email, privacy_consent, status)
         VALUES (?, ?, ?, ?, ?)`,
        ['Bologna-transaction-rollback-' + testSuffix, 'Sepoltura', 'rollback-' + testSuffix + '@example.invalid', true, 'received']
      );
      throw new Error('forced rollback test');
    }), /forced rollback test/);
    const rolledBack = await db.query(
      'SELECT id FROM inquiries WHERE city = ?',
      ['Bologna-transaction-rollback-' + testSuffix]
    );
    assert.equal(rolledBack.rowCount, 0, 'failed transaction must not persist its insert');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    for (const id of inquiryIds.reverse()) {
      await db.query('DELETE FROM inquiries WHERE id = ?', [id]).catch(() => {});
    }
    for (const id of providerApplicationIds) {
      await db.query('DELETE FROM provider_applications WHERE id = ?', [id]).catch(() => {});
    }
    await db.close();
  }
});
