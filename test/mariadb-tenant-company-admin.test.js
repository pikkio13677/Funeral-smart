'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createTenantCompanyAdminRouter = require('../tenant-company-admin-routes');
const createTenantAuditRouter = require('../tenant-audit-routes');

const connectionUrl = process.env.MARIADB_TEST_URL;

function response() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function routeHandler(router, routePath, method) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, 'missing route ' + method.toUpperCase() + ' ' + routePath);
  return layer.route.stack.at(-1).handle;
}

test('MariaDB tenant company administration preserves final active administrator', { skip: !connectionUrl }, async () => {
  const url = new URL(connectionUrl);
  const database = decodeURIComponent(url.pathname.slice(1));
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname) || !database.endsWith('_test')) {
    throw new Error('Safety stop: tenant company admin test requires loopback and _test database.');
  }
  const pool = mariadb.createPool({
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database, connectionLimit: 2, acquireTimeout: 10000
  });
  const adapter = createMariaDbAdapter(pool);
  const router = createTenantCompanyAdminRouter(adapter);
  const ids = {
    company: crypto.randomUUID(), adminUser: crypto.randomUUID(), managerUser: crypto.randomUUID(),
    adminMembership: crypto.randomUUID(), managerMembership: crypto.randomUUID()
  };
  const tenant = { companyId: ids.company, membershipId: ids.adminMembership, role: 'admin' };
  const reqBase = { tenant, user: { id: ids.adminUser, username: 'admin-test' }, ip: '127.0.0.1' };

  try {
    await adapter.query(
      'INSERT INTO app_users (id, username, display_name, password_hash, role) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
      [ids.adminUser, 'company-admin-' + ids.adminUser.slice(0, 8), 'Admin Test', 'test-hash', 'admin',
       ids.managerUser, 'company-manager-' + ids.managerUser.slice(0, 8), 'Manager Test', 'test-hash', 'manager']
    );
    await adapter.query('INSERT INTO companies (id, legal_name, status) VALUES (?, ?, ?)', [ids.company, 'Azienda di test', 'active']);
    await adapter.query(
      'INSERT INTO company_memberships (id, company_id, user_id, role, status) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
      [ids.adminMembership, ids.company, ids.adminUser, 'admin', 'active',
       ids.managerMembership, ids.company, ids.managerUser, 'manager', 'active']
    );

    const profile = response();
    await routeHandler(router, '/company/profile', 'get')(reqBase, profile, error => { throw error; });
    assert.equal(profile.body.data.legalName, 'Azienda di test');

    const patch = response();
    await routeHandler(router, '/company/profile', 'patch')({
      ...reqBase, body: { city: 'Roma' }
    }, patch, error => { throw error; });
    assert.equal(patch.body.data.city, 'Roma');

    const members = response();
    await routeHandler(router, '/company/members', 'get')(reqBase, members, error => { throw error; });
    assert.equal(members.body.data.length, 2);

    const lastAdmin = response();
    await routeHandler(router, '/company/members/:membershipId', 'patch')({
      ...reqBase, params: { membershipId: ids.adminMembership }, body: { status: 'suspended' }
    }, lastAdmin, error => { throw error; });
    assert.equal(lastAdmin.statusCode, 409);

    const managerUpdate = response();
    await routeHandler(router, '/company/members/:membershipId', 'patch')({
      ...reqBase, params: { membershipId: ids.managerMembership }, body: { status: 'suspended' }
    }, managerUpdate, error => { throw error; });
    assert.equal(managerUpdate.statusCode, 200);
    assert.equal(managerUpdate.body.data.status, 'suspended');

    const audit = await adapter.query(
      "SELECT COUNT(*) AS total FROM audit_log WHERE company_id = ? AND membership_id = ?",
      [ids.company, ids.adminMembership]
    );
    assert.equal(Number(audit.rows[0].total), 1);

    const auditRouter = createTenantAuditRouter(adapter);
    const activity = response();
    await routeHandler(auditRouter, '/company/activity', 'get')({ ...reqBase, query: { limit: '10' } }, activity, error => { throw error; });
    assert.equal(activity.body.data.length, 1);
    assert.equal(activity.body.data[0].action, 'company.membership.updated');
  } finally {
    await adapter.query('DELETE FROM audit_log WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM company_memberships WHERE company_id = ?', [ids.company]);
    await adapter.query('DELETE FROM companies WHERE id = ?', [ids.company]);
    await adapter.query('DELETE FROM app_users WHERE id IN (?, ?)', [ids.adminUser, ids.managerUser]);
    await adapter.close();
  }
});
