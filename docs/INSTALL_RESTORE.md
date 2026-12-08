# Funeral Smart — installazione, ripristino e disinstallazione

Ultimo aggiornamento: 2026-12-08

Decisione confermata il 2026-12-08: la destinazione è la VPS Linux con PHP e MariaDB. Questo documento descrive il risultato atteso, non una procedura già eseguibile: gli script di backup e ripristino devono essere implementati e testati solo dopo aver verificato direttamente la configurazione della VPS.

## 1. Prerequisiti da verificare

- Hosting/VPS Linux con accesso all'utente dedicato dell'applicazione.
- PHP alla versione richiesta dal codice, con le estensioni necessarie.
- MariaDB alla versione compatibile.
- Accesso al pannello hosting per creare database, utente DB, dominio e certificato HTTPS.
- Cron abilitato per l'utente hosting.
- Spazio temporaneo sufficiente per dump e archivio.
- Client di trasferimento Google Drive configurato con permessi minimi.
- Chiave di cifratura recuperabile separatamente.
- Dominio e DNS disponibili per il nuovo ambiente.

Non richiedere né inserire credenziali o chiavi nei comandi condivisi in chat o nei file Git.

## 2. Backup pianificato

Obiettivo: due esecuzioni al giorno tramite cron.

Ogni esecuzione dovrà:
1. creare un dump consistente di MariaDB usando uno strumento compatibile con la versione e i permessi disponibili;
2. copiare codice applicativo, asset, upload e configurazioni necessarie;
3. escludere cache, log non necessari, file temporanei e credenziali non necessarie;
4. costruire un archivio ZIP;
5. cifrare l'archivio completo;
6. calcolare e registrare un checksum;
7. trasferire il file cifrato su Google Drive;
8. verificare che il file remoto sia presente e integro;
9. applicare la retention limitata;
10. rimuovere i file temporanei solo dopo il completamento verificato.

I backup non devono essere inviati via email. Il job deve restituire un codice di errore e registrare i dettagli essenziali senza scrivere segreti nei log.

## 3. Ripristino su un nuovo hosting

Procedura prevista:
1. creare il nuovo spazio hosting e il database MariaDB dal pannello;
2. predisporre PHP e le estensioni richieste;
3. caricare lo script di ripristino oppure il pacchetto di recovery;
4. fornire in modo sicuro le credenziali Google Drive e la chiave di decifratura;
5. scaricare l'ultimo backup completo verificato;
6. verificare checksum e autenticità;
7. decifrare ed estrarre l'archivio;
8. importare il database nel database nuovo;
9. ripristinare codice, upload e configurazioni non segrete;
10. generare la configurazione locale con i nuovi parametri;
11. impostare proprietario e permessi minimi;
12. verificare il funzionamento dell'applicazione;
13. configurare dominio, DNS e HTTPS dal pannello/provider;
14. documentare la data e l'esito del ripristino.

L'installer non deve sovrascrivere un'installazione esistente senza conferma esplicita e un backup preventivo. Il ripristino va provato prima su un ambiente isolato.

## 4. Disinstallazione

La procedura futura dovrà:
1. mettere l'applicazione in manutenzione;
2. eseguire e verificare un backup finale, se richiesto;
3. esportare eventuali dati da conservare secondo le istruzioni del titolare;
4. rimuovere solo i file e il database appartenenti all'istanza Funeral Smart;
5. revocare token Google Drive e credenziali specifiche dell'applicazione;
6. rimuovere il cron relativo all'applicazione;
7. verificare che altri siti, caselle email o hosting sul server non siano stati toccati.

Non cancellare mai l'intera VPS o risorse condivise per disinstallare una singola istanza.

## 5. Stato implementazione

- [ ] Script backup ZIP.
- [ ] Pianificazione cron due volte al giorno.
- [ ] Cifratura archivio.
- [ ] Trasferimento Google Drive.
- [ ] Verifica checksum e trasferimento.
- [ ] Retention limitata.
- [ ] Script restore.
- [ ] Procedura di installazione pulita.
- [ ] Procedura di disinstallazione selettiva.
- [ ] Test completo di ripristino su ambiente isolato.

Finché i punti sopra non sono verificati, non dichiarare il disaster recovery operativo.
