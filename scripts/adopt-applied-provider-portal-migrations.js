'use strict';

// One-off adoption of already-applied marketplace/provider-portal migrations.
// This script DOES NOT execute migration SQL. It only records 014/015 after
// verifying that every expected table, column, index and constraint exists.
// It is intentionally not wired into npm start or the Render startup flow.

const MIGRATION_IDS = [
  '014_platform_inquiry_assignments',
  '015_provider_portal_access'
];

const REQUIRED_TABLES = [
  'schema_migrations',
  'companies',
  'company_memberships',
  'platform_access',
  'platform_bootstrap_state',
  'platform_audit_log',
  'app_users',
  'inquiries',
  'providers',
  'inquiry_provider_assignments',
  'provider_user_access',
  'provider_user_invitations',
  'provider_inquiry_responses',
  'provider_portal_audit_log'
];

const REQUIRED_COLUMNS = [
  ['inquiry_provider_assignments', 'id'],
  ['inquiry_provider_assignments', 'inquiry_id'],
  ['inquiry_provider_assignments', 'provider_id'],
  ['inquiry_provider_assignments', 'status'],
  ['provider_user_access', 'provider_id'],
  ['provider_user_access', 'user_id'],
  ['provider_user_access', 'role'],
  ['provider_user_access', 'status'],
  ['provider_user_invitations', 'provider_id'],
  ['provider_user_invitations', 'email'],
  ['provider_user_invitations', 'token_hash'],
  ['provider_user_invitations', 'status'],
  ['provider_inquiry_responses', 'assignment_id'],
  ['provider_inquiry_responses', 'provider_id'],
  ['provider_inquiry_responses', 'status'],
  ['provider_portal_audit_log', 'provider_id'],
  ['provider_portal_audit_log', 'assignment_id'],
  ['provider_portal_audit_log', 'action']
];

const REQUIRED_INDEXES = [
  'idx_platform_audit_resource_created',
  'idx_platform_audit_actor_created',
  'uq_inquiry_provider_assignments_one_active',
  'idx_inquiry_provider_assignments_history',
  'idx_inquiry_provider_assignments_provider',
  'uq_inquiry_provider_assignments_id_provider',
  'idx_provider_user_access_user_status',
  'idx_provider_user_access_provider_status',
  'idx_provider_user_invitations_provider_status',
  'idx_provider_user_invitations_expiry',
  'idx_provider_inquiry_responses_provider',
  'idx_provider_portal_audit_provider_created'
];

const REQUIRED_CONSTRAINTS = [
  ['provider_inquiry_responses', 'fk_provider_response_assignment_provider', 'f'],
  ['provider_portal_audit_log', 'fk_provider_audit_assignment_provider', 'f'],
  ['provider_user_invitations', 'ck_provider_invitation_email_normalized', 'c'],
  ['provider_user_invitations', 'ck_provider_invitation_state_timestamps', 'c']
];

const SCHEMA_PREFLIGHT_SQL = `
WITH required_tables(name) AS (
  SELECT unnest($1::text[])
),
required_columns(table_name, column_name) AS (
  SELECT * FROM unnest($2::text[], $3::text[])
),
required_indexes(name) AS (
  SELECT unnest($4::text[])
),
required_constraints(table_name, name, type) AS (
  SELECT * FROM unnest($5::text[], $6::text[], $7::char[])
),
missing AS (
  SELECT 'table' AS kind, name AS object_name
  FROM required_tables
  WHERE to_regclass('public.' || quote_ident(name)) IS NULL
  UNION ALL
  SELECT 'column', table_name || '.' || column_name
  FROM required_columns rc
  WHERE NOT EXISTS (
    SELECT 1 FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = rc.table_name
      AND c.column_name = rc.column_name
  )
  UNION ALL
  SELECT 'index', ri.name
  FROM required_indexes ri
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_class idx
    JOIN pg_namespace ns ON ns.oid = idx.relnamespace
    JOIN pg_index pi ON pi.indexrelid = idx.oid
    WHERE ns.nspname = 'public'
      AND idx.relname = ri.name
      AND pi.indisvalid
      AND pi.indisready
  )
  UNION ALL
  SELECT 'constraint', rc.table_name || '.' || rc.name
  FROM required_constraints rc
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    WHERE ns.nspname = 'public'
      AND t.relname = rc.table_name
      AND c.conname = rc.name
      AND c.contype = rc.type
      AND c.convalidated
  )
)
SELECT kind, object_name FROM missing ORDER BY kind, object_name
`;

async function inspectAppliedSchema(client) {
  const columns = REQUIRED_COLUMNS;
  const constraints = REQUIRED_CONSTRAINTS;
  const result = await client.query(SCHEMA_PREFLIGHT_SQL, [
    REQUIRED_TABLES,
    columns.map(item => item[0]),
    columns.map(item => item[1]),
    REQUIRED_INDEXES,
    constraints.map(item => item[0]),
    constraints.map(item => item[1]),
    constraints.map(item => item[2])
  ]);
  return result.rows;
}

async function adoptAppliedMigrations(client) {
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(741902, 15)');

    const missing = await inspectAppliedSchema(client);
    if (missing.length) {
      const details = missing.map(item => item.kind + ': ' + item.object_name).join(', ');
      throw new Error('Adozione bloccata: schema incompleto o non valido (' + details + ').');
    }

    const registry = await client.query(
      'SELECT id FROM public.schema_migrations WHERE id = ANY($1::text[])',
      [MIGRATION_IDS]
    );
    const recorded = new Set(registry.rows.map(row => row.id));

    if (recorded.size === MIGRATION_IDS.length) {
      await client.query('COMMIT');
      return { status: 'already_recorded', migrations: MIGRATION_IDS };
    }
    if (recorded.size !== 0) {
      throw new Error('Adozione bloccata: il registro contiene solo una delle due migrazioni 014/015.');
    }

    for (const id of MIGRATION_IDS) {
      await client.query(
        'INSERT INTO public.schema_migrations (id) VALUES ($1)',
        [id]
      );
    }

    await client.query('COMMIT');
    return { status: 'recorded', migrations: MIGRATION_IDS };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Esecuzione vietata con NODE_ENV=production.');
  }
  if (process.env.CONFIRM_PROVIDER_PORTAL_MIGRATION_ADOPTION !== 'I_HAVE_VERIFIED_THE_TARGET_DATABASE') {
    throw new Error('Impostare CONFIRM_PROVIDER_PORTAL_MIGRATION_ADOPTION con il valore di conferma esplicito.');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL non configurata.');
  }

  const { Client } = require('pg');
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : undefined
  });

  await client.connect();
  try {
    const result = await adoptAppliedMigrations(client);
    process.stdout.write(JSON.stringify(result) + '\n');
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write('ADOZIONE MIGRAZIONI BLOCCATA: ' + error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = {
  MIGRATION_IDS,
  REQUIRED_TABLES,
  REQUIRED_COLUMNS,
  REQUIRED_INDEXES,
  REQUIRED_CONSTRAINTS,
  inspectAppliedSchema,
  adoptAppliedMigrations
};
