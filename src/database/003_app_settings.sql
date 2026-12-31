-- 003: company-wide settings, used for the WhatsApp keys an administrator enters in the CRM.
-- Run once in the Supabase SQL Editor. Safe to run again. Adds one table; changes nothing else.

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}',
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- No policies on purpose: only the backend's service key can read or write this table
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_settings FROM anon, authenticated;
GRANT ALL ON public.app_settings TO service_role;

COMMIT;

-- Make the API see the new table straight away
NOTIFY pgrst, 'reload schema';
