'use strict';

const {
  TENANT_TABLES,
  REQUIRED_TABLES,
  REQUIRED_COLUMNS,
  REQUIRED_FOREIGN_KEYS,
  REQUIRED_UNIQUE_INDEXES
} = require('./tenant-cutover-readiness');

const REQUIRED_SCHEMA_TABLES = Object.freeze([
  'app_sessions', 'app_users', 'audit_log',
  ...REQUIRED_TABLES,
  ...TENANT_TABLES
]);

const MARIADB_FOREIGN_KEY_NAMES = Object.freeze({
  customers_company_id_fkey: 'fk_customers_company_id',
  funeral_cases_company_id_fkey: 'fk_funeral_cases_company_id',
  staff_company_id_fkey: 'fk_staff_company_id',
  vehicles_company_id_fkey: 'fk_vehicles_company_id',
  inventory_items_company_id_fkey: 'fk_inventory_items_company_id',
  stock_movements_company_id_fkey: 'fk_stock_movements_company_id',
  tasks_company_id_fkey: 'fk_tasks_company_id',
  invoices_company_id_fkey: 'fk_invoices_company_id',
  payments_company_id_fkey: 'fk_payments_company_id',
  fk_funeral_cases_company_customer: 'fk_funeral_cases_customer_same_company',
  fk_stock_movements_company_item: 'fk_stock_movements_item_same_company',
  fk_stock_movements_company_case: 'fk_stock_movements_case_same_company',
  fk_tasks_company_case: 'fk_tasks_case_same_company',
  fk_tasks_company_staff: 'fk_tasks_staff_same_company',
  fk_invoices_company_case: 'fk_invoices_case_same_company',
  fk_invoices_company_customer: 'fk_invoices_customer_same_company',
  fk_payments_company_invoice: 'fk_payments_invoice_same_company',
  fk_company_invitations_inviter_membership: 'fk_company_invitations_inviter'
});

const MARIADB_UNIQUE_INDEX_NAMES = Object.freeze({
  uq_inventory_items_company_sku: 'uq_inventory_company_sku',
  uq_invoices_company_invoice_number: 'uq_invoices_company_number'
});

const RELATION_CHECKS = Object.freeze([
  ['funeral_cases.customer_id', 'SELECT COUNT(*) AS count FROM funeral_cases c JOIN customers p ON p.id=c.customer_id WHERE c.company_id <> p.company_id'],
  ['stock_movements.item_id', 'SELECT COUNT(*) AS count FROM stock_movements c JOIN inventory_items p ON p.id=c.item_id WHERE c.company_id <> p.company_id'],
  ['stock_movements.case_id', 'SELECT COUNT(*) AS count FROM stock_movements c JOIN funeral_cases p ON p.id=c.case_id WHERE c.case_id IS NOT NULL AND c.company_id <> p.company_id'],
  ['tasks.case_id', 'SELECT COUNT(*) AS count FROM tasks c JOIN funeral_cases p ON p.id=c.case_id WHERE c.case_id IS NOT NULL AND c.company_id <> p.company_id'],
  ['tasks.assigned_to', 'SELECT COUNT(*) AS count FROM tasks c JOIN staff p ON p.id=c.assigned_to WHERE c.assigned_to IS NOT NULL AND c.company_id <> p.company_id'],
  ['invoices.case_id', 'SELECT COUNT(*) AS count FROM invoices c JOIN funeral_cases p ON p.id=c.case_id WHERE c.case_id IS NOT NULL AND c.company_id <> p.company_id'],
  ['invoices.customer_id', 'SELECT COUNT(*) AS count FROM invoices c JOIN customers p ON p.id=c.customer_id WHERE c.customer_id IS NOT NULL AND c.company_id <> p.company_id'],
  ['payments.invoice_id', 'SELECT COUNT(*) AS count FROM payments c JOIN invoices p ON p.id=c.invoice_id WHERE c.company_id <> p.company_id']
]);

function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

function groupByConstraint(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.tableName + '.' + row.constraintName;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(items => items.sort((a, b) => Number(a.ordinalPosition) - Number(b.ordinalPosition)));
}

