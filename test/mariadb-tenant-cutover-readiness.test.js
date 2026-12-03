'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const assertReady = require('../tenant-cutover-readiness-mariadb');
const {
  REQUIRED_SCHEMA_TABLES
} = require('../tenant-cutover-readiness-mariadb');
const {
  REQUIRED_COLUMNS,
  REQUIRED_FOREIGN_KEYS,
  REQUIRED_UNIQUE_INDEXES
} = require('../tenant-cutover-readiness');

function makePool({ prefixIndex = null, wrongForeignKeyName = null, permissiveForeignKey = null } = {}) {
  const calls = [];
  return {
    dialect: 'mariadb',
    calls,
    async query(sql) {
      calls.push(sql);
      if (sql.includes('information_schema.TABLES')) {
        return { rows: REQUIRED_SCHEMA_TABLES.map(tableName => ({ tableName, engine: 'InnoDB' })) };
      }
      if (sql.includes('@@foreign_key_checks')) {
        return { rows: [{ foreignKeyChecks: 1, checkConstraintChecks: 1 }] };
      }
      if (sql.includes('information_schema.COLUMNS') && sql.includes('IS_NULLABLE')) {
        return { rows: [] };
      }
      if (sql.includes('information_schema.COLUMNS')) {
        return { rows: REQUIRED_COLUMNS.map(([tableName, columnName]) => ({ tableName, columnName })) };
      }
      if (sql.includes('information_schema.KEY_COLUMN_USAGE')) {
        const rows = [];
        for (const fk of REQUIRED_FOREIGN_KEYS) {
          fk.localColumns.forEach((columnName, index) => {
            rows.push({
              tableName: fk.table,
              constraintName: fk.name === wrongForeignKeyName ? 'unexpected_fk_name' : fk.name,
              columnName,
              referencedTable: fk.referencedTable,
              referencedColumn: fk.referencedColumns[index],
              ordinalPosition: index + 1,
              updateRule: fk.name === permissiveForeignKey ? 'CASCADE' : 'RESTRICT',
              deleteRule: 'RESTRICT'
            });
          });
        }
        return { rows };
      }
      if (sql.includes('information_schema.STATISTICS')) {
        const rows = [];
        for (const index of REQUIRED_UNIQUE_INDEXES) {
          const columns = index.keyColumns.replace(/[()\\s]/g, '').split(',');
          columns.forEach((columnName, position) => rows.push({
            tableName: index.table,
            indexName: index.name,
            nonUnique: 0,
            sequenceNumber: position + 1,
            columnName,
            subPart: index.name === prefixIndex ? 8 : null
          }));
        }
        return { rows };
      }
      if (sql.includes('information_schema.CHECK_CONSTRAINTS')) {
        return { rows: [{ checkClause: "role IN ('admin','platform_owner')" }] };
      }
      if (sql.includes('FROM platform_bootstrap_state')) {
        return { rows: [{ singleton: 1 }] };
      }
      if (sql.includes('FROM app_users u')) {
        return { rows: [{ count: 0 }] };
      }
      if (/^\\s*SELECT COUNT\\(\\*\\) AS count FROM /i.test(sql)) {
        return { rows: [{ count: 0 }] };
      }
      throw new Error('Unexpected preflight query: ' + sql);
    }
  };
}

test('MariaDB tenant preflight accepts exact required foreign keys and full-column unique indexes', async () => {
  const result = await assertReady(makePool());
  assert.equal(result.ready, true);
  assert.equal(result.dialect, 'mariadb');
});

test('MariaDB tenant preflight rejects a same-shaped foreign key with an unexpected name', async () => {
  await assert.rejects(
    () => assertReady(makePool({ wrongForeignKeyName: REQUIRED_FOREIGN_KEYS[0].name })),
    /foreign keys missing or incomplete/
  );
});

test('MariaDB tenant preflight rejects a foreign key with permissive update behavior', async () => {
  await assert.rejects(
    () => assertReady(makePool({ permissiveForeignKey: REQUIRED_FOREIGN_KEYS[0].name })),
    /foreign keys missing or incomplete/
  );
});

test('MariaDB tenant preflight rejects prefix-only tenant unique indexes', async () => {
  await assert.rejects(
    () => assertReady(makePool({ prefixIndex: 'uq_vehicles_company_plate' })),
    /company-scoped unique indexes missing/
  );
});
