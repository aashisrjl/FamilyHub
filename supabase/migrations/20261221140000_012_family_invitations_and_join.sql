/*
# Optional families, invitations, secure join / leave

- Users can now use the app without a family (personal mode).
- family_invitations: invite someone by email; they see it in the app and get an email.
- join_family_by_code / accept_family_invitation / decline_family_invitation:
  SECURITY DEFINER functions so non-members never need to read the families table.
- leave_family / remove_family_member: leaving, and admins removing members
  (profiles RLS only lets users edit their own row, so admins need a function).
- Drops the hand-made "Allow authenticated users to select families" policy,
  which exposed every family's name and join code to any logged-in user.
*/

-- ============ INVITATIONS ============

CREATE TABLE IF NOT EXISTS family_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  family_name text NOT NULL,
  invited_email text NOT NULL,
  invited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  inviter_name text NOT NULL DEFAULT 'A family member',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_family_invitations_pending
  ON family_invitations (family_id, lower(invited_email))
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_family_invitations_email
  ON family_invitations (lower(invited_email), status);

ALTER TABLE family_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_invitations" ON family_invitations;
CREATE POLICY "select_invitations" ON family_invitations FOR SELECT
  TO authenticated USING (
    family_id = get_my_family_id()
    OR lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

DROP POLICY IF EXISTS "insert_invitations" ON family_invitations;
CREATE POLICY "insert_invitations" ON family_invitations FOR INSERT
  TO authenticated WITH CHECK (
    invited_by = auth.uid()
    AND family_id = get_my_family_id()
    AND status = 'pending'
  );

-- Family members may cancel their family's invites; accept/decline go through functions.
DROP POLICY IF EXISTS "update_invitations" ON family_invitations;
CREATE POLICY "update_invitations" ON family_invitations FOR UPDATE
  TO authenticated USING (family_id = get_my_family_id())
  WITH CHECK (family_id = get_my_family_id());

DROP POLICY IF EXISTS "delete_invitations" ON family_invitations;
CREATE POLICY "delete_invitations" ON family_invitations FOR DELETE
  TO authenticated USING (family_id = get_my_family_id());

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE family_invitations;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;
END $$;

-- ============ CLOSE THE OPEN FAMILIES POLICY ============

DROP POLICY IF EXISTS "Allow authenticated users to select families" ON families;

-- ============ FUNCTIONS ============

-- Join with a 6-character code.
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

  UPDATE profiles SET family_id = v_family.id, role = 'member' WHERE id = auth.uid();

  -- Any pending invitation to this family is now fulfilled.
  UPDATE family_invitations
     SET status = 'accepted', responded_at = now()
   WHERE family_id = v_family.id AND status = 'pending' AND lower(invited_email) = v_email;

  RETURN v_family;
END;
$$;

-- Accept an invitation sent to the signed-in user's email.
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

  UPDATE profiles SET family_id = v_family.id, role = 'member' WHERE id = auth.uid();
  UPDATE family_invitations SET status = 'accepted', responded_at = now() WHERE id = v_inv.id;
  -- Other pending invites for this user are left alone; they can decline them later.

  RETURN v_family;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_family_invitation(p_invitation_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE family_invitations
     SET status = 'declined', responded_at = now()
   WHERE id = p_invitation_id
     AND status = 'pending'
     AND lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''));
END;
$$;

-- Leave your current family.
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

  UPDATE profiles SET family_id = NULL, role = 'member' WHERE id = auth.uid();

  -- If no admin remains, promote the longest-standing member.
  SELECT count(*) INTO v_remaining FROM profiles WHERE family_id = v_family_id;
  IF v_remaining > 0 AND NOT EXISTS (
    SELECT 1 FROM profiles WHERE family_id = v_family_id AND role = 'admin'
  ) THEN
    UPDATE profiles SET role = 'admin'
     WHERE id = (SELECT id FROM profiles WHERE family_id = v_family_id ORDER BY created_at LIMIT 1);
  END IF;
END;
$$;

-- Admins remove a member from their family.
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
  IF NOT EXISTS (
    SELECT 1 FROM profiles p
     WHERE p.id = auth.uid() AND p.family_id = v_family_id
       AND (p.role = 'admin' OR EXISTS (SELECT 1 FROM families f WHERE f.id = v_family_id AND f.created_by = auth.uid()))
  ) THEN
    RAISE EXCEPTION 'Only family admins can remove members';
  END IF;
  IF p_member_id = auth.uid() THEN
    RAISE EXCEPTION 'Use leave family to remove yourself';
  END IF;

  UPDATE profiles SET family_id = NULL, role = 'member'
   WHERE id = p_member_id AND family_id = v_family_id;
END;
$$;

REVOKE ALL ON FUNCTION public.join_family_by_code(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_family_invitation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decline_family_invitation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.leave_family() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_family_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_family_by_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_family_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decline_family_invitation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_family() TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_family_member(uuid) TO authenticated;
