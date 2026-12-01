-- FUNERAL SMART — migrazione 011: bootstrap proprietario piattaforma.
-- Richiede 010_platform_access.sql. Non crea utenti e non consuma il bootstrap.
-- Il proprietario è un ruolo applicativo isolato, senza membership aziendale.

ALTER TABLE public.app_users DROP CONSTRAINT IF EXISTS app_users_role_check;
ALTER TABLE public.app_users
  ADD CONSTRAINT app_users_role_check
  CHECK (role IN ('admin','manager','operator','warehouse','accounting','platform_owner'));

CREATE TABLE IF NOT EXISTS public.platform_bootstrap_state (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton = TRUE),
  consumed_at TIMESTAMPTZ,
  consumed_by UUID REFERENCES public.app_users(id) ON DELETE SET NULL
);

INSERT INTO public.platform_bootstrap_state(singleton)
VALUES (TRUE)
ON CONFLICT (singleton) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_access_single_active_owner
  ON public.platform_access(role)
  WHERE role = 'owner' AND status = 'active';
