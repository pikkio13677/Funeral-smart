# MariaDB port — preflight assessment

Status: inventory only. No runtime database driver, schema, migration, environment variable, Render service, or live database has been changed.

## Confirmed blockers

The current application is PostgreSQL-specific well beyond the connection driver:

- `package.json` depends on `pg`; `server.js` constructs a `pg.Pool` from `DATABASE_URL`.
- `migrate.js` uses `pg.Client`, PostgreSQL advisory locks, `TIMESTAMPTZ`, `public.schema_migrations`, PostgreSQL positional parameters, and PostgreSQL transaction semantics.
- `schema.sql` uses `pgcrypto`, `gen_random_uuid()`, UUID types, JSONB, PostgreSQL casts, and `ON CONFLICT`.
- `auth.js` has PostgreSQL-only SQL including `::int`, `::varchar`, `::timestamptz`, `RETURNING`, array columns and array operators, interval casts, table locks, and advisory transaction locks.
- `admin-routes.js` uses `ILIKE` elsewhere in the API, `FILTER` aggregates, `NULLS LAST`, casts, JSONB casts, `RETURNING`, and `FOR UPDATE OF`.
- Tenant and company route modules also use PostgreSQL placeholders, `RETURNING`, row locks, and PostgreSQL result shapes (`rows`, `rowCount`).
- The current `render.yaml` provisions a Render PostgreSQL database and injects its connection string as `DATABASE_URL`. This is not a MariaDB deployment definition.

## Required port work

1. Choose and document the MariaDB driver and connection configuration (recommended: `mariadb` Promise pool; explicit `MARIADB_HOST`, `MARIADB_PORT`, `MARIADB_DATABASE`, `MARIADB_USER`, `MARIADB_PASSWORD`, and TLS settings; never commit secrets).
2. Introduce a small database adapter that normalizes query results and transactions without hiding SQL incompatibilities.
3. Port every runtime query in `server.js`, `auth.js`, `admin-routes.js`, and all tenant/company modules. Convert PostgreSQL syntax deliberately; do not perform blind placeholder replacement.
4. Redesign UUID generation, JSON storage, MFA recovery-code storage, locking, uniqueness/error mapping, date/time handling, and migration serialization for MariaDB.
5. Convert every schema and migration file, including the draft tenant migrations, and ensure foreign keys/indexes/check constraints match the selected MariaDB version.
6. Replace PostgreSQL-only integration scripts and CI services with an isolated MariaDB container. Add tests for authentication, MFA, email verification, invitations, transactions, tenant isolation, migrations, backup and restore.
7. Keep PostgreSQL and MariaDB deployments isolated during transition. Do not point staging or production at either database until a separate database endpoint, TLS, backups, restore test, and rollback plan are verified.

## Deployment constraint

The checked-in Render Blueprint currently creates PostgreSQL. Render's managed database resource cannot be silently re-labelled as MariaDB. A MariaDB server/provider and network path must be chosen and tested independently. The existing hosting account details must remain private and must not be copied into repository files or chat.

## Acceptance criteria

- No runtime import or SQL dependency on PostgreSQL remains in the MariaDB target.
- All schema and migration tests pass against the actual target MariaDB major/minor version.
- All application unit and integration tests pass against MariaDB.
- Backup restore and tenant-isolation checks pass against disposable MariaDB databases.
- A separate staging database is used; production remains untouched until explicit approval.
