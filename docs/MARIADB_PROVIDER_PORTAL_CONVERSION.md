# MariaDB provider portal conversion checklist

Updated: 30 November 2026
Branch: `work/mariadb-conversion-audit`
PR: #105 (draft; no merge or deployment)

## Status
Migration 006 currently provides the MariaDB schema for provider memberships, invitation tokens, assignment responses and portal audit. The existing portal route/context/invitation modules remain PostgreSQL-specific. The Express mount explicitly fails closed for the MariaDB dialect. Do not remove that guard until the replacement router has complete coverage and is selected only by an explicit dialect dispatch.

## Route conversion design
- Resolve provider scope solely from the authenticated user and active membership; never from client-supplied provider IDs on provider-scoped endpoints.
- Restrict provider membership to active and verified provider records; handle multiple provider memberships with an explicit, server-validated selector rather than implicit selection.
- Use the MariaDB adapter transaction callback and InnoDB row locks for invitation issuance, invitation acceptance, response creation, member-role changes and revocation.
- Use `?` placeholders. Avoid SQL dialect shortcuts (FILTER, RETURNING, casts, array operations); explicitly parse JSON fields where required and obtain generated IDs from adapter insertId.
- Validate all inputs with strict schemas; normalize emails; store invitation tokens only as SHA-256 hashes; set short expiry and single-use semantics.
- Do not expose family contact information unnecessarily. Provider views must be restricted to the assigned inquiry and provider; responses/audit are scoped by assignment and provider.
- Preserve role distinctions (provider_admin vs provider_operator), MFA gates as required by platform access, CSRF/origin protection on mutating browser endpoints and rate limits.
- Record an audit row in the same transaction as consequential membership/assignment operations where possible.

## Endpoint acceptance matrix
- `GET /me`: role and permissions accurately reflect MariaDB membership.
- `GET /dashboard`: counts and latest assignments, excluding closed/deleted inquiries; stable pagination/ordering.
- `GET /inquiries`: only active assignments for the resolved provider; bounded limit/offset.
- `GET /inquiries/:assignmentId`: reject invalid IDs; enforce provider-scoped lookup; do not leak unassigned inquiries.
- `POST /inquiries/:assignmentId/respond`: accept/reject only, strict reason validation, one response per assignment, transaction/locking, audit.
- Invitation issuance: platform owner initial invitation and provider admin invitation; prohibit duplicate active memberships and duplicate pending invitations; HTTPS public URL only; 72-hour expiry; revoke token on delivery failure.
- Invitation acceptance: token hash lookup, expiry/status validation, verified email/account linkage, transaction, single-use token, membership creation and audit.
- Member listing/change/revoke: admin-only; scoped to provider; prevent revoking/downgrading the last active provider administrator; audit every change.
- Audit/activity view: admin-only, provider-scoped, bounded pagination and no sensitive token/contact disclosure.

## CI exit criteria before enabling MariaDB portal
1. Unit tests for context resolution, role authorization, multi-membership conflict and malformed ID/input handling.
2. HTTP integration tests for every endpoint in the matrix on a disposable MariaDB 11.4 database.
3. Negative tests for cross-provider assignment ID access, unverified providers, inactive membership, operator invitation attempts, duplicate response, expired/reused invitation and last-admin protection.
4. Concurrency tests for invitation acceptance and response submissions (exactly one successful outcome).
5. Email delivery mocked in CI; never send real email from the test suite.
6. Audit assertions and cleanup even when tests fail.
7. Only then add explicit MariaDB route dispatch and keep PostgreSQL dispatch unchanged.
8. CI green and a review of the diff; PR remains draft until the owner explicitly authorizes promotion.

## Safety boundary
This document is a design/acceptance checklist, not evidence that these routes are converted. No production/staging database, Hestia, Render, secrets or live email has been touched. No merge or deploy is performed by these tests.


## Stato aggiornato — 3 dicembre 2026 — PR #121

Questa sezione supersede lo stato storico del 30 novembre e la precedente indicazione che il portale MariaDB fosse ancora soltanto progettato.

Sul branch `experiment/mariadb-conversion-isolated-andrea51` sono implementati e selezionati dal router MariaDB:
- risoluzione del contesto impresa dall'utente autenticato, senza fidarsi di ID inviati dal client;
- lettura dashboard, richieste assegnate, dettagli e contatti solo dopo accettazione;
- risposta alle richieste con lock, transazione, rifiuto duplicati e audit;
- inviti platform-owner/provider-admin, accettazione a token monouso con email verificata, scadenza e revoca;
- elenco, cambio ruolo e revoca collaboratori, con protezione dell'ultimo amministratore attivo;
- analytics e registro attività con filtro provider;
- MFA per provider_admin, Origin HTTPS, rate limit e risposte no-store.

Le verifiche comprendono test unitari, HTTP integration su MariaDB 11.4 disposable, cookie di sessione reale, MFA, Origin, rate limiting, accettazione inviti concorrente e doppia risposta concorrente. Le notifiche sono stub in CI: nessuna email reale viene inviata.

Ultimo collaudo osservato sul commit `893e64f761ae068c78c9480a2b45db3c673079d1`: MariaDB isolated integration SUCCESS, Multi-tenant branch checks SUCCESS, Email notification tests SUCCESS. La PR #121 resta aperta e Draft.

**Limiti ancora attivi:** il runtime MariaDB continua a consentire solo host loopback e database `_test`/`_staging`; il portale MariaDB richiede flag espliciti e ambiente non-production. Questo stato non autorizza Hestia, produzione, merge, deploy o invio di email reali. Restano separati il collaudo browser su staging reale, il backup/restore e la decisione formale sul cutover.
