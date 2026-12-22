/* Family alarms: which built-in tone they ring with. */
ALTER TABLE public.family_alarms
  ADD COLUMN IF NOT EXISTS tone text NOT NULL DEFAULT 'classic'
  CHECK (tone IN ('classic', 'digital', 'siren', 'bell'));
