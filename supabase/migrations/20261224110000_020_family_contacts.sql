/*
  # Family contact book

  Phone contacts that members share with the whole family (doctor, plumber,
  relatives…). Members' own mobile numbers come from profiles.phone_number.
  Everyone in the family can see them; only the person who added a contact
  (or a family admin) can change or delete it.
*/

CREATE TABLE IF NOT EXISTS public.family_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  phone text NOT NULL CHECK (char_length(phone) BETWEEN 3 AND 30 AND phone ~ '^[0-9+()\-\s.]+$'),
  label text NOT NULL DEFAULT '' CHECK (char_length(label) <= 30),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_contacts_family ON public.family_contacts(family_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_contacts_phone
  ON public.family_contacts(family_id, regexp_replace(phone, '[^0-9+]', '', 'g'));

ALTER TABLE public.family_contacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "family contacts read" ON public.family_contacts;
CREATE POLICY "family contacts read" ON public.family_contacts
  FOR SELECT TO authenticated USING (family_id = get_my_family_id());

DROP POLICY IF EXISTS "family contacts insert" ON public.family_contacts;
CREATE POLICY "family contacts insert" ON public.family_contacts
  FOR INSERT TO authenticated
  WITH CHECK (family_id = get_my_family_id() AND added_by = auth.uid());

DROP POLICY IF EXISTS "family contacts update" ON public.family_contacts;
CREATE POLICY "family contacts update" ON public.family_contacts
  FOR UPDATE TO authenticated
  USING (family_id = get_my_family_id() AND (added_by = auth.uid() OR EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')))
  WITH CHECK (family_id = get_my_family_id());

DROP POLICY IF EXISTS "family contacts delete" ON public.family_contacts;
CREATE POLICY "family contacts delete" ON public.family_contacts
  FOR DELETE TO authenticated
  USING (family_id = get_my_family_id() AND (added_by = auth.uid() OR EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin')));

ALTER TABLE public.family_contacts REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.family_contacts;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
