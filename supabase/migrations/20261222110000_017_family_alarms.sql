/*
  # Family alarms

  Alarms shared with the whole family: every member's phone downloads them,
  keeps a copy for offline use, and rings them. Each person stops the alarm
  on their own phone by typing its keyword. Personal alarms never leave the
  phone and are not stored here.
*/

CREATE TABLE IF NOT EXISTS public.family_alarms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  hour smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  minute smallint NOT NULL CHECK (minute BETWEEN 0 AND 59),
  days smallint[] NOT NULL DEFAULT '{}',
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 40),
  keyword text NOT NULL CHECK (char_length(keyword) = 10 AND keyword !~ '\s'),
  enabled boolean NOT NULL DEFAULT true,
  once_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_alarms_family ON public.family_alarms(family_id);

ALTER TABLE public.family_alarms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "family alarms read" ON public.family_alarms;
CREATE POLICY "family alarms read" ON public.family_alarms
  FOR SELECT TO authenticated USING (family_id = get_my_family_id());

DROP POLICY IF EXISTS "family alarms insert" ON public.family_alarms;
CREATE POLICY "family alarms insert" ON public.family_alarms
  FOR INSERT TO authenticated
  WITH CHECK (family_id = get_my_family_id() AND created_by = auth.uid());

DROP POLICY IF EXISTS "family alarms update" ON public.family_alarms;
CREATE POLICY "family alarms update" ON public.family_alarms
  FOR UPDATE TO authenticated
  USING (family_id = get_my_family_id())
  WITH CHECK (family_id = get_my_family_id());

DROP POLICY IF EXISTS "family alarms delete" ON public.family_alarms;
CREATE POLICY "family alarms delete" ON public.family_alarms
  FOR DELETE TO authenticated USING (family_id = get_my_family_id());

ALTER TABLE public.family_alarms REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_alarms;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
