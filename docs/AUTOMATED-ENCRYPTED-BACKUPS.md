# Backup automatico PostgreSQL cifrato — Funeral Smart

## Stato e confini di sicurezza

Questa implementazione è predisposta in una PR Draft e **non effettua connessioni** finché la variabile GitHub Actions `ENABLE_ENCRYPTED_DB_BACKUPS` non è impostata a `true`.

- Il database operativo attuale è PostgreSQL. Questa procedura non effettua backup MariaDB e non abilita il cutover.
- Il dump viene creato in formato PostgreSQL Custom e cifrato direttamente in streaming con `age`: il dump in chiaro non viene scritto su disco.
- La cifratura usa una chiave pubblica `age`; la chiave privata di decifratura resta offline e non deve essere caricata su GitHub.
- Il file cifrato e il suo SHA-256 vengono caricati su un bucket S3 o compatibile.
- Il workflow scarica nuovamente l'oggetto e confronta l'hash prima di dichiarare successo.
- Nessun dump, chiave privata, password o dato personale viene committato nel repository.
- Il workflow è giornaliero alle 02:30 UTC, ma rimane in modalità skip fino all'opt-in esplicito.

## Cloudflare R2 — configurazione specifica

La destinazione scelta per questo progetto è **Cloudflare R2** (API compatibile S3).

1. Nel pannello Cloudflare aprire **R2 Object Storage** e creare un bucket dedicato, ad esempio `funeral-smart-backups`. Lasciarlo privato: non abilitare accesso pubblico o dominio pubblico.
2. Recuperare l'**Account ID** Cloudflare dal pannello dell'account. L'endpoint S3 è `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`. Nel valore GitHub non inserire parentesi angolari.
3. Creare un token/API credential R2 dedicato al bucket, con soli permessi Object Read e Object Write sul bucket scelto. Non usare la Global API Key, un token amministratore o credenziali condivise con altri servizi.
4. Copiare l'Access Key ID e il Secret Access Key mostrati al momento della creazione. Il segreto completo viene mostrato una sola volta: conservarlo direttamente in GitHub Actions Secrets, senza inviarlo in chat.
5. Per R2 impostare la regione S3 su `auto`. Usare l'endpoint HTTPS sopra indicato, senza slash finale.
6. Verificare che il bucket non abbia policy pubbliche e che TLS sia obbligatorio. Configurare versioning e una lifecycle di retention solo dopo averne verificato l'effetto e approvato la durata.

### Valori Cloudflare R2 per GitHub

| Campo GitHub | Valore |
|---|---|
| `BACKUP_S3_BUCKET` | Nome esatto del bucket dedicato |
| `BACKUP_S3_REGION` | `auto` |
| `BACKUP_S3_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `BACKUP_S3_ACCESS_KEY_ID` (Secret) | R2 Access Key ID |
| `BACKUP_S3_SECRET_ACCESS_KEY` (Secret) | R2 Secret Access Key |

Il workflow usa il client AWS CLI con endpoint personalizzato, quindi non occorre una chiave Cloudflare globale. Il prefisso degli oggetti rimane `funeral-smart/postgresql/`.

## Configurazione richiesta in GitHub

Impostare nel repository `pikkio13677/Funeral-smart`:

### Repository variables

| Nome | Contenuto |
|---|---|
| `ENABLE_ENCRYPTED_DB_BACKUPS` | Lasciare assente o `false` fino a collaudo; poi `true` |
| `BACKUP_S3_BUCKET` | Nome bucket dedicato, senza prefisso `s3://` |
| `BACKUP_S3_REGION` | Regione del bucket |
| `BACKUP_S3_ENDPOINT` | Endpoint HTTPS per storage compatibile; vuoto per AWS S3 |

### Repository secrets

| Nome | Contenuto |
|---|---|
| `BACKUP_DATABASE_URL` | URL PostgreSQL con utente dedicato in sola lettura |
| `BACKUP_AGE_RECIPIENT` | Solo destinatario pubblico age (`age1...`) |
| `BACKUP_S3_ACCESS_KEY_ID` | Chiave di accesso limitata al bucket dedicato |
| `BACKUP_S3_SECRET_ACCESS_KEY` | Segreto della stessa identità |

**Principio del minimo privilegio:** l'utente PostgreSQL deve poter leggere lo schema e le tabelle da salvare, senza privilegi di scrittura o amministrazione. L'identità S3 deve poter scrivere e leggere soltanto il prefisso `funeral-smart/postgresql/`; non concedere permessi di eliminazione se non indispensabili.

## Cifratura e custodia della chiave

1. Generare localmente una coppia age su un dispositivo amministrativo protetto.
2. Inserire in GitHub soltanto il destinatario pubblico.
3. Conservare la chiave privata offline in almeno due copie protette, separate dall'account GitHub e dal bucket.
4. Registrare la procedura di recupero della chiave in un luogo accessibile agli incaricati autorizzati in emergenza.
5. Non inviare mai la chiave privata o la passphrase in chat, issue, log o repository.

## Retention e protezione del bucket

Configurare sul provider una policy lifecycle del bucket, ad esempio:
- backup giornalieri per 35 giorni;
- backup mensili per 12 mesi;
- versioning e protezione da cancellazione accidentale, se supportati;
- accesso privato, TLS obbligatorio e audit degli accessi.

La retention deve essere approvata rispetto agli obblighi privacy, fiscali e contrattuali applicabili. Non abilitare cancellazioni automatiche prima di aver verificato la policy e la possibilità di recupero. Il workflow non elimina oggetti.

## Esecuzione e verifica

Dopo aver configurato bucket, credenziali, chiave pubblica e utente read-only:
1. lasciare `ENABLE_ENCRYPTED_DB_BACKUPS` disabilitato;
2. verificare separatamente che bucket e permessi siano limitati;
3. attivare il workflow soltanto con approvazione esplicita;
4. eseguire un primo backup manuale e verificare esito e hash;
5. provare il download e la decrittografia su una macchina isolata usando la chiave privata offline;
6. ripristinare il dump in un database PostgreSQL locale usa-e-getta;
7. verificare tabelle, conteggi aggregati, sequenze e vincoli prima di considerare operativo il disaster recovery.

Per il restore, scaricare il file `.dump.age`, verificare prima lo SHA-256 usando il file `.sha256`, quindi decifrare localmente con `age --decrypt` e usare `pg_restore --exit-on-error --no-owner --no-privileges` verso un database locale nuovo. Non ripristinare mai sopra il database sorgente.

## Limiti noti

- Il workflow produce un backup esterno cifrato e verifica l'integrità dei byte caricati; da solo non prova che il contenuto sia ripristinabile.
- Il restore periodico e il report dei conteggi devono essere aggiunti come collaudo separato prima del lancio commerciale.
- Il bucket e le chiavi non sono ancora configurati da questa PR; pertanto nessun backup automatico è stato avviato.
- I backup automatici gestiti dal provider PostgreSQL (PITR/snapshot) restano un livello distinto e non sono sostituiti da questa esportazione.
- Nessuna modifica a Render, Hestia, database persistenti, merge o deploy è inclusa.