async function assertMariaDbTenantSchemaReady(pool) {
  if (!pool || pool.dialect !== 'mariadb' || typeof pool.query !== 'function') {
    throw new TypeError('A MariaDB adapter is required for the MariaDB tenant preflight.');
  }

  const tableResult = await pool.query(
    'SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = \'BASE TABLE\' AND TABLE_NAME IN (' + placeholders(REQUIRED_SCHEMA_TABLES.length) + ')',
    REQUIRED_SCHEMA_TABLES
  );
  const foundTables = new Set(tableResult.rows.map(row => row.tableName));
  const missingTables = REQUIRED_SCHEMA_TABLES.filter(name => !foundTables.has(name));
  if (missingTables.length) throw new Error('Tenant cutover blocked: MariaDB tables missing: ' + missingTables.join(', '));
  const nonInnoDbTables = tableResult.rows.filter(row => String(row.engine || '').toLowerCase() !== 'innodb').map(row => row.tableName);
  if (nonInnoDbTables.length) throw new Error('Tenant cutover blocked: MariaDB tenant tables must use InnoDB: ' + nonInnoDbTables.join(', '));

  const integritySettings = await pool.query('SELECT @@foreign_key_checks AS foreignKeyChecks, @@check_constraint_checks AS checkConstraintChecks');
  if (Number(integritySettings.rows[0]?.foreignKeyChecks) !== 1 || Number(integritySettings.rows[0]?.checkConstraintChecks) !== 1) {
    throw new Error('Tenant cutover blocked: MariaDB foreign_key_checks and check_constraint_checks must both be enabled.');
  }

  const columnPairs = REQUIRED_COLUMNS.map(([table, column]) => '(TABLE_NAME = ? AND COLUMN_NAME = ?)');
  const columnValues = REQUIRED_COLUMNS.flat();
  const columnResult = await pool.query(
    'SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND (' + columnPairs.join(' OR ') + ')',
    columnValues
  );
  const foundColumns = new Set(columnResult.rows.map(row => row.tableName + '.' + row.columnName));
  const missingColumns = REQUIRED_COLUMNS.map(([table, column]) => table + '.' + column).filter(name => !foundColumns.has(name));
  if (missingColumns.length) throw new Error('Tenant cutover blocked: MariaDB columns missing: ' + missingColumns.join(', '));

  const nullableResult = await pool.query(
    'SELECT TABLE_NAME AS tableName FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = ? AND IS_NULLABLE = ? AND TABLE_NAME IN (' + placeholders(TENANT_TABLES.length) + ')',
    ['company_id', 'YES', ...TENANT_TABLES]
  );
  if (nullableResult.rows.length) {
    throw new Error('Tenant cutover blocked: MariaDB company_id must be NOT NULL on: ' + nullableResult.rows.map(row => row.tableName).join(', '));
  }

  const foreignKeyResult = await pool.query(
    'SELECT k.TABLE_NAME AS tableName, k.CONSTRAINT_NAME AS constraintName, k.COLUMN_NAME AS columnName, k.REFERENCED_TABLE_NAME AS referencedTable, k.REFERENCED_COLUMN_NAME AS referencedColumn, k.ORDINAL_POSITION AS ordinalPosition, r.UPDATE_RULE AS updateRule, r.DELETE_RULE AS deleteRule FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.TABLE_NAME = k.TABLE_NAME AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME WHERE k.TABLE_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION'
  );
  const actualForeignKeys = groupByConstraint(foreignKeyResult.rows);
  const missingForeignKeys = REQUIRED_FOREIGN_KEYS.filter(required => !actualForeignKeys.some(actual =>
    actual[0].tableName === required.table &&
    actual[0].constraintName === (MARIADB_FOREIGN_KEY_NAMES[required.name] || required.name) &&
    actual.map(row => row.columnName).join(',') === required.localColumns.join(',') &&
    actual[0].referencedTable === required.referencedTable &&
    actual.map(row => row.referencedColumn).join(',') === required.referencedColumns.join(',') &&
    actual.every(row => row.updateRule === 'RESTRICT' && row.deleteRule === 'RESTRICT')
  ));
  if (missingForeignKeys.length) {
    throw new Error('Tenant cutover blocked: MariaDB composite foreign keys missing or incomplete: ' + missingForeignKeys.map(item => item.name).join(', '));
  }

  const orphanForeignKeys = [];
  for (const required of REQUIRED_FOREIGN_KEYS) {
    const join = required.localColumns.map((column, index) =>
      'parent.' + required.referencedColumns[index] + ' = child.' + column
    ).join(' AND ');
    const localValuesPresent = required.localColumns.map(column => 'child.' + column + ' IS NOT NULL').join(' AND ');
    const result = await pool.query(
      'SELECT COUNT(*) AS count FROM ' + required.table + ' child LEFT JOIN ' +
      required.referencedTable + ' parent ON ' + join + ' WHERE ' + localValuesPresent +
      ' AND parent.' + required.referencedColumns[0] + ' IS NULL'
    );
    if (Number(result.rows[0]?.count || 0) !== 0) orphanForeignKeys.push(required.name);
  }
  if (orphanForeignKeys.length) {
    throw new Error('Tenant cutover blocked: MariaDB orphaned references found for: ' + orphanForeignKeys.join(', '));
  }

  const indexResult = await pool.query(
    'SELECT TABLE_NAME AS tableName, INDEX_NAME AS indexName, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS sequenceNumber, COLUMN_NAME AS columnName, SUB_PART AS subPart FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX'
  );
  const indexes = new Map();
  for (const row of indexResult.rows) {
    const key = row.tableName + '.' + row.indexName;
    if (!indexes.has(key)) indexes.set(key, { tableName: row.tableName, indexName: row.indexName, unique: Number(row.nonUnique) === 0, columns: [], subParts: [] });
    indexes.get(key).columns.push(row.columnName);
    indexes.get(key).subParts.push(row.subPart == null ? null : Number(row.subPart));
  }
  const actualIndexes = [...indexes.values()];
  const missingUniqueIndexes = REQUIRED_UNIQUE_INDEXES.filter(required => !actualIndexes.some(index =>
    index.tableName === required.table &&
    index.indexName === (MARIADB_UNIQUE_INDEX_NAMES[required.name] || required.name) &&
    index.unique &&
    index.columns.join(',') === required.keyColumns.replace(/[()\s]/g, '') &&
    index.subParts.every(part => part === null)
  ));
  if (missingUniqueIndexes.length) {
    throw new Error('Tenant cutover blocked: MariaDB company-scoped unique indexes missing: ' + missingUniqueIndexes.map(item => item.name).join(', '));
  }

  const legacyUniqueColumns = [
    ['funeral_cases', 'case_code'], ['vehicles', 'plate'],
    ['inventory_items', 'sku'], ['invoices', 'invoice_number']
  ];
  const remainingGlobalUnique = legacyUniqueColumns.filter(([table, column]) => actualIndexes.some(index =>
    index.tableName === table && index.unique && index.columns.length === 1 && index.columns[0] === column
  ));
  if (remainingGlobalUnique.length) {
    throw new Error('Tenant cutover blocked: MariaDB global unique indexes remain: ' + remainingGlobalUnique.map(([table, column]) => table + '.' + column).join(', '));
  }

  for (const table of TENANT_TABLES) {
    const result = await pool.query('SELECT COUNT(*) AS count FROM ' + table + ' WHERE company_id IS NULL');
    if (Number(result.rows[0]?.count || 0) !== 0) {
      throw new Error('Tenant cutover blocked: MariaDB ' + table + ' contains rows without company_id.');
    }
  }

  for (const [label, sql] of RELATION_CHECKS) {
    const result = await pool.query(sql);
    if (Number(result.rows[0]?.count || 0) !== 0) {
      throw new Error('Tenant cutover blocked: MariaDB cross-company relation found in ' + label + '.');
    }
  }

  const roleConstraint = await pool.query(
    'SELECT CHECK_CLAUSE AS checkClause FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = ?',
    ['chk_app_users_role']
  );
  if (!roleConstraint.rows.some(row => String(row.checkClause).includes('platform_owner'))) {
    throw new Error('Tenant cutover blocked: MariaDB platform_owner role check is missing.');
  }

  const bootstrap = await pool.query('SELECT singleton FROM platform_bootstrap_state WHERE singleton = 1');
  if (bootstrap.rows.length !== 1) throw new Error('Tenant cutover blocked: MariaDB platform bootstrap singleton is missing.');

  const unassignedUsers = await pool.query(
    "SELECT COUNT(*) AS count FROM app_users u WHERE u.active = TRUE AND u.role <> 'platform_owner' AND NOT EXISTS (SELECT 1 FROM company_memberships m WHERE m.user_id=u.id AND m.status='active') AND NOT EXISTS (SELECT 1 FROM platform_access pa WHERE pa.user_id=u.id AND pa.status='active')"
  );
  if (Number(unassignedUsers.rows[0]?.count || 0) !== 0) {
    throw new Error('Tenant cutover blocked: MariaDB active non-platform users without an active company membership remain.');
  }

  return {
    ready: true,
    dialect: 'mariadb',
    checkedTables: REQUIRED_SCHEMA_TABLES.length,
    checkedColumns: REQUIRED_COLUMNS.length,
    checkedForeignKeys: REQUIRED_FOREIGN_KEYS.length,
    checkedReferences: REQUIRED_FOREIGN_KEYS.length,
    checkedUniqueIndexes: REQUIRED_UNIQUE_INDEXES.length,
    checkedTenantRows: TENANT_TABLES.length,
    checkedRelations: RELATION_CHECKS.length
  };
}

module.exports = assertMariaDbTenantSchemaReady;
module.exports.RELATION_CHECKS = RELATION_CHECKS;
module.exports.REQUIRED_SCHEMA_TABLES = REQUIRED_SCHEMA_TABLES;

module.exports.MARIADB_FOREIGN_KEY_NAMES = MARIADB_FOREIGN_KEY_NAMES;
module.exports.MARIADB_UNIQUE_INDEX_NAMES = MARIADB_UNIQUE_INDEX_NAMES;
