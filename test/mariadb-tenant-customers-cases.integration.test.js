'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mariadb = require('mariadb');
const { createMariaDbAdapter } = require('../database-adapter-mariadb');
const createTenantCustomersCasesRouter = require('../tenant-customers-cases-routes');
const createTenantStaffVehiclesRouter = require('../tenant-staff-vehicles-routes');
const createTenantInventoryTasksRouter = require('../tenant-inventory-tasks-routes');
const createTenantDashboardRouter = require('../tenant-dashboard-routes');
const createTenantInvoicesPaymentsRouter = require('../tenant-invoices-payments-routes');
const { runMariaDbMigrations } = require('../migrate-mariadb');

const connectionUrl = process.env.MARIADB_TEST_URL;

function routeHandler(router, routePath, method) {
  const layer = router.stack.find(item => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, 'missing route ' + method.toUpperCase() + ' ' + routePath);
  return layer.route.stack.at(-1).handle;
}

function mockResponse() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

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
  const migrationEnv = {
    MARIADB_HOST: url.hostname,
    MARIADB_PORT: url.port || '3306',
    MARIADB_DATABASE: decodeURIComponent(url.pathname.substring(1)),
    MARIADB_USER: decodeURIComponent(url.username),
    MARIADB_PASSWORD: decodeURIComponent(url.password)
  };
  await runMariaDbMigrations({ env: migrationEnv });
  const pool = mariadb.createPool({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.substring(1)),
    connectionLimit: 2,
    acquireTimeout: 10000
  });

  const companyA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const companyB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const companyC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  try {
    for (const table of ['payments','invoices','tasks','stock_movements','inventory_items','vehicles','staff','funeral_cases','customers']) {
      await pool.query('DELETE FROM ' + table).catch(error => {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
      });
    }

    await pool.query('INSERT INTO companies (id, legal_name) VALUES (?, ?), (?, ?), (?, ?)', [companyA, 'Impresa test A', companyB, 'Impresa test B', companyC, 'Impresa test C vuota']);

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
      error => Boolean(error)
    );

    await assert.rejects(
      pool.query(
        `INSERT INTO funeral_cases
          (id, company_id, case_code, deceased_first_name, deceased_last_name, service_type, estimated_total)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ['77777777-7777-4777-8777-777777777777', companyA, 'FS-004', 'Altro', 'Cliente', 'Sepoltura', -1]
      ),
      error => Boolean(error)
    );
    const staffA = '88888888-8888-4888-8888-888888888888';
    const staffB = '99999999-9999-4999-8999-999999999999';
    const itemA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const itemB = 'bbbbbbbb-1111-4111-8111-111111111111';
    const invoiceA = 'cccccccc-1111-4111-8111-111111111111';
    const invoiceB = 'dddddddd-1111-4111-8111-111111111111';
    const paymentA = 'eeeeeeee-1111-4111-8111-111111111111';

    await pool.query(
      'INSERT INTO staff (id, company_id, first_name, last_name, role) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)',
      [staffA, companyA, 'Ada', 'Verdi', 'admin', staffB, companyB, 'Luca', 'Neri', 'admin']
    );
    await pool.query(
      'INSERT INTO inventory_items (id, company_id, name, category) VALUES (?, ?, ?, ?), (?, ?, ?, ?)',
      [itemA, companyA, 'Cofano demo A', 'cofani', itemB, companyB, 'Cofano demo B', 'cofani']
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO stock_movements (id, company_id, item_id, movement_type, quantity) VALUES (?, ?, ?, ?, ?)',
        ['12121212-1212-4121-8121-121212121212', companyA, itemB, 'out', 1]
      ),
      error => Boolean(error)
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO tasks (id, company_id, title, assigned_to) VALUES (?, ?, ?, ?)',
        ['13131313-1313-4131-8131-131313131313', companyA, 'Task cross tenant', staffB]
      ),
      error => Boolean(error)
    );
    await pool.query(
      'INSERT INTO invoices (id, company_id, invoice_number, case_id, customer_id, amount) VALUES (?, ?, ?, ?, ?, ?)',
      [invoiceA, companyA, 'INV-001', caseA, customerA, 100]
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO invoices (id, company_id, invoice_number, case_id, amount) VALUES (?, ?, ?, ?, ?)',
        ['14141414-1414-4141-8141-141414141414', companyA, 'INV-002', caseB, 100]
      ),
      error => Boolean(error)
    );
    await pool.query(
      'INSERT INTO invoices (id, company_id, invoice_number, amount) VALUES (?, ?, ?, ?)',
      [invoiceB, companyB, 'INV-001', 100]
    );
    await pool.query(
      'INSERT INTO payments (id, company_id, invoice_id, amount, method) VALUES (?, ?, ?, ?, ?)',
      [paymentA, companyA, invoiceA, 40, 'bank']
    );
    await assert.rejects(
      pool.query(
        'INSERT INTO payments (id, company_id, invoice_id, amount, method) VALUES (?, ?, ?, ?, ?)',
        ['15151515-1515-4151-8151-151515151515', companyA, invoiceB, 10, 'bank']
      ),
      error => Boolean(error)
    );
    const adapter = createMariaDbAdapter(pool);
    const router = createTenantCustomersCasesRouter(adapter);
    const tenant = { companyId: companyA, membershipId: 'abababab-abab-4bab-8bab-abababababab', role: 'admin' };
    const customerResponse = mockResponse();
    await routeHandler(router, '/customers', 'post')({
      tenant,
      body: { firstName: 'Cliente', lastName: 'ViaRoute', email: 'cliente@example.test' }
    }, customerResponse, error => { throw error; });
    assert.equal(customerResponse.statusCode, 201);
    assert.ok(customerResponse.body.data.id);
    assert.equal(customerResponse.body.data.firstName, 'Cliente');

    const caseResponse = mockResponse();
    await routeHandler(router, '/cases', 'post')({
      tenant,
      body: {
        caseCode: 'FS-ROUTE-01', customerId: customerResponse.body.data.id,
        deceasedFirstName: 'Defunto', deceasedLastName: 'Demo',
        serviceType: 'Cremazione + Sepoltura', estimatedTotal: 1250
      }
    }, caseResponse, error => { throw error; });
    assert.equal(caseResponse.statusCode, 201);
    assert.equal(caseResponse.body.data.caseCode, 'FS-ROUTE-01');

    const listResponse = mockResponse();
    await routeHandler(router, '/cases', 'get')({ tenant }, listResponse, error => { throw error; });
    assert.ok(listResponse.body.data.some(row => row.caseCode === 'FS-ROUTE-01'));

    const statusResponse = mockResponse();
    await routeHandler(router, '/cases/:id/status', 'patch')({
      tenant,
      params: { id: caseResponse.body.data.id },
      body: { status: 'planned' }
    }, statusResponse, error => { throw error; });
    assert.equal(statusResponse.body.data.status, 'planned');

    const staffVehicleRouter = createTenantStaffVehiclesRouter(adapter);
    const staffResponse = mockResponse();
    await routeHandler(staffVehicleRouter, '/staff', 'post')({
      tenant,
      body: { firstName: 'Operatore', lastName: 'Test', role: 'Autista' }
    }, staffResponse, error => { throw error; });
    assert.equal(staffResponse.statusCode, 201);
    assert.ok(staffResponse.body.data.id);

    const staffList = mockResponse();
    await routeHandler(staffVehicleRouter, '/staff', 'get')({ tenant }, staffList, error => { throw error; });
    assert.ok(staffList.body.data.some(row => row.id === staffResponse.body.data.id));

    const staffActive = mockResponse();
    await routeHandler(staffVehicleRouter, '/staff/:id/active', 'patch')({
      tenant, params: { id: staffResponse.body.data.id }, body: { active: false }
    }, staffActive, error => { throw error; });
    assert.equal(Boolean(staffActive.body.data.active), false);

    const vehicleResponse = mockResponse();
    await routeHandler(staffVehicleRouter, '/vehicles', 'post')({
      tenant,
      body: { plate: 'FS-TEST-01', makeModel: 'Mezzo demo', vehicleType: 'Funebre' }
    }, vehicleResponse, error => { throw error; });
    assert.equal(vehicleResponse.statusCode, 201);
    assert.equal(vehicleResponse.body.data.plate, 'FS-TEST-01');

    await pool.query(
      'INSERT INTO vehicles (id, company_id, plate, make_model) VALUES (?, ?, ?, ?)',
      ['aaaaaaaa-2222-4222-8222-222222222222', companyB, 'FS-TEST-01', 'Mezzo demo B']
    );

    const vehicleStatus = mockResponse();
    await routeHandler(staffVehicleRouter, '/vehicles/:id/status', 'patch')({
      tenant, params: { id: vehicleResponse.body.data.id }, body: { status: 'maintenance' }
    }, vehicleStatus, error => { throw error; });
    assert.equal(vehicleStatus.body.data.status, 'maintenance');

    const inventoryTaskRouter = createTenantInventoryTasksRouter(adapter);
    const itemResponse = mockResponse();
    await routeHandler(inventoryTaskRouter, '/inventory', 'post')({
      tenant,
      body: { sku: 'TEST-SKU-01', name: 'Articolo test', category: 'Demo', quantity: 2, minQuantity: 1, unit: 'pz', unitCost: 10 }
    }, itemResponse, error => { throw error; });
    assert.equal(itemResponse.statusCode, 201);
    assert.equal(Number(itemResponse.body.data.quantity), 2);

    const movementResponse = mockResponse();
    await routeHandler(inventoryTaskRouter, '/inventory/:id/movements', 'post')({
      tenant,
      params: { id: itemResponse.body.data.id },
      body: { movementType: 'out', quantity: 1, reason: 'Test integrazione', caseId: caseResponse.body.data.id }
    }, movementResponse, error => { throw error; });
    assert.equal(movementResponse.statusCode, 201);
    assert.equal(movementResponse.body.quantity, 1);

    const insufficientMovement = mockResponse();
    await routeHandler(inventoryTaskRouter, '/inventory/:id/movements', 'post')({
      tenant,
      params: { id: itemResponse.body.data.id },
      body: { movementType: 'out', quantity: 2, reason: 'Test rollback' }
    }, insufficientMovement, error => { throw error; });
    assert.equal(insufficientMovement.statusCode, 409);

    const movementList = mockResponse();
    await routeHandler(inventoryTaskRouter, '/inventory/:id/movements', 'get')({
      tenant, params: { id: itemResponse.body.data.id }
    }, movementList, error => { throw error; });
    assert.equal(movementList.body.data.length, 1);

    const taskResponse = mockResponse();
    await routeHandler(inventoryTaskRouter, '/tasks', 'post')({
      tenant,
      body: { title: 'Collaudo attività', caseId: caseResponse.body.data.id, priority: 'high' }
    }, taskResponse, error => { throw error; });
    assert.equal(taskResponse.statusCode, 201);
    assert.equal(taskResponse.body.data.title, 'Collaudo attività');

    const taskUpdate = mockResponse();
    await routeHandler(inventoryTaskRouter, '/tasks/:id', 'patch')({
      tenant,
      params: { id: taskResponse.body.data.id },
      body: { status: 'in_progress' }
    }, taskUpdate, error => { throw error; });
    assert.equal(taskUpdate.body.data.status, 'in_progress');

    const taskList = mockResponse();
    await routeHandler(inventoryTaskRouter, '/tasks', 'get')({ tenant }, taskList, error => { throw error; });
    assert.ok(taskList.body.data.some(row => row.id === taskResponse.body.data.id));

    const dashboardRouter = createTenantDashboardRouter(adapter);
    const dashboardResponse = mockResponse();
    await routeHandler(dashboardRouter, '/dashboard', 'get')({ tenant }, dashboardResponse, error => { throw error; });
    assert.ok(Number(dashboardResponse.body.data.cases.total) >= 2);
    assert.equal(Number(dashboardResponse.body.data.activeStaff), 1);
    assert.equal(Number(dashboardResponse.body.data.vehicles.total), 1);
    assert.equal(Number(dashboardResponse.body.data.lowStock), 2);
    assert.equal(Number(dashboardResponse.body.data.openTasks), 1);

    const emptyDashboardResponse = mockResponse();
    await routeHandler(dashboardRouter, '/dashboard', 'get')({
      tenant: { ...tenant, companyId: companyC }
    }, emptyDashboardResponse, error => { throw error; });
    assert.equal(Number(emptyDashboardResponse.body.data.cases.total), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.cases.active), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.vehicles.total), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.vehicles.available), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.lowStock), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.openTasks), 0);
    assert.equal(Number(emptyDashboardResponse.body.data.outstandingEuro), 0);

    const invoiceRouter = createTenantInvoicesPaymentsRouter(adapter);
    const invoiceResponse = mockResponse();
    await routeHandler(invoiceRouter, '/invoices', 'post')({
      tenant,
      body: { invoiceNumber: 'ROUTE-INV-01', caseId: caseResponse.body.data.id, amount: 150 }
    }, invoiceResponse, error => { throw error; });
    assert.equal(invoiceResponse.statusCode, 201);
    assert.equal(invoiceResponse.body.data.status, 'draft');

    const crossTenantInvoice = mockResponse();
    await routeHandler(invoiceRouter, '/invoices', 'post')({
      tenant,
      body: { invoiceNumber: 'ROUTE-INV-BAD', caseId: caseB, amount: 100 }
    }, crossTenantInvoice, error => { throw error; });
    assert.equal(crossTenantInvoice.statusCode, 400);

    const issueResponse = mockResponse();
    await routeHandler(invoiceRouter, '/invoices/:id/issue', 'patch')({
      tenant, params: { id: invoiceResponse.body.data.id }
    }, issueResponse, error => { throw error; });
    assert.equal(issueResponse.body.data.status, 'issued');

    const firstPayment = mockResponse();
    await routeHandler(invoiceRouter, '/invoices/:id/payments', 'post')({
      tenant,
      params: { id: invoiceResponse.body.data.id },
      body: { amount: 50, method: 'bank' }
    }, firstPayment, error => { throw error; });
    assert.equal(firstPayment.statusCode, 201);
    assert.equal(firstPayment.body.invoiceStatus, 'partial');

    const finalPayment = mockResponse();
    await routeHandler(invoiceRouter, '/invoices/:id/payments', 'post')({
      tenant,
      params: { id: invoiceResponse.body.data.id },
      body: { amount: 100, method: 'bank' }
    }, finalPayment, error => { throw error; });
    assert.equal(finalPayment.statusCode, 201);
    assert.equal(finalPayment.body.invoiceStatus, 'paid');

    const paymentList = mockResponse();
    await routeHandler(invoiceRouter, '/invoices/:id/payments', 'get')({
      tenant, params: { id: invoiceResponse.body.data.id }
    }, paymentList, error => { throw error; });
    assert.equal(paymentList.body.data.length, 2);

    const invoiceList = mockResponse();
    await routeHandler(invoiceRouter, '/invoices', 'get')({ tenant }, invoiceList, error => { throw error; });
    assert.ok(invoiceList.body.data.some(row => row.invoiceNumber === 'ROUTE-INV-01'));

  } finally {
    for (const table of ['payments','invoices','tasks','stock_movements','inventory_items','vehicles','staff','funeral_cases','customers']) {
      await pool.query('DELETE FROM ' + table).catch(() => {});
    }
    await pool.query('DELETE FROM companies WHERE id IN (?, ?, ?)', [companyA, companyB, companyC]).catch(() => {});
    await pool.end();
  }
});
