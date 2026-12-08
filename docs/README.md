# Documentazione operativa Funeral Smart

Questa cartella contiene la fonte di verità operativa per le attività future.

## Lettura obbligatoria prima di ogni intervento

1. [Obiettivi, stato e roadmap](PROJECT_STATUS.md)
2. [Architettura e decisioni](ARCHITECTURE_DECISIONS.md)
3. [Installazione, ripristino e disinstallazione](INSTALL_RESTORE.md)
4. [Changelog](../CHANGELOG.md)

Dopo ogni modifica:
- aggiornare il changelog;
- aggiornare roadmap e decisioni se cambia lo stato o una scelta tecnica;
- distinguere ciò che è deciso, implementato e realmente verificato;
- non ripetere attività già completate senza una ragione documentata.

## Nota sulla coesistenza degli ambienti

Il README principale descrive il codice Node.js/Express e PostgreSQL/Render presente nel repository. La documentazione operativa registra anche l'ambiente PHP/MariaDB su VPS riferito per il deployment. Prima di ogni intervento occorre identificare il target effettivo: non assumere che i due ambienti siano lo stesso sistema.
