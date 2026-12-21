/*
# Chat media storage + realtime

- Creates the private `family-media` storage bucket used by chat photos and
  voice notes (it did not exist, so every upload failed).
  Files live under `<family_id>/...`; only members of that family can read
  them, members can upload into their own family's folder, and people can
  delete what they uploaded.
- Turns on realtime for the tables the app listens to (messages, tasks,
  members, family, SOS, ring alerts). Only expenses/budgets/invites had it.
- Index for loading a chat quickly, newest first.
- Messages must have text or media; a direct message must go to a member of
  the same family.
*/

-- ============ STORAGE ============

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'family-media', 'family-media', false, 15728640,
  ARRAY['image/jpeg','image/png','image/webp','image/gif','image/heic',
        'audio/webm','audio/mp4','audio/m4a','audio/x-m4a','audio/aac','audio/mpeg','audio/ogg','audio/wav']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "family media read" ON storage.objects;
CREATE POLICY "family media read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'family-media' AND (storage.foldername(name))[1] = get_my_family_id()::text);

DROP POLICY IF EXISTS "family media upload" ON storage.objects;
CREATE POLICY "family media upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'family-media' AND (storage.foldername(name))[1] = get_my_family_id()::text);

DROP POLICY IF EXISTS "family media delete own" ON storage.objects;
CREATE POLICY "family media delete own" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'family-media' AND owner_id = auth.uid()::text);

-- ============ MESSAGES ============

CREATE INDEX IF NOT EXISTS idx_messages_family_created
  ON messages (family_id, created_at DESC);

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_has_content;
ALTER TABLE messages ADD CONSTRAINT messages_has_content
  CHECK (coalesce(length(trim(text)), 0) > 0 OR media_url IS NOT NULL) NOT VALID;

DROP POLICY IF EXISTS insert_messages ON messages;
CREATE POLICY insert_messages ON messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND family_id = get_my_family_id()
    AND (
      recipient_id IS NULL
      OR EXISTS (SELECT 1 FROM profiles p WHERE p.id = recipient_id AND p.family_id = messages.family_id)
    )
  );

-- ============ REALTIME ============

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['messages','tasks','profiles','families','sos_alerts','ring_alerts'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- DELETE events need the old row's family_id for filtered subscriptions.
ALTER TABLE messages REPLICA IDENTITY FULL;
