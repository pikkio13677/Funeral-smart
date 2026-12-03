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


## Stato della PR sperimentale — 3 dicembre 2026

Le osservazioni sopra descrivono la baseline PostgreSQL/staging e non fotografano più il wiring sperimentale presente nel branch #121. Il branch contiene un adapter MariaDB, migration runner e selezione del driver in `server.js`; tuttavia il runtime è ancora confinato a loopback e database `_test`/`_staging`. Il preflight tenant PostgreSQL resta invariato; il dispatcher seleziona ora un preflight MariaDB read-only separato, con controlli catalogo, vincoli, indici, righe orfane e relazioni cross-company. Il multi-tenant MariaDB è comunque confinato a test/staging loopback e richiede le approvazioni esplicite; nessun ambiente persistente è autorizzato.

Il provisioning iniziale del portale imprese è stato inoltre corretto su entrambi i dialetti: richiede un grant `platform_access` attivo con ruolo `owner` e MFA, non il ruolo legacy `app_users.role`. La suite di regressione include casi negativi e positivi per PostgreSQL e MariaDB.

Questa PR resta sperimentale e non autorizza cutover, deploy o connessioni Hestia. Prima di ogni decisione servono CI verde sul commit finale, preflight MariaDB completo, avvio HTTP end-to-end su DB usa-e-getta, test browser/staging, backup/restore verificato, revisione privacy/legal e scelta formale del runtime da supportare.


## MariaDB tenant cutover preflight — implementazione sperimentale

Il ramo include ora un preflight MariaDB read-only separato, selezionato dal dispatcher comune. Verifica tabelle/colonne, InnoDB, controlli FK/CHECK attivi, `company_id NOT NULL`, FK composte, indici univoci tenant-scoped, assenza di unicità globale legacy, dati orfani e relazioni cross-company, vincolo `platform_owner`, bootstrap singleton e membership degli utenti attivi. La migrazione 007 aggiunge FK `company_id` verso `companies` per tutte le nove tabelle tenant e sostituisce l'indice globale targa con `(company_id, plate)`. Un test d'integrazione esegue il preflight sul database MariaDB 11.4 disposable in CI.

Non rimuovere i guardrail runtime: loopback e database `_test`/`_staging` restano obbligatori. L'implementazione non autorizza cutover Hestia o produzione e deve ancora superare la CI aggiornata e la review tecnica.


## Stato revisione #121 — 3 dicembre 2026

Commit verificato con CI completa: `b767d69f30c00ee5cc216248dca7235959ed2fc2`.

Sul commit corrente risultano SUCCESS tutti i workflow:
- MariaDB isolated integration: [run 47193536299](https://github.com/pikkio13677/Funeral-smart/actions/runs/47193536299)
- Multi-tenant branch checks: [run 47193536418](https://github.com/pikkio13677/Funeral-smart/actions/runs/47193536418)
- Email notification tests: [run 47193536378](https://github.com/pikkio13677/Funeral-smart/actions/runs/47193536378)

La suite Node ha rilevato 347 test: 332 passati, 0 falliti e 15 saltati. La workflow MariaDB 11.4 usa-e-getta ha superato migrazioni ripetibili, recupero da DDL parziale, test portale/MFA/Origin, preflight read-only, avvio dell'API e health check, runtime/identity/auth, amministrazione tenant, inviti con email stub, marketplace/intake, isolamento customers/cases e round-trip backup/restore. Il test tenant esercita anche personale/mezzi, inventario/movimenti, attività, dashboard e fatture/pagamenti. Il backup/restore ha verificato 32 tabelle e una riga fixture ripristinata.

La review del branch conferma che il contesto tenant, la selezione azienda e i router gestionali montati hanno percorsi MariaDB dedicati e test d'integrazione. Questi risultati sono limitati al database disposable della CI: non equivalgono a un collaudo browser E2E su staging persistente né a un'approvazione di cutover.

Restano da completare il collaudo browser su staging reale, la revisione privacy/legal finale e la decisione formale sul runtime/cutover. Il runtime MariaDB continua a rifiutare host remoti e database diversi da `_test`/`_staging`. Nessun merge, deploy, modifica Render/Hestia o accesso in scrittura a database persistenti è stato effettuato.
