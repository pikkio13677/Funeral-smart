# MariaDB conversion audit (staging only)

## Scope and safeguards
- This is an analysis/proposal only; no production DB, deployment, Render settings, or secrets are changed.
- Existing PostgreSQL implementation remains untouched.
- MariaDB integration must be built and tested against an isolated disposable database before any cutover.

## Findings from the current staging branch
- Runtime and migrations use the Node `pg` package and PostgreSQL `Pool/Client`.
- Startup script runs `node migrate.js && node server.js`; prestart also runs the tenant cutover guard.
- Migration files rely on PostgreSQL-specific features: UUID and `gen_random_uuid()`, `JSONB`, `TIMESTAMPTZ`, `INET`, `BIGSERIAL`, `TEXT[]`, `ILIKE`, `ON CONFLICT`, PostgreSQL advisory locks and schema catalog queries.
- Tenant cutover readiness is implemented using PostgreSQL system catalog queries and PostgreSQL-specific constraints.
- Several API route modules appear to use PostgreSQL parameter placeholders ($n); these and query semantics need a systematic audit.

## Proposed conversion stages
1. Inventory all SQL statements, routes, migration scripts, integration tests, and cutover checks; map each PostgreSQL feature.
2. Introduce a database adapter/interface so routes are not tightly coupled to `pg` Pool behavior.
3. Translate schema and migrations to MariaDB: UUID representation, JSON, timestamps, nullable/boolean conventions, auto-increment audit IDs, indexes, constraints and FK rules.
4. Rewrite queries and parameter binding, including pagination, transaction behavior, locking, case-insensitive search and upsert semantics.
5. Rewrite authentication/session/MFA/audit queries and tenant isolation checks for MariaDB.
6. Create isolated MariaDB integration test fixtures and run all API tests against that engine; test cross-company isolation, FK enforcement and rollback.
7. Only after tests and review: prepare a separately approved deployment/cutover plan. No production change is included here.

## Risks requiring explicit testing
- PostgreSQL SQL dialect differences in route files beyond the migration files.
- Composite tenant keys/foreign keys and index limits.
- Transaction and lock semantics, especially startup migration coordination.
- JSON fields, dates, numeric precision, UUID handling and audit IP representation.
- Password/MFA/session code and tenant isolation behavior.
