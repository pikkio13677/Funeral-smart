# MariaDB provider portal conversion — SQL compatibility audit

Date: 2026-11-30
Branch: work/mariadb-conversion-audit
Status: audit only; provider-portal remains deliberately disabled on MariaDB.

## Findings from source inspection

### `provider-portal-routes.js`
- PostgreSQL positional placeholders (`$1`, `$2`, `$3`) throughout.
- Uses PostgreSQL `COUNT(*) FILTER (...)`, casts `::int`, quoted aliases and PG `rows/rowCount` result shape.
- Transactional response handler uses `pool.connect()`, `BEGIN/COMMIT/ROLLBACK`, `FOR UPDATE OF assignment, inquiry`, `INSERT ... RETURNING`.
- Analytics relies on `date_trunc`, `interval '1 month'`, `generate_series`, `to_char`, `EXTRACT(EPOCH FROM ...)`, `::numeric`, and `FILTER` aggregates.
- Audit endpoint assumes PostgreSQL aliases/result conventions.
These cannot be enabled by merely switching placeholder syntax; result normalization, dialect SQL, locking and transactional behavior require implementation and tests.

### `provider-portal-invitation-routes.js`
- Requires pool.connect and PG client semantics.
- Queries use `$n` placeholders, `RETURNING`, and `FOR UPDATE`; relies on SQLSTATE `23505` duplicate handling.
- Expiration uses `NOW()`; invitation revoke/accept flows update rows and audit events transactionally.
- Email send occurs after transaction; send failure attempts revoke. This needs idempotency/reconciliation considerations in the MariaDB implementation.
- Acceptance locks invite/user/provider and membership, then writes membership/audit; conversion must preserve concurrency and account/email verification checks.

### Integration test gap
The current MariaDB portal integration test is a schema smoke test: it inserts basic records and verifies simple invitation/response reads. It does not exercise the HTTP routers, context, invite acceptance/revocation, provider scoping, role permissions, analytics, locking races, or error/rollback behavior.

## Safe conversion sequence
1. Add dialect/result-shape abstraction for portal router queries; keep default PG behavior intact.
2. Convert basic read routes first and verify against isolated loopback `_test` DB.
3. Add analytics SQL with MariaDB-specific month boundaries and integer/decimal handling, independently test.
4. Convert response writes using MariaDB transaction connection semantics and appropriate locking; test double-submit/race.
5. Convert invitation issuance/revoke/accept in stages, including uniqueness, token hash, expiry and failed email reconciliation.
6. HTTP-level integration tests against isolated MariaDB for all routes, tenant/provider isolation and permission negatives.
7. Only remove the fail-closed mount gate after CI proves full route and invitation integration, and after separate runtime cutover readiness is reviewed.

No production, Hestia, persistent DB, merge or deployment actions were taken.

## Stato aggiornato — 3 dicembre 2026 — PR #121

Le conclusioni e la sequenza sopra sono storiche e si riferiscono alla fase di sola ricognizione. Il branch sperimentale corrente include ora le route MariaDB dedicate e il router composto. Il portale non è più soltanto audit/design.

Copertura effettiva nella CI:
- route HTTP MariaDB per letture, risposte, inviti, membership, activity e analytics;
- provider context derivato dall'utente autenticato e fail-closed in caso di membership ambigua;
- MFA provider_admin, Origin HTTPS e rate limiting;
- test di scoping provider, email verificata, token monouso/scadenza, revoca e protezione ultimo admin;
- test di concorrenza per doppia risposta e doppia accettazione invito;
- test con MariaDB 11.4 usa-e-getta e notifiche email stub.

Ultimo commit codice/test verificato: `893e64f761ae068c78c9480a2b45db3c673079d1`; i workflow MariaDB isolated integration, multi-tenant branch checks ed email notification tests sono SUCCESS. PR #121 resta Draft.

Il gate di montaggio MariaDB richiede `ENABLE_PROVIDER_PORTAL=true`, `ENABLE_MARIADB_PROVIDER_PORTAL_STAGING=true` e `NODE_ENV !== 'production'`. Il runtime è comunque ristretto a loopback e database `_test`/`_staging`. Nessun merge, deploy, Hestia, database persistente o email reale è incluso.
