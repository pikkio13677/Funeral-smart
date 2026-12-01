-- FUNERAL SMART — migrazione 010: identità della piattaforma.
-- Applicata dal runner solo negli ambienti che eseguono questa versione del ramo.
-- Separata dai ruoli aziendali in app_users.role e company_memberships.role.
-- Nessun utente viene promosso automaticamente: il bootstrap del proprietario è separato.

CREATE TABLE IF NOT EXISTS public.platform_access (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  role VARCHAR(24) NOT NULL
    CHECK (role IN ('owner', 'support')),
  status VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended')),
  granted_by UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes VARCHAR(500)
);

CREATE INDEX IF NOT EXISTS idx_platform_access_status_role
  ON public.platform_access(status, role);
