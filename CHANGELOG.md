# Changelog

Le modifiche rilevanti a codice, infrastruttura, sicurezza, database e documentazione devono essere registrate qui. Le voci distinguono decisioni, implementazioni e verifiche: una decisione non significa che la funzione sia già stata realizzata.

## [Unreleased]

### Decisioni — 2026-12-08
- Confermata la VPS Linux con applicazione PHP e database MariaDB come ambiente definitivo da completare e proteggere.
- Chiarito che Node.js/Express, PostgreSQL e Render presenti nel repository sono un ambiente separato/storico e non il target del backup VPS.
- Percorsi, versioni, directory upload, configurazioni e accessi VPS restano da verificare prima di implementare script.

### Documentazione
- Introdotti i documenti di riferimento per obiettivi, stato, roadmap, architettura e decisioni.
- Introdotta la procedura prevista di installazione, ripristino e disinstallazione.
- Stabilita la regola di leggere i documenti di progetto prima di ogni intervento e aggiornarli insieme alle modifiche.

### Decisioni
- Definito come obiettivo un backup ZIP cifrato due volte al giorno tramite cron, con trasferimento su Google Drive e retention limitata.
- Definito come obiettivo un installer per ripristinare l'applicazione su un nuovo hosting compatibile.
- Esclusi per ora Amazon S3, Cloudflare R2, backup via email e sistemi di monitoraggio esterni obbligatori.

### Da non considerare completato
- Nessuno script di backup/restore è stato implementato o collaudato da questa modifica.
- Nessuna credenziale Google Drive o chiave di cifratura è stata configurata.
- Nessun backup reale è stato creato o trasferito.
- Nessun database o servizio di produzione è stato modificato.
- Nessun deploy o merge è stato eseguito.

## Convenzione per le prossime voci

Per ogni modifica aggiungere la data e una delle categorie:
- **Added:** nuove funzioni o file.
- **Changed:** modifiche a funzioni esistenti.
- **Fixed:** correzioni.
- **Security:** interventi di sicurezza.
- **Infrastructure:** cambiamenti infrastrutturali.
- **Verified:** test effettivamente eseguiti, con ambiente e risultato.
- **Not done / Blocked:** attività non completate e motivo.

Non descrivere come “verificato”, “completato” o “operativo” ciò che è soltanto pianificato.
