'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MIGRATION_IDS,
  REQUIRED_TABLES,
  REQUIRED_COLUMNS,
  REQUIRED_NOT_NULL_COLUMNS,
  REQUIRED_INDEXES,
  REQUIRED_CONSTRAINTS,
  adoptAppliedMigrations
} = require('../scripts/adopt-applied-provider-portal-migrations');

function fakeClient({ missing = [], recorded = [] } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('WITH required_tables')) return { rows: missing };
      if (sql.includes('SELECT id FROM public.schema_migrations')) {
        return { rows: recorded.map(id => ({ id })) };
      }
      if (sql.includes('INSERT INTO public.schema_migrations')) return { rows: [] };
      throw new Error('Unexpected SQL in test: ' + sql);
    }
  };
}

test('records 014 and 015 only after the complete schema preflight passes', async () => {
  const client = fakeClient();
  const result = await adoptAppliedMigrations(client);
  const inserts = client.calls.filter(call => call.sql.includes('INSERT INTO public.schema_migrations'));

  assert.deepEqual(result, { status: 'recorded', migrations: MIGRATION_IDS });
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts.map(call => call.params[0]), MIGRATION_IDS);
  assert.equal(client.calls.at(-1).sql, 'COMMIT');
});

test('refuses incomplete schema and performs no registry writes', async () => {
  const client = fakeClient({ missing: [{ kind: 'constraint', object_name: 'provider_user_invitations.ck_provider_invitation_state_timestamps' }] });

  await assert.rejects(
    adoptAppliedMigrations(client),
    /schema incompleto o non valido/
  );
  assert.equal(client.calls.some(call => call.sql.includes('INSERT INTO public.schema_migrations')), false);
  assert.equal(client.calls.at(-1).sql, 'ROLLBACK');
});

test('refuses a partially recorded 014/015 pair', async () => {
  const client = fakeClient({ recorded: [MIGRATION_IDS[0]] });

  await assert.rejects(
    adoptAppliedMigrations(client),
    /solo una delle due migrazioni/
  );
  assert.equal(client.calls.some(call => call.sql.includes('INSERT INTO public.schema_migrations')), false);
  assert.equal(client.calls.at(-1).sql, 'ROLLBACK');
});

test('is idempotent when both migration IDs are already recorded', async () => {
  const client = fakeClient({ recorded: MIGRATION_IDS });

  const result = await adoptAppliedMigrations(client);

  assert.deepEqual(result, { status: 'already_recorded', migrations: MIGRATION_IDS });
  assert.equal(client.calls.some(call => call.sql.includes('INSERT INTO public.schema_migrations')), false);
  assert.equal(client.calls.at(-1).sql, 'COMMIT');
});

test('preflight manifest excludes unrelated SaaS tenant tables from marketplace adoption', () => {
  assert.equal(REQUIRED_TABLES.includes('companies'), false);
  assert.equal(REQUIRED_TABLES.includes('company_memberships'), false);
});

test('preflight manifest covers every migrated table column and every index/constraint', () => {
  assert.equal(REQUIRED_COLUMNS.length, 43);
  assert.equal(REQUIRED_NOT_NULL_COLUMNS.length, 30);
  assert.equal(REQUIRED_INDEXES.length, 12);
  assert.equal(REQUIRED_CONSTRAINTS.length, 38);
  assert.ok(REQUIRED_INDEXES.every(([table, name]) => table && name));
  assert.ok(REQUIRED_CONSTRAINTS.every(([table, name, type]) => table && name && ['p', 'u', 'f', 'c'].includes(type)));
});
