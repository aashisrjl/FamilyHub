/*
# Budgets

Monthly spending limits that repeat every month.
- family_id NULL  -> personal budget, owned by user_id
- family_id set   -> family budget, shared by every member of that family
- category NULL   -> overall limit; otherwise a limit for one category
*/

CREATE TABLE IF NOT EXISTS budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid REFERENCES families(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One budget per (owner, category); COALESCE so NULL category/family are unique too.
CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_family_category
  ON budgets (family_id, COALESCE(category, '__all__'))
  WHERE family_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_budgets_personal_category
  ON budgets (user_id, COALESCE(category, '__all__'))
  WHERE family_id IS NULL;

ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_budgets" ON budgets;
CREATE POLICY "select_budgets" ON budgets FOR SELECT
  TO authenticated USING (
    (family_id IS NULL AND user_id = auth.uid())
    OR family_id = (SELECT p.family_id FROM profiles p WHERE p.id = auth.uid())
  );

DROP POLICY IF EXISTS "insert_budgets" ON budgets;
CREATE POLICY "insert_budgets" ON budgets FOR INSERT
  TO authenticated WITH CHECK (
    user_id = auth.uid()
    AND (
      family_id IS NULL
      OR family_id = (SELECT p.family_id FROM profiles p WHERE p.id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "update_budgets" ON budgets;
CREATE POLICY "update_budgets" ON budgets FOR UPDATE
  TO authenticated USING (
    (family_id IS NULL AND user_id = auth.uid())
    OR family_id = (SELECT p.family_id FROM profiles p WHERE p.id = auth.uid())
  ) WITH CHECK (
    (family_id IS NULL AND user_id = auth.uid())
    OR family_id = (SELECT p.family_id FROM profiles p WHERE p.id = auth.uid())
  );

DROP POLICY IF EXISTS "delete_budgets" ON budgets;
CREATE POLICY "delete_budgets" ON budgets FOR DELETE
  TO authenticated USING (
    (family_id IS NULL AND user_id = auth.uid())
    OR family_id = (SELECT p.family_id FROM profiles p WHERE p.id = auth.uid())
  );

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE budgets;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
END $$;
