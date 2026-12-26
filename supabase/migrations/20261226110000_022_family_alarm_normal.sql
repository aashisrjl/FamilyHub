-- Normal (non-strict) family alarms: tap Stop or Snooze, no keyword needed.
ALTER TABLE public.family_alarms
  ADD COLUMN IF NOT EXISTS mission text NOT NULL DEFAULT 'keyword',
  ADD COLUMN IF NOT EXISTS snooze_minutes smallint NOT NULL DEFAULT 10;

ALTER TABLE public.family_alarms DROP CONSTRAINT IF EXISTS family_alarms_mission_check;
ALTER TABLE public.family_alarms ADD CONSTRAINT family_alarms_mission_check
  CHECK (mission IN ('keyword', 'normal'));

ALTER TABLE public.family_alarms DROP CONSTRAINT IF EXISTS family_alarms_snooze_check;
ALTER TABLE public.family_alarms ADD CONSTRAINT family_alarms_snooze_check
  CHECK (snooze_minutes IN (5, 10, 15));

-- Strict alarms still need a 10-character keyword; normal ones have none.
ALTER TABLE public.family_alarms DROP CONSTRAINT IF EXISTS family_alarms_keyword_check;
ALTER TABLE public.family_alarms ADD CONSTRAINT family_alarms_keyword_check
  CHECK (
    (mission = 'normal' AND keyword = '')
    OR (mission = 'keyword' AND char_length(keyword) = 10 AND keyword !~ '\s')
  );
