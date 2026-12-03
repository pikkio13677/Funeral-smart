# Piano di collaudo e passaggio MariaDB / Hestia

Aggiornato: 30 novembre 2026  
Branch di lavoro: `work/mariadb-conversion-audit`  
PR: #105 — bozza aperta, non unita

## Stato verificato

- MariaDB 11.4 è stato avviato in GitHub Actions come servizio temporaneo, con database `funeral_smart_test` e accesso limitato a loopback.
- Le migrazioni MariaDB `001_public_intake.sql`, `002_tenant_customers_cases.sql` e `003_tenant_management.sql` vengono applicate durante il test.
- I test esercitano le route pubbliche, clienti, pratiche, personale, veicoli, magazzino, movimenti, attività, dashboard, fatture e pagamenti.
- Sono verificati vincoli di appartenenza aziendale, riferimenti incrociati tra aziende, quantità di magazzino, ciclo fattura/pagamenti e transazioni.
- Ultima esecuzione completa verificata: GitHub Actions run [46423922825](https://github.com/pikkio13677/Funeral-smart/actions/runs/46423922825), con entrambi i job `mariadb-public-intake` e `node-tests` conclusi `success`. Il job Node ha eseguito `npm run check` e `npm test`.
- I router tenant ora hanno query MariaDB esplicite; non viene effettuata alcuna traduzione automatica delle query PostgreSQL.
- La compatibilità PostgreSQL resta il comportamento predefinito.

## Limiti attuali — non è ancora un cutover

Il server non è ancora collegato a MariaDB:

- `server.js` continua a creare direttamente un `pg.Pool` usando `DATABASE_URL`.
- `migrate.js` e il preflight di avvio sono ancora basati su PostgreSQL.
- Il factory `createDatabaseAdapter` e i router con doppio dialect non sono ancora cablati nel bootstrap runtime.
- Non è ancora definito né implementato un contratto definitivo di variabili d'ambiente per la connessione MariaDB.
- Non è stata eseguita una copia o migrazione dei dati esistenti da PostgreSQL a MariaDB.
- Non è stato eseguito un test di restore da backup.
- Il database MariaDB Hestia non è stato provisionato né collaudato da questa PR.

Questi limiti impediscono di dichiarare l'app pronta per il passaggio a Hestia, anche se il livello schema/route supera i test automatici.

## Procedura sicura per staging Hestia

1. Creare un database MariaDB di staging distinto da ogni database esistente e un utente dedicato con privilegi solo su quel database.
2. Non esporre la porta 3306 a Internet. Preferire connessione locale o rete privata; se il backend resta su un altro provider, progettare prima un canale privato e una regola firewall strettamente limitata.
3. Definire nel codice il bootstrap MariaDB, il pool, il driver selezionato e il migration runner. Non impostare variabili non ancora supportate dal codice.
4. Applicare le tre migrazioni esclusivamente al database staging appena creato.
5. Preparare uno script di trasferimento dati da una copia PostgreSQL, con conteggi prima/dopo, mappatura UUID, gestione duplicati e verifica di tutte le relazioni aziendali. Non usare il database PostgreSQL di produzione come ambiente di prova.
6. Eseguire i test HTTP end-to-end su staging: accesso, tenant attivo, clienti, pratiche, personale, veicoli, inventario, movimenti, attività, fatture, pagamenti, permessi e isolamento tra aziende.
7. Fare un backup del database staging e provare il ripristino in un secondo database temporaneo.
8. Solo dopo esito positivo, pianificare una finestra di cutover con rollback documentato e approvazione esplicita.

## Regole di rilascio

- Non aggiungere le migrazioni MariaDB a `migrate.js` finché il bootstrap runtime e i test di restore non sono completati.
- Non attivare `ENABLE_MULTI_TENANT` o `MULTI_TENANT_CUTOVER_APPROVED` come parte di questo lavoro.
- Non cambiare Render, Hestia, DNS o database persistenti durante il collaudo.
- Non effettuare merge, deploy o Manual Sync senza autorizzazione esplicita.
- Conservare PostgreSQL e i dati attuali intatti fino alla verifica del cutover e del rollback.

## Aggiornamento collegamento runtime — 30 novembre 2026

È stato aggiunto un livello di connessione MariaDB isolato:
- `mariadb-runtime.js`: crea pool e adapter MariaDB con configurazione da variabili d'ambiente, utente non-root, host loopback e nome database terminante in `_test` o `_staging`.
- `migrate-mariadb.js`: applica le migrazioni MariaDB 001-003 con lock nominativo e registro `schema_migrations`, solo su database locali di test/staging.
- `test/mariadb-runtime.test.js`: verifica rifiuto configurazioni remote/production/root e prova la connessione effettiva in CI.
- Workflow aggiornato per eseguire il runner di migrazione e i test runtime sul servizio MariaDB usa-e-getta.

Questo livello non è ancora collegato al listener Express e non sostituisce `migrate.js` o `npm start`. La CI per il commit più recente è in corso; il job Node ha già superato `npm run check` e `npm test`, mentre il job MariaDB sta ancora inizializzando il servizio.

### Bloccanti individuati prima di commutare l'intera applicazione

La conversione delle route operative non basta a selezionare MariaDB come database unico. Sono ancora PostgreSQL-specifici:
- `auth.js` e le tabelle utenti/sessioni/MFA/audit;
- `tenant-context.js`, selezione azienda, inviti, membership, amministrazione azienda e audit tenant;
- `admin-routes.js`, ancora usato nella modalità legacy;
- `platform-access.js`, `platform-company-routes.js`, `platform-marketplace-routes.js` e i relativi controlli schema;
- il portale imprese e le sue route/migrazioni;
- `tenant-cutover-readiness.js`, che interroga cataloghi PostgreSQL e controlla tabelle/constraint PostgreSQL;
- `migrate.js`, `scripts/check-draft-migrations.js` e gli script di backfill/preflight.

Inoltre la dashboard admin e la console piattaforma leggono le richieste pubbliche da PostgreSQL: spostare soltanto le scritture pubbliche su MariaDB renderebbe i dati non visibili ai relativi pannelli. Non attivare quindi il driver MariaDB per tutto il server né spostare le route pubbliche fino a quando letture, scritture e autenticazione non sono state convertite in modo coerente.

Il passaggio corretto è convertire prima il piano identità/tenant/piattaforma e i pannelli che leggono i dati, quindi collegare i pool al server con un preflight misto o MariaDB completo e test end-to-end. Nessuna connessione a Hestia è stata effettuata.

## Correzione CI e avanzamento identità/tenant — 30 novembre 2026

### Errori GitHub notificati e risolti

- Le due esecuzioni 46422691219 e 46422681197 fallivano nel test gestionale perché lo schema tenant non veniva applicato integralmente prima dei test: mancava la tabella `staff` nel database di quelle esecuzioni.
- La successiva introduzione del migration runner ha esposto un secondo problema: il runtime leggeva solo `MARIADB_HOST` e ignorava `MARIADB_TEST_URL`, già usata dal workflow.
- Il parser runtime ora supporta la URL di test, ma applica comunque i controlli di sicurezza su host loopback, database con suffisso `_test`/`_staging` e utente non-root.
- È stato corretto anche il parsing del percorso database e il workflow ora applica le migrazioni prima di avviare i test.
- Migrazione 004: una colonna generata MariaDB per i challenge email è stata corretta usando un flag generato numerico.
- Ultima esecuzione verificata: [run 46427106373](https://github.com/pikkio13677/Funeral-smart/actions/runs/46427106373), entrambi i job `mariadb-public-intake` e `node-tests` conclusi `success`.

### Componenti ora con supporto MariaDB esplicito e testato

- Schema identità, sessioni, MFA, audit, aziende, membership, inviti, verifica email e accesso piattaforma: `004_identity_tenant_platform.sql`.
- Autenticazione, login, sessioni, bootstrap proprietario e gate MFA: `auth.js`.
- Middleware di contesto tenant: `tenant-context.js`.
- Autorizzazione piattaforma: `platform-access.js`.
- Profilo azienda, gestione membership e protezione dell'ultimo amministratore attivo: `tenant-company-admin-routes.js`.
- Registro attività tenant con paginazione: `tenant-audit-routes.js`.
- Test automatici aggiunti per bootstrap/login/MFA gate, contesto tenant, gestione azienda e audit.

Questi componenti mantengono il ramo PostgreSQL e selezionano query MariaDB esplicite quando ricevono l'adapter MariaDB. Il server Express non è ancora stato collegato a questo adapter.

### Prossimi moduli da convertire

1. Inviti aziendali e registrazione/accettazione inviti, inclusi i relativi audit e i test con email stub.
2. Console piattaforma: accesso, gestione aziende, audit, assegnazioni richieste e marketplace.
3. Portale imprese: accesso, inviti, risposte e audit.
4. Preflight/cutover readiness, migration runner e bootstrap server; solo dopo test completi sarà possibile valutare il collegamento al listener Express.

## Schema marketplace MariaDB — 30 novembre 2026

È stata aggiunta la migrazione isolata `005_marketplace.sql` e registrata nel runner `migrate-mariadb.js`. Include:
- catalogo `service_types` con quattro categorie iniziali;
- imprese `providers` e relazione `provider_services`;
- `price_lists` con validazione JSON, importi e date;
- `inquiry_provider_assignments`, collegata alle richieste pubbliche numeriche di `001_public_intake.sql`, con indice generato che impedisce più assegnazioni attive per la stessa richiesta.

Il test `test/mariadb-marketplace.integration.test.js` verifica il provisioning isolato, i listini, la relazione ai servizi e la regola di una sola assegnazione attiva; la revoca conserva lo storico e consente una nuova assegnazione. Il test è incluso nel workflow MariaDB.

**Non ancora convertito:** `platform-marketplace-routes.js` usa ancora query e transazioni PostgreSQL e assume UUID per alcuni identificativi delle richieste/candidature. Prima di abilitarlo su MariaDB occorre adattare in modo esplicito i tipi ID e le query, aggiungendo test HTTP su database temporaneo. Il portale imprese dipende inoltre da tabelle e route dedicate ancora da migrare.

## Estensione marketplace e portale imprese — 30 novembre 2026

- Corretto il test d'integrazione marketplace: il driver MariaDB restituisce direttamente l'array delle righe, non la tupla PostgreSQL `[rows, fields]`.
- La migrazione `005_marketplace.sql` crea catalogo servizi, imprese, servizi per impresa, listini e assegnazioni delle richieste. Le richieste e candidature conservano gli ID numerici BIGINT della migrazione 001; le imprese/listini/assegnazioni usano UUID applicativi.
- Aggiunta la route factory `mariadb-platform-marketplace-routes.js` e il dispatch esplicito da `platform-marketplace-routes.js` quando il pool è un adapter MariaDB. Copre elenco richieste, storico/assegnazione, transizioni stato, candidature, approvazione/rifiuto, verifica imprese, listini e pubblicazione. Le operazioni multi-tabella usano `adapter.transaction`.
- La migrazione `006_provider_portal.sql` aggiunge accessi utente impresa, inviti, risposte alle richieste e audit del portale. Sono stati aggiunti test d'integrazione per lo schema e per la console marketplace HTTP.
- Il portale imprese applicativo (`provider-portal-routes.js` e `provider-portal-invitation-routes.js`) è ancora PostgreSQL-specifico e non è ancora montato sulla runtime MariaDB. Lo schema è una base, non un portale già collaudato.
- `server.js` continua intenzionalmente a creare un `pg.Pool`; `npm start` esegue ancora `migrate.js` PostgreSQL. Non cambiare questo avvio finché auth/sessioni/MFA, tenant context, provider portal, preflight e pannelli legacy non sono stati verificati con un'unica source of truth.
- Il runner MariaDB attuale consente solo loopback e database `_test`/`_staging`; non è ancora configurato per una connessione remota a Hestia. Nessuna credenziale o connessione persistente è stata usata.


## Aggiornamento revisione sicurezza e avvio — 3 dicembre 2026

La PR #121 contiene ora un wiring MariaDB sperimentale in `server.js` e `run-start-migrations.js`; le note precedenti che affermavano che non esistesse alcun ramo di avvio MariaDB sono superate. Questo non significa che il runtime sia pronto per Hestia o per il multi-tenant:

- `mariadb-runtime.js` continua intenzionalmente ad accettare soltanto connessioni loopback e database con suffisso `_test` o `_staging`; non è consentita una connessione remota o a un database di produzione.
- Il preflight completo `tenant-cutover-readiness.js` è ancora PostgreSQL-specifico. Ora rifiuta esplicitamente un pool MariaDB prima di eseguire query di catalogo PostgreSQL. Il test dedicato conferma che il controllo non esegue query sul database MariaDB.
- Di conseguenza l'avvio MariaDB con `ENABLE_MULTI_TENANT=true` resta bloccato in modo intenzionale. Manca ancora un preflight MariaDB equivalente e il relativo test di avvio HTTP su database usa-e-getta.
- Il provisioning del primo accesso delle imprese, sia PostgreSQL sia MariaDB, richiede ora un grant `platform_access` attivo con ruolo `owner` e MFA. Il solo `app_users.role = 'admin'` o `platform_owner` non concede più questo privilegio.
- I test di regressione verificano account admin legacy senza grant, owner senza MFA e owner attivo con MFA per entrambi i dialetti.

La CI della PR deve risultare verde prima di considerare conclusa questa correzione. Restano necessari il preflight MariaDB completo, i test browser/E2E, backup e restore, il collaudo Hestia, la revisione privacy/legal e una decisione architetturale esplicita. Nessun cutover, merge o deploy è autorizzato da questo aggiornamento.


## Preflight MariaDB multi-tenant — implementato nel branch sperimentale

È stato aggiunto `tenant-cutover-readiness-mariadb.js`, richiamato dal dispatcher comune quando il pool dichiara `dialect = 'mariadb'`. Il controllo è read-only e verifica: presenza delle tabelle e colonne richieste; motore InnoDB; `foreign_key_checks` e `check_constraint_checks` attivi; `company_id NOT NULL`; chiavi esterne composte con ordine e riferimenti corretti; indici univoci company-scoped; assenza di indici univoci globali legacy; righe prive di azienda; relazioni cross-company; vincolo ruolo `platform_owner`; singleton bootstrap; utenti attivi non assegnati.

La nuova migrazione `007_tenant_cutover_constraints.sql` aggiunge i riferimenti `company_id -> companies.id` sulle nove tabelle tenant e sostituisce l'indice globale `vehicles.plate` con l'unicità `(company_id, plate)`. Il runner MariaDB applica la migrazione 007 dopo 001-006. Il test di integrazione del preflight è eseguito in CI su MariaDB 11.4 usa-e-getta, dopo le migrazioni.

Questa implementazione resta sperimentale: fino alla CI finale verde e alla review del diff non considerare sbloccato alcun ambiente persistente. I guardrail `mariadb-runtime.js` continuano a impedire connessioni remote e database senza suffisso `_test`/`_staging`; non è un via libera per Hestia o produzione.


## Stato corrente verificato — 3 dicembre 2026

Questa sezione prevale sulle note storiche precedenti quando descrivono uno stato superato.

- La PR #121 contiene il wiring MariaDB sperimentale in `server.js`, il relativo adapter e il migration runner. Il driver PostgreSQL resta il comportamento predefinito.
- Il runtime MariaDB è deliberatamente limitato a host loopback e database con suffisso `_test` o `_staging`: non può collegarsi a un database remoto Hestia né a un database di produzione.
- Il preflight tenant MariaDB read-only è implementato in `tenant-cutover-readiness-mariadb.js` ed è selezionato dal dispatcher comune. Verifica schema, InnoDB, vincoli, indici tenant-scoped, dati orfani e relazioni cross-company.
- La migrazione `007_tenant_cutover_constraints.sql` completa i vincoli aziendali e sostituisce l'unicità globale delle targhe con l'unicità per azienda.
- Il provisioning iniziale del portale imprese richiede un grant `platform_access` attivo con ruolo owner e MFA; il ruolo globale legacy non è sufficiente.
- Sul commit `d0870d8f88e2dcdc79e6378a5472f5eb24a0b86e`, i workflow GitHub `Multi-tenant branch checks`, `MariaDB isolated integration` ed `Email notification tests` sono terminati tutti con esito SUCCESS. I test sono stati eseguiti su database usa-e-getta.
- La PR #121 resta aperta e Draft. Questi risultati non equivalgono a collaudo Hestia, browser/E2E, backup/restore, revisione privacy/legal o autorizzazione al cutover.

Non modificare i guardrail, non attivare `ENABLE_MULTI_TENANT` su ambienti persistenti e non eseguire merge/deploy senza approvazione esplicita.
