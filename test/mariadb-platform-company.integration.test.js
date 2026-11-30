'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const http = require('node:http');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createPlatformAccess = require('../platform-access');
const createPlatformCompanyRouter = require('../platform-company-routes');

const connectionUrl = process.env.MARIADB_TEST_URL;

test('MariaDB platform company console lists companies, members and commits audited status changes', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: platform console test requires loopback and _test database.');
  }
  const rawPool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 3, acquireTimeout: 10000
  });
  const adapter = createMariaDbAdapter(rawPool);
  const ids = { owner: crypto.randomUUID(), member: crypto.randomUUID(), company: crypto.randomUUID(), membership: crypto.randomUUID() };
  const platformAccess = createPlatformAccess(adapter);
  const router = createPlatformCompanyRouter(adapter, {
    authenticate(req, _res, next) { req.user = { id: ids.owner, username: 'platform-owner-test' }; next(); },
    requirePlatformRole: platformAccess.requirePlatformRole
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1/platform', router);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;

  try {
    await adapter.query(
      'INSERT INTO app_users(id,username,display_name,password_hash,role,active,totp_enabled_at) VALUES(?,?,?,?,?,TRUE,NOW(3)),(?,?,?,?,?,TRUE,NULL)',
      [ids.owner, 'platform-owner-' + ids.owner.slice(0, 8), 'Platform Owner', 'test-hash', 'platform_owner',
       ids.member, 'platform-member-' + ids.member.slice(0, 8), 'Company Member', 'test-hash', 'operator']
    );
    await adapter.query(
      "INSERT INTO platform_access(user_id,role,status) VALUES(?,'owner','active')",
      [ids.owner]
    );
    await adapter.query(
      "INSERT INTO companies(id,legal_name,city,status) VALUES(?,?,?,'active')",
      [ids.company, 'Azienda Console Test', 'Brescia']
    );
    await adapter.query(
      "INSERT INTO company_memberships(id,company_id,user_id,role,status) VALUES(?,?,?,'manager','active')",
      [ids.membership, ids.company, ids.member]
    );

    const list = await fetch(base + '/api/v1/platform/companies?status=active&q=Console');
    assert.equal(list.status, 200);
    const listBody = await list.json();
    assert.equal(listBody.data.length, 1);
    assert.equal(listBody.data[0].legalName, 'Azienda Console Test');

    const members = await fetch(base + '/api/v1/platform/companies/' + ids.company + '/members');
    assert.equal(members.status, 200);
    const memberBody = await members.json();
    assert.equal(memberBody.data.length, 1);
    assert.equal(memberBody.data[0].username.startsWith('platform-member-'), true);
    assert.equal('passwordHash' in memberBody.data[0], false);

    const update = await fetch(base + '/api/v1/platform/companies/' + ids.company + '/status', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'suspended', reason: 'Verifica amministrativa MariaDB' })
    });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).data.status, 'suspended');

    const audit = await fetch(base + '/api/v1/platform/audit?action=platform.company.suspended&resource=company&resourceId=' + ids.company);
    assert.equal(audit.status, 200);
    const auditBody = await audit.json();
    assert.equal(auditBody.data.length, 1);
    assert.equal(auditBody.data[0].reason, 'Verifica amministrativa MariaDB');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await adapter.query('DELETE FROM platform_audit_log WHERE resource_id = ?', [ids.company]);
    await adapter.query('DELETE FROM company_memberships WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM companies WHERE id = ?', [ids.company]);
    await adapter.query('DELETE FROM platform_access WHERE user_id = ?', [ids.owner]);
    await adapter.query('DELETE FROM app_users WHERE id IN (?, ?)', [ids.owner, ids.member]);
    await adapter.close();
  }
});
