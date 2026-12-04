# MariaDB conversion inventory (route-level reconnaissance)

This is a static, read-only scan of staging branch route files. Counts are simple text-pattern matches, not a full SQL parser and not proof of test coverage.

## Main findings
- All 16 inspected files use the PostgreSQL-compatible `pool.query` / `client.query` contract and dollar-number placeholders (`$1`, etc.) in SQL.
- Many routes use PostgreSQL `RETURNING`, which MariaDB does not support in the same form for ordinary inserts/updates.
- Transaction-heavy route files rely on `pool.connect()`, `BEGIN`, `COMMIT`, `ROLLBACK`, and `release()`; the replacement driver must preserve transaction ownership and error cleanup.
- The provider portal and platform marketplace/admin files include complex query constructs, analytics and lock-dependent flows.
- The multi-tenant cutover readiness and migration runner are PostgreSQL catalog/dialect-specific and should be redesigned rather than mechanically translated.

## Heuristic scan of inspected files
| File | Dollar placeholders | RETURNING | PG-specific pattern hits | Transaction keyword hits |
|---|---:|---:|---:|---:|
| public-intake-routes.js | 14 | 2 | 0 | 0 |
| provider-portal-routes.js | 30 | 1 | 18 | 5 |
| provider-portal-context.js | 1 | 0 | 0 | 0 |
| auth.js | 50 | 3 | 2 | 5 |
| tenant-customers-cases-routes.js | 27 | 3 | 0 | 0 |
| tenant-staff-vehicles-routes.js | 22 | 4 | 0 | 0 |
| tenant-inventory-tasks-routes.js | 41 | 4 | 1 | 17 |
| tenant-invoices-payments-routes.js | 30 | 3 | 3 | 12 |
| tenant-dashboard-routes.js | 7 | 0 | 3 | 0 |
| tenant-company-admin-routes.js | 12 | 2 | 3 | 6 |
| tenant-audit-routes.js | 3 | 0 | 2 | 0 |
| tenant-invitation-routes.js | 30 | 3 | 5 | 14 |
| tenant-invitation-registration-routes.js | 17 | 2 | 1 | 7 |
| admin-routes.js | 84 | 12 | 11 | 19 |
| platform-company-routes.js | 23 | 1 | 7 | 6 |
| platform-marketplace-routes.js | 56 | 7 | 14 | 41 |

## Priority order for conversion
1. Define a driver/adapter and query result contract (rows, rowCount, generated IDs, transaction API).
2. Convert and integration-test the smallest platform-scoped flows: public inquiry and provider application intake, then auth/session/MFA.
3. Convert provider portal and assignment/responses, with lock and transaction concurrency tests.
4. Convert admin marketplace and provider management.
5. Convert tenant APIs by business domain, adding MariaDB isolation tests for every cross-company relationship.
6. Replace PostgreSQL-only tenant preflight and migration coordination with MariaDB-specific checks.
7. Test a clean bootstrap and upgrade path in a disposable MariaDB instance.

## Avoid mechanical conversions
- Placeholder rewriting is not enough: casts, `RETURNING`, `FILTER`, `ILIKE`, `LATERAL`, date functions, generated series, JSON operators, catalog queries and locking semantics need explicit treatment.
- No production database, Render settings, deployment, secrets, or live emails were touched.
