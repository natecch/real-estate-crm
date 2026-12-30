-- 002: link tasks, deals and history to people.
-- Run once in the Supabase SQL Editor. Safe to run again. Adds columns only; deletes nothing.

BEGIN;

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL;

ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL;
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL;
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS deal_id UUID REFERENCES public.deals(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_lead ON public.tasks(lead_id);
CREATE INDEX IF NOT EXISTS idx_deals_lead ON public.deals(lead_id);
CREATE INDEX IF NOT EXISTS idx_activities_lead ON public.activities(lead_id);
CREATE INDEX IF NOT EXISTS idx_activities_contact ON public.activities(contact_id);
CREATE INDEX IF NOT EXISTS idx_activities_deal ON public.activities(deal_id);

-- Fill the links that can be worked out from existing records
UPDATE public.deals d SET lead_id = c.lead_id
  FROM public.contacts c WHERE d.contact_id = c.id AND d.lead_id IS NULL AND c.lead_id IS NOT NULL;
UPDATE public.tasks t SET lead_id = c.lead_id
  FROM public.contacts c WHERE t.contact_id = c.id AND t.lead_id IS NULL AND c.lead_id IS NOT NULL;
UPDATE public.activities a SET lead_id = l.id
  FROM public.leads l WHERE a.lead_id IS NULL AND a.metadata->>'lead_id' = l.id::text;
UPDATE public.activities a SET deal_id = d.id
  FROM public.deals d WHERE a.deal_id IS NULL AND a.metadata->>'deal_id' = d.id::text;

COMMIT;

-- Make the API see the new columns straight away
NOTIFY pgrst, 'reload schema';
