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
