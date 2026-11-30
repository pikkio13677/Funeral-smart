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
