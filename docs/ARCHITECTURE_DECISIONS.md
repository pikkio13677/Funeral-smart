# Funeral Smart — architettura e decisioni

Ultimo aggiornamento: 2026-12-08

## 1. Decisioni approvate

### Hosting e dipendenze
- Obiettivo: mantenere l'applicazione su una VPS/hosting con costi e dipendenze esterne minimi.
- L'hosting è gestito tramite pannello; gli spazi hosting e gli utenti sono separati.
- La superficie di rete deve rimanere minima, con HTTPS e i servizi strettamente necessari. Le regole effettive di rete vanno verificate con il gestore dell'infrastruttura.
- Non introdurre una seconda VPS dedicata, Amazon S3, Cloudflare R2 o servizi di monitoraggio esterni come prerequisiti del prodotto.
- Google Drive è la destinazione remota scelta per conservare i backup cifrati.

### Backup
- Frequenza desiderata: due backup al giorno, avviati da cron.
- Ogni esecuzione produce un archivio ZIP contenente, quando applicabile:
  - dump MariaDB;
  - codice PHP e asset necessari;
  - file caricati dagli utenti (uploads/allegati);
  - configurazioni necessarie al ripristino.
- L'archivio completo deve essere cifrato prima del trasferimento a Google Drive.
- Il trasferimento deve essere automatico e autenticato.
- Le copie devono avere una retention limitata; il numero esatto di giorni/copìe va deciso prima dell'attivazione.
- Non inviare backup via email.
- La chiave di cifratura deve essere conservata separatamente dal backup e da Google Drive, con una procedura documentata per il recupero.
- Ogni backup deve essere verificato almeno tramite checksum e controllo dell'esito del processo.
- La riuscita del backup non equivale a un ripristino verificato.

### Ripristino e portabilità
- Deve esistere uno script/installer che, su un nuovo hosting compatibile, scarichi o riceva l'ultimo archivio da Google Drive, ne verifichi integrità e autenticità, lo decifri e ripristini file e MariaDB.
- L'installer deve richiedere i parametri del nuovo ambiente e configurare i segreti senza inserirli nel repository o nel pacchetto cifrato in chiaro.
- Deve essere possibile trasferire l'applicazione a un altro provider senza dipendere dal pannello o da un servizio proprietario.
- Il ripristino deve essere testato su ambiente isolato prima di dichiarare la procedura pronta.

## 2. Scelte non approvate / da evitare per ora

- Amazon S3 come destinazione backup.
- Cloudflare R2 come requisito del backup.
- Architettura multi-cloud o replica live.
- Sistema di health-check/monitoraggio esterno dedicato.
- Backup inviati per email.
- Apertura di porte pubbliche aggiuntive per consentire il backup.
- Backup illimitati o retention senza rotazione.

Cloudflare per DNS/CDN di contenuti statici può essere valutato separatamente, ma non è parte del piano di backup e non mantiene operativo il backend dinamico durante un guasto della VPS.

## 3. Sicurezza e privacy

- I dati possono includere informazioni personali e documenti familiari: minimizzare copie e accessi.
- Cifrare l'archivio prima che lasci il server.
- Usare un'autenticazione Google Drive con permessi minimi, dedicata al solo archivio di backup.
- Non memorizzare token Google, password DB, chiavi di cifratura o credenziali hosting nel repository.
- Limitare i permessi dei file temporanei e cancellare gli archivi temporanei dopo il trasferimento verificato.
- Non aprire porte in ingresso aggiuntive per il backup; preferire connessioni in uscita.
- Documentare chi può recuperare la chiave e come farlo in emergenza.

## 4. Architettura tecnica — decisione e verifiche residue

Decisione confermata il 2026-12-08: l'ambiente definitivo di Funeral Smart da completare e proteggere è la VPS Linux con applicazione PHP e database MariaDB. Il README principale descrive una precedente implementazione Node.js/Express e PostgreSQL con Blueprint Render: non va usata come riferimento per il backup della VPS e deve essere etichettata come architettura storica separata.

Prima di implementare backup e restore, verificare direttamente sulla VPS:
- motore e versione del database effettivo;
- directory applicativa e directory upload;
- file di configurazione e segreti necessari;
- versioni PHP e moduli richiesti;
- possibilità di eseguire cron e comandi CLI con l'utente hosting;
- metodo supportato per autenticare Google Drive (ad esempio rclone con OAuth o account di servizio, secondo compatibilità e policy);
- limiti di spazio, dimensione e timeout dell'hosting.

## 5. Rischio di perdita dati

Con due backup al giorno, in condizioni ideali, il punto di ripristino può essere distante fino a circa 12 ore dall'evento. Questo è un compromesso deliberato di semplicità/costo e va reso esplicito. Un backup fallito o un trasferimento non riuscito aumenta tale intervallo: per questo gli errori devono essere registrati e resi visibili.

## 6. Registro decisioni

| Data | Decisione |
|---|---|
| 2026-12-08 | Backup ZIP cifrato due volte al giorno via cron, trasferito su Google Drive. |
| 2026-12-08 | Installer autonomo per ripristino su un nuovo hosting/VPS compatibile. |
| 2026-12-08 | Evitare S3/R2 e monitoraggio esterno come dipendenze obbligatorie. |
| 2026-12-08 | Documentazione GitHub obbligatoria prima e dopo ogni intervento. |
| 2026-12-08 | Confermata la VPS Linux con PHP e MariaDB come ambiente definitivo; Node.js/Render resta separato e storico. |
