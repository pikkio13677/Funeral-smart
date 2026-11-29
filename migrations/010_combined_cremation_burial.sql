-- FUNERAL SMART: servizio combinato cremazione + sepoltura
-- Migrazione additiva, idempotente e non distruttiva.
-- Eseguita dal runner migrate.js; verificare prima su staging.

INSERT INTO service_types (code, label, description, sort_order, active)
VALUES (
  'cremation-burial',
  'Cremazione + sepoltura',
  'Servizio combinato: cremazione e successiva sepoltura',
  25,
  TRUE
)
ON CONFLICT (code) DO UPDATE
SET label = EXCLUDED.label,
    description = EXCLUDED.description,
    sort_order = EXCLUDED.sort_order,
    active = TRUE;
