'use strict';

const assert = require('node:assert/strict');
const { Client } = require('pg');
const { assertLocalDatabase } = require('./backfill-single-company');
const {
  MIGRATION_IDS,
  adoptAppliedMigrations
} = require('./adopt-applied-provider-portal-migrations');

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertLocalDatabase(databaseUrl);

  const client = new Client({
    connectionString: databaseUrl,
    ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : undefined
  });

  await client.connect();
  try {
    const initial = await client.query(
      'SELECT id FROM public.schema_migrations WHERE id = ANY($1::text[])',
      [MIGRATION_IDS]
    );
    assert.equal(initial.rowCount, 0, 'Disposable DB must start without adoption registry entries.');

    // Negative case 1: a required constraint is absent. Adoption must refuse
    // and must not write either migration ID.
    await client.query(
      'ALTER TABLE public.provider_user_invitations DROP CONSTRAINT ck_provider_invitation_state_timestamps'
    );
    await assert.rejects(
      adoptAppliedMigrations(client),
      /schema incompleto o non valido/
    );
    const afterMissingObject = await client.query(
      'SELECT id FROM public.schema_migrations WHERE id = ANY($1::text[])',
      [MIGRATION_IDS]
    );
    assert.equal(afterMissingObject.rowCount, 0);

    // Restore the disposable schema exactly as defined by migration 015.
    await client.query(`
      ALTER TABLE public.provider_user_invitations
      ADD CONSTRAINT ck_provider_invitation_state_timestamps
      CHECK (
        (status = 'accepted'
          AND accepted_at IS NOT NULL
          AND revoked_at IS NULL)
        OR
        (status = 'revoked'
          AND revoked_at IS NOT NULL
          AND accepted_at IS NULL
          AND accepted_by_user_id IS NULL)
        OR
        (status IN ('pending', 'expired')
          AND accepted_at IS NULL
          AND accepted_by_user_id IS NULL
          AND revoked_at IS NULL)
      )
    `);

    // Negative case 2: a partial registry must be rejected without silently
    // completing the missing half.
    await client.query(
      'INSERT INTO public.schema_migrations (id) VALUES ($1)',
      [MIGRATION_IDS[0]]
    );
    await assert.rejects(
      adoptAppliedMigrations(client),
      /solo una delle due migrazioni/
    );
    const afterPartialRegistry = await client.query(
      'SELECT id FROM public.schema_migrations WHERE id = ANY($1::text[])',
      [MIGRATION_IDS]
    );
    assert.deepEqual(afterPartialRegistry.rows.map(row => row.id), [MIGRATION_IDS[0]]);

    await client.query(
      'DELETE FROM public.schema_migrations WHERE id = $1',
      [MIGRATION_IDS[0]]
    );

    const adopted = await adoptAppliedMigrations(client);
    assert.deepEqual(adopted, { status: 'recorded', migrations: MIGRATION_IDS });

    const recorded = await client.query(
      'SELECT id FROM public.schema_migrations WHERE id = ANY($1::text[]) ORDER BY id',
      [MIGRATION_IDS]
    );
    assert.deepEqual(recorded.rows.map(row => row.id), [...MIGRATION_IDS].sort());

    const rerun = await adoptAppliedMigrations(client);
    assert.deepEqual(rerun, { status: 'already_recorded', migrations: MIGRATION_IDS });

    process.stdout.write('Provider portal migration adoption integration: all checks passed on disposable localhost PostgreSQL.\\n');
  } finally {
    await client.end();
  }
}

main().catch(error => {
  process.stderr.write('Provider portal migration adoption integration failed: ' + error.message + '\\n');
  process.exitCode = 1;
});
