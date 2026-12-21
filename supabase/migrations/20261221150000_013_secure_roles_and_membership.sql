/*
# Secure roles and family membership

Before: the "update own profile" policy let any user set their own `role`
(make themselves admin) or `family_id` (join any family without a code),
and admins could not change other members' roles at all (RLS silently
blocked the update).

Now:
- A trigger blocks API users from changing `role` / `family_id` directly.
  Only the SECURITY DEFINER functions below may change them.
- create_family(): creates the family and makes the caller its admin.
- set_member_role(): admins promote/demote members; at least one admin remains.
- The join/accept/leave/remove functions from migration 012 are re-created to
  pass the guard.
*/

-- ============ GUARD ============

CREATE OR REPLACE FUNCTION public.guard_profile_membership()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Server-side code (no JWT) and our own functions are allowed.
  IF auth.uid() IS NULL OR current_setting('familyhub.privileged', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.family_id := NULL;
    NEW.role := 'member';
    RETURN NEW;
  END IF;

  IF NEW.family_id IS DISTINCT FROM OLD.family_id OR NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Family membership and roles can only be changed through FamilyHub actions'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_membership ON profiles;
CREATE TRIGGER trg_guard_profile_membership
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_membership();

-- Members may edit family settings (name, home location) but not who created it or its code.
CREATE OR REPLACE FUNCTION public.guard_family_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF auth.uid() IS NULL OR current_setting('familyhub.privileged', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'The family creator and code cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_family_owner ON families;
CREATE TRIGGER trg_guard_family_owner
  BEFORE UPDATE ON families
  FOR EACH ROW EXECUTE FUNCTION public.guard_family_owner();

-- ============ HELPERS ============

CREATE OR REPLACE FUNCTION public.is_family_admin(p_family_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
     WHERE p.id = auth.uid() AND p.family_id = p_family_id
       AND (p.role = 'admin' OR EXISTS (SELECT 1 FROM families f WHERE f.id = p_family_id AND f.created_by = auth.uid()))
  );
$$;

-- ============ CREATE FAMILY ============

CREATE OR REPLACE FUNCTION public.create_family(
  p_name text,
  p_home_latitude double precision DEFAULT NULL,
  p_home_longitude double precision DEFAULT NULL
)
RETURNS families
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_family families;
  v_code text;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  i int;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;
  IF coalesce(trim(p_name), '') = '' THEN
    RAISE EXCEPTION 'Family name is required';
  END IF;

  LOOP
    v_code := '';
    FOR i IN 1..6 LOOP
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM families WHERE code = v_code);
  END LOOP;

  INSERT INTO families (name, code, created_by, home_latitude, home_longitude, home_address_name, home_radius_meters)
  VALUES (
    left(trim(p_name), 60), v_code, auth.uid(),
    p_home_latitude, p_home_longitude,
    CASE WHEN p_home_latitude IS NOT NULL THEN 'Family Home' END,
    CASE WHEN p_home_latitude IS NOT NULL THEN 200 END
  )
  RETURNING * INTO v_family;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET family_id = v_family.id, role = 'admin' WHERE id = auth.uid();
  PERFORM set_config('familyhub.privileged', 'off', true);

  RETURN v_family;
END;
$$;

-- ============ ROLES ============

CREATE OR REPLACE FUNCTION public.set_member_role(p_member_id uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_family_id uuid := get_my_family_id();
BEGIN
  IF p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'Role must be admin or member';
  END IF;
  IF v_family_id IS NULL OR NOT is_family_admin(v_family_id) THEN
    RAISE EXCEPTION 'Only family admins can change roles';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_member_id AND family_id = v_family_id) THEN
    RAISE EXCEPTION 'That person is not in your family';
  END IF;
  IF p_role = 'member' AND (
    SELECT count(*) FROM profiles WHERE family_id = v_family_id AND role = 'admin' AND id <> p_member_id
  ) = 0 THEN
    RAISE EXCEPTION 'A family needs at least one admin';
  END IF;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET role = p_role WHERE id = p_member_id;
  PERFORM set_config('familyhub.privileged', 'off', true);
END;
$$;

-- ============ RE-CREATE 012 FUNCTIONS WITH THE GUARD FLAG ============

CREATE OR REPLACE FUNCTION public.join_family_by_code(p_code text)
RETURNS families
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_family families;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO v_family FROM families WHERE upper(code) = upper(trim(p_code));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Family code "%" not found. Check the code and try again.', upper(trim(p_code));
  END IF;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET family_id = v_family.id, role = 'member' WHERE id = auth.uid();
  PERFORM set_config('familyhub.privileged', 'off', true);

  UPDATE family_invitations
     SET status = 'accepted', responded_at = now()
   WHERE family_id = v_family.id AND status = 'pending' AND lower(invited_email) = v_email;

  RETURN v_family;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_family_invitation(p_invitation_id uuid)
RETURNS families
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inv family_invitations;
  v_family families;
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  SELECT * INTO v_inv FROM family_invitations WHERE id = p_invitation_id;
  IF NOT FOUND OR lower(v_inv.invited_email) <> v_email THEN
    RAISE EXCEPTION 'Invitation not found';
  END IF;
  IF v_inv.status <> 'pending' THEN
    RAISE EXCEPTION 'This invitation is no longer active';
  END IF;

  SELECT * INTO v_family FROM families WHERE id = v_inv.family_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This family no longer exists';
  END IF;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET family_id = v_family.id, role = 'member' WHERE id = auth.uid();
  PERFORM set_config('familyhub.privileged', 'off', true);
  UPDATE family_invitations SET status = 'accepted', responded_at = now() WHERE id = v_inv.id;

  RETURN v_family;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_family()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_family_id uuid;
  v_remaining int;
BEGIN
  SELECT family_id INTO v_family_id FROM profiles WHERE id = auth.uid();
  IF v_family_id IS NULL THEN
    RETURN;
  END IF;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET family_id = NULL, role = 'member' WHERE id = auth.uid();

  SELECT count(*) INTO v_remaining FROM profiles WHERE family_id = v_family_id;
  IF v_remaining > 0 AND NOT EXISTS (
    SELECT 1 FROM profiles WHERE family_id = v_family_id AND role = 'admin'
  ) THEN
    UPDATE profiles SET role = 'admin'
     WHERE id = (SELECT id FROM profiles WHERE family_id = v_family_id ORDER BY created_at LIMIT 1);
  END IF;
  PERFORM set_config('familyhub.privileged', 'off', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_family_member(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_family_id uuid := get_my_family_id();
BEGIN
  IF v_family_id IS NULL THEN
    RAISE EXCEPTION 'You are not in a family';
  END IF;
  IF NOT is_family_admin(v_family_id) THEN
    RAISE EXCEPTION 'Only family admins can remove members';
  END IF;
  IF p_member_id = auth.uid() THEN
    RAISE EXCEPTION 'Use leave family to remove yourself';
  END IF;

  PERFORM set_config('familyhub.privileged', 'on', true);
  UPDATE profiles SET family_id = NULL, role = 'member'
   WHERE id = p_member_id AND family_id = v_family_id;
  PERFORM set_config('familyhub.privileged', 'off', true);
END;
$$;

REVOKE ALL ON FUNCTION public.create_family(text, double precision, double precision) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_member_role(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_family_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_family(text, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_role(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_family_admin(uuid) TO authenticated;
