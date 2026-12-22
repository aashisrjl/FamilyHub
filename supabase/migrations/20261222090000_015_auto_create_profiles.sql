/*
  # Create a profile for every new account on the server

  The app used to create the profile row itself after the first sign-in.
  If that one request failed (e.g. a phone finishing Google sign-in),
  the account had no profile: no name, no family, nothing could be saved.

  - handle_new_user(): AFTER INSERT on auth.users creates the profile
    from the sign-up metadata (email sign-up name, or Google name/picture)
  - Backfills profiles for existing accounts that are missing one
*/

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('familyhub.privileged', 'on', true);
  INSERT INTO public.profiles (id, display_name, avatar_url, email)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data->>'display_name', ''),
      NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
      NULLIF(NEW.raw_user_meta_data->>'name', ''),
      NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
      'Family Member'
    ),
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture'),
    NEW.email
  )
  ON CONFLICT (id) DO NOTHING;
  PERFORM set_config('familyhub.privileged', 'off', true);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block sign-up; the app also creates the profile if it is missing.
  RAISE WARNING 'handle_new_user failed for %: %', NEW.id, SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill accounts that never got a profile
SELECT set_config('familyhub.privileged', 'on', true);
INSERT INTO public.profiles (id, display_name, avatar_url, email)
SELECT
  u.id,
  COALESCE(
    NULLIF(u.raw_user_meta_data->>'display_name', ''),
    NULLIF(u.raw_user_meta_data->>'full_name', ''),
    NULLIF(u.raw_user_meta_data->>'name', ''),
    NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
    'Family Member'
  ),
  COALESCE(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture'),
  u.email
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL
ON CONFLICT (id) DO NOTHING;
