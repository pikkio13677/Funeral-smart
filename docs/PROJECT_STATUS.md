# Funeral Smart — obiettivi, stato e roadmap

Ultimo aggiornamento: 2026-12-08

Questo documento è il punto di partenza obbligatorio per ogni sessione di sviluppo, manutenzione o revisione del progetto. Leggere anche `docs/ARCHITECTURE_DECISIONS.md`, `docs/INSTALL_RESTORE.md` e `CHANGELOG.md` prima di intervenire.

## Obiettivo del prodotto

Realizzare una piattaforma web per imprese funebri e famiglie, con:
- area pubblica informativa per le famiglie;
- ricerca e confronto di servizi e operatori verificati;
- richieste informative;
- area gestionale per pratiche, clienti, personale, veicoli, magazzino, attività, fatture e pagamenti;
- attenzione particolare alla riservatezza dei dati delle famiglie e delle pratiche.

La piattaforma deve rimanere semplice da gestire, economica, sicura e trasferibile su un altro hosting senza dipendere da un singolo fornitore.

## Principi di progetto

1. Ridurre costi ricorrenti e dipendenze esterne non indispensabili.
2. Non introdurre servizi cloud o componenti infrastrutturali senza una necessità concreta.
3. Separare chiaramente ambienti di sviluppo, test e produzione.
4. Non inserire segreti, credenziali, chiavi o dati personali reali nel repository.
5. Ogni modifica deve essere tracciata nel changelog e riflettere le decisioni aggiornate.
6. Ogni procedura di backup deve essere accompagnata da una prova reale di ripristino in ambiente isolato.
7. Non modificare produzione, database live, DNS, pannelli hosting o servizi email senza autorizzazione esplicita.

## Stato infrastrutturale noto (da confermare prima di operazioni)

- Il repository contiene una precedente architettura Node.js/Express con PostgreSQL e configurazione Render, descritta nel README principale.
- È stato riferito che l'applicazione destinata all'hosting VPS usa PHP e MariaDB.
- La configurazione effettiva del deployment PHP/MariaDB, il percorso dei file, il nome del database, le versioni PHP/MariaDB e i dettagli del pannello hosting devono essere verificati prima di scrivere script operativi.
- Non presumere che il PostgreSQL/Render del repository sia lo stesso database della VPS PHP/MariaDB.
- Nessun backup automatico MariaDB su Google Drive è considerato operativo finché non viene implementato e verificato.

## Roadmap

### A. Documentazione e tracciabilità
- [x] Definire questo punto di riferimento.
- [x] Registrare le decisioni infrastrutturali e di backup.
- [ ] Verificare e documentare la topologia effettiva di produzione.
- [ ] Allineare il README principale alla situazione reale, distinguendo codice storico/ambiente Render dal deployment VPS, dopo verifica.

### B. Backup e ripristino essenziali
- [ ] Verificare struttura PHP, MariaDB, upload e configurazioni.
- [ ] Implementare backup ZIP due volte al giorno tramite cron.
- [ ] Cifrare l'archivio completo prima del trasferimento.
- [ ] Trasferire il backup cifrato su Google Drive.
- [ ] Definire retention limitata e rotazione delle copie.
- [ ] Implementare installer di ripristino su hosting/VPS pulito.
- [ ] Eseguire e documentare un ripristino di prova senza toccare produzione.

### C. Portabilità e manutenzione
- [ ] Documentare prerequisiti PHP, estensioni, MariaDB e permessi richiesti.
- [ ] Documentare installazione, aggiornamento, disinstallazione e ripristino.
- [ ] Verificare che il pacchetto di ripristino non includa segreti in chiaro.
- [ ] Mantenere changelog aggiornato per ogni modifica.

## Regola di lavoro per ChatGPT e collaboratori

Prima di ogni nuovo intervento sul repository:
1. leggere questo file;
2. leggere `docs/ARCHITECTURE_DECISIONS.md`;
3. leggere `docs/INSTALL_RESTORE.md`;
4. leggere `CHANGELOG.md`;
5. controllare lo stato GitHub attuale (branch, commit, PR e CI pertinenti);
6. confrontare il lavoro richiesto con quanto già completato e non ripetere attività già chiuse;
7. aggiornare la documentazione nella stessa modifica del codice.

Questi documenti sono la fonte di verità del progetto, ma le informazioni marcate come “da verificare” non devono essere trattate come fatti accertati.
