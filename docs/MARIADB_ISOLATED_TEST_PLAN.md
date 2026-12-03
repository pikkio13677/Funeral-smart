# Piano di collaudo MariaDB isolato — Funeral Smart

## Stato verificato

- Il backend attuale usa `pg` e `DATABASE_URL` PostgreSQL in `server.js` e `migrate.js`.
- Lo script di avvio esegue `node migrate.js && node server.js`: le migrazioni vengono quindi eseguite prima dell'apertura dell'API.
- Le migrazioni correnti (`schema.sql`, `gestionale.sql`, `users.sql`, `mfa.sql`) contengono tipi e costrutti PostgreSQL, tra cui `pgcrypto`, `gen_random_uuid()`, `UUID`, `TIMESTAMPTZ`, `JSONB`, `INET`, array PostgreSQL, `ON CONFLICT`, `ADD COLUMN IF NOT EXISTS` e lock advisory.
- Le query delle route usano placeholder `$1`, `RETURNING`, `ILIKE` e API di `pg`.
- `database-adapter.js` è attualmente un confine PostgreSQL-only. Rifiuta esplicitamente `driver: 'mariadb'`; non traduce SQL e non abilita MariaDB.
- La workflow `.github/workflows/checks.yml` esegue controlli Node ma non avvia un servizio MariaDB. Il test esistente dell'intake usa un pool simulato e non è un test d'integrazione MariaDB.

## Regola di sicurezza

Tutti i test MariaDB devono usare un servizio usa-e-getta dedicato alla CI o un database locale temporaneo creato appositamente per i test. Vietato usare credenziali, hostname o database di produzione. Non eseguire migrazioni sul database Hestia o su database condivisi. Nessun deploy, merge o cambio di configurazione dei servizi esistenti è incluso in questo piano.

## Sequenza proposta

1. **Definire il modello MariaDB**: versione supportata, charset/collation, motore InnoDB, strategia ID, tipi per date/JSON/indirizzi IP, vincoli e indici.
2. **Scrivere migrazioni MariaDB separate**: non convertire in blocco i file PostgreSQL con sostituzioni testuali. Mantenere separati i file per dialetto.
3. **Creare una CI isolata**: servizio MariaDB effimero con database e utente di test dedicati, health check, credenziali non riutilizzabili e nessun collegamento ai servizi Render/Hestia.
4. **Testare prima il perimetro pubblico**: applicazione candidatura impresa e richiesta famiglia, inclusi privacy, duplicati, rollback, rate limit e blocco invii in staging. Le notifiche devono essere stub/mock.
5. **Verificare il ciclo migrazioni**: database vuoto, prima installazione, seconda esecuzione idempotente, fallimento a metà e ripartenza; verificare vincoli e indici.
6. **Convertire le route una per volta**: query esplicite per dialetto o repository dedicati; test d'integrazione reali per ogni route prima di estendere il perimetro.
7. **Valutare il cutover solo dopo**: backup verificato, prova restore, confronto conteggi/dati, piano rollback e approvazione esplicita. Nessun cutover è autorizzato da questo documento.

## Criteri minimi di accettazione

- La CI MariaDB parte da zero senza accedere a risorse esterne.
- Tutte le migrazioni MariaDB terminano e sono ripetibili.
- I test d'integrazione usano un server MariaDB reale, non un pool simulato.
- Errori SQL, vincoli, transazioni e rollback sono verificati.
- Nessuna route MariaDB viene dichiarata supportata prima dei test.
- Il percorso PostgreSQL esistente resta invariato finché la conversione non è completa e approvata.

## Stato

Piano documentale soltanto. Non sono state aggiunte dipendenze MariaDB, non sono state modificate le migrazioni eseguibili, non sono state cambiate le configurazioni dei servizi e non è stato effettuato alcun deploy o accesso in scrittura a database.


## Cutover preflight MariaDB (solo CI disposable)

Dopo l'applicazione delle migrazioni 001-007, la CI esegue `test/mariadb-tenant-cutover-readiness.integration.test.js`. Il test richiama il dispatcher comune `tenant-cutover-readiness.js`, che seleziona il preflight MariaDB read-only. Il controllo verifica catalogo tabelle/colonne, InnoDB, variabili di enforcement FK/CHECK, `company_id NOT NULL`, FK composte, indici univoci company-scoped, assenza di indici globali legacy, righe senza azienda, relazioni cross-company, CHECK del ruolo `platform_owner`, bootstrap singleton e membership attive. Il test intercetta tutte le query e richiede che siano esclusivamente SELECT.

La migrazione 007 aggiunge FK `company_id -> companies.id` a tutte le tabelle tenant e cambia l'unicità delle targhe da globale a `(company_id, plate)`. Il test di integrazione del modulo tenant inserisce inoltre due imprese fittizie e verifica che due aziende possano usare la stessa targa senza condividere dati.

Il test viene eseguito esclusivamente contro il servizio MariaDB 11.4 usa-e-getta della GitHub Actions. I guardrail runtime impediscono connessioni remote e database non `_test`/`_staging`; non eseguire questo piano su Hestia o produzione.


## Backup/restore MariaDB — round-trip disposable CI

Dal 3 dicembre 2026 la workflow MariaDB isolated integration esegue anche `scripts/test-mariadb-backup-restore.sh` contro il solo servizio MariaDB 11.4 usa-e-getta della CI. Il test richiede host loopback e database sorgente con suffisso `_test`, crea un'impresa e un cliente fixture, genera un dump `mariadb-dump`, ripristina in un secondo database temporaneo e confronta il numero di tabelle e la presenza della riga fixture. Il database di ripristino e la fixture sorgente vengono eliminati al termine.

Esito verificato sul commit `f78d08a0f78dc4aaabce88d43874f84d8219a888`: **32 tabelle e riga fixture ripristinate correttamente**. I workflow MariaDB isolated integration, multi-tenant branch checks ed email notification tests sono SUCCESS.

Questo dimostra un round-trip tecnico su un database usa-e-getta, non prova ancora backup cifrato, conservazione off-site, restore da backup di produzione, RPO/RTO, procedure operative Hestia o disaster recovery. Nessun backup o restore di un database persistente è stato eseguito.


## Browser smoke test — 3 dicembre 2026

Aggiunto `scripts/browser-smoke.playwright.cjs`, eseguito nella workflow MariaDB isolated integration con Chromium headless installato nel runner effimero CI. Il test avvia un server statico locale limitato ai due HTML e intercetta le API con risposte mock; non usa account, dati, email o servizi reali.

Esiti verificati sul commit `0a147cffc6229565aa1bb97e6752c8ccf0e148a1`:
1. Portale pubblico: prepara il testo richiesta, controlla il recapito email/telefono, richiede il consenso privacy e invia a un endpoint mock.
2. Portale impresa amministratore: dashboard, permessi, dettaglio con recapiti oscurati prima dell'accettazione e interazione di accettazione con motivazione.
3. Portale collaboratore: nasconde correttamente gestione team, registro attività e analytics non autorizzati.

**Esito:** 3 scenari browser superati. Anche i workflow MariaDB isolated integration, multi-tenant branch checks ed email notification tests sono SUCCESS; la suite Node continua a essere eseguita nello stesso job.

Limite esplicito: è un collaudo browser della UI con API simulate, non un E2E browser collegato a un backend MariaDB reale e non una prova sullo staging Render. La copertura API reale resta affidata ai test HTTP/integration MariaDB su database usa-e-getta. Il test browser non invia email e non modifica dati persistenti.
