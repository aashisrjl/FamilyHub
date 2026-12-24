-- When each member last had the app open (for "last seen 5 min ago").
alter table public.profiles add column if not exists last_seen_at timestamptz;
