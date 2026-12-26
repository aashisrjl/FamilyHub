/*
  # Money to get back (and money I owe)

  Private ledger: only the person who records an entry can see it.
  - direction 'to_get': money lent, or something bought for someone.
  - direction 'to_give': money I borrowed / someone paid for me.
  Partial returns are kept in `payments` ([{id, amount, on, note}]).
  Ids are made on the phone so entries can be created offline.
*/

CREATE TABLE IF NOT EXISTS public.money_owed (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('to_get', 'to_give')),
  kind text NOT NULL CHECK (kind IN ('lent', 'paid_for', 'borrowed', 'paid_for_me')),
  person_name text NOT NULL CHECK (char_length(btrim(person_name)) BETWEEN 1 AND 60),
  person_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount < 1000000000),
  payments jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(payments) = 'array'),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  given_on date NOT NULL DEFAULT current_date,
  due_on date,
  settled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_money_owed_user ON public.money_owed(user_id);

ALTER TABLE public.money_owed ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "money owed own" ON public.money_owed;
CREATE POLICY "money owed own" ON public.money_owed
  FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

ALTER TABLE public.money_owed REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.money_owed;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
