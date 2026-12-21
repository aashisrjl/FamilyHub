/*
  FamilyHub — FRESH START (destructive, cannot be undone)

  Deletes ALL app data and ALL sign-in accounts.
  Tables, columns, security (RLS) policies and functions are kept,
  so the app keeps working and people simply sign up again.

  Run manually in the Supabase SQL Editor. This file is intentionally
  NOT in supabase/migrations so `db push` never runs it.

  Uploaded chat media (storage bucket "family-media") is not touched
  here: empty it from Dashboard → Storage → family-media.
*/

BEGIN;

-- 1. Empty every app table. CASCADE follows foreign keys between them.
TRUNCATE TABLE
  public.budgets,
  public.expenses,
  public.quick_actions,
  public.ring_alerts,
  public.messages,
  public.tasks,
  public.sos_alerts,
  public.motor_sessions,
  public.profiles,
  public.families
RESTART IDENTITY CASCADE;

-- 2. Delete every sign-in account (and their sessions / identities).
DELETE FROM auth.users;

COMMIT;

-- 3. Check: every count should be 0.
SELECT 'families' AS table_name, count(*) FROM public.families
UNION ALL SELECT 'profiles', count(*) FROM public.profiles
UNION ALL SELECT 'tasks', count(*) FROM public.tasks
UNION ALL SELECT 'expenses', count(*) FROM public.expenses
UNION ALL SELECT 'budgets', count(*) FROM public.budgets
UNION ALL SELECT 'messages', count(*) FROM public.messages
UNION ALL SELECT 'sos_alerts', count(*) FROM public.sos_alerts
UNION ALL SELECT 'ring_alerts', count(*) FROM public.ring_alerts
UNION ALL SELECT 'motor_sessions', count(*) FROM public.motor_sessions
UNION ALL SELECT 'quick_actions', count(*) FROM public.quick_actions
UNION ALL SELECT 'auth.users', count(*) FROM auth.users;
