-- ==============================================================================
-- FLICK RLS & STORAGE POLICY FIX MIGRATION (IDEMPOTENT)
-- Run this in Supabase Dashboard -> SQL Editor if not auto-applied via CLI.
--
-- Fixes:
-- 1. storage.objects `dm-media` INSERT/UPDATE/DELETE policies failing on
--    Supabase Storage v2+ where `owner` is NULL (replaced by `owner_id` text).
-- 2. storage.objects `media` UPDATE policy missing explicit WITH CHECK clause
--    (breaks `upsert: true` for avatars, covers, and chat wallpapers).
-- 3. public.chat_settings UPDATE missing WITH CHECK + missing DELETE policy.
-- 4. public.user_settings UPDATE missing WITH CHECK.
-- 5. Ensures strict participant-only RLS on public.messages and actor/owner
--    RLS on public.notifications.
--
-- Security guarantees:
-- - RLS remains ENABLED on every table.
-- - NO public unrestricted writes.
-- - All operations remain strictly scoped to auth.uid() or DM participants.
-- ==============================================================================

-- 1. Ensure expected storage buckets exist
INSERT INTO storage.buckets (id, name, public)
VALUES ('media', 'media', true)
ON CONFLICT (id) DO UPDATE SET public = true;

INSERT INTO storage.buckets (id, name, public)
VALUES ('dm-media', 'dm-media', false)
ON CONFLICT (id) DO NOTHING;

-- 2. Storage policies for public `media` bucket (avatars, covers, posts, stories, chat wallpapers)
DROP POLICY IF EXISTS "media public read" ON storage.objects;
DROP POLICY IF EXISTS "media readable" ON storage.objects;
DROP POLICY IF EXISTS "signed in users can read media" ON storage.objects;
DROP POLICY IF EXISTS "media read by authenticated" ON storage.objects;
DROP POLICY IF EXISTS "users can list own media folder" ON storage.objects;
DROP POLICY IF EXISTS "auth upload media" ON storage.objects;
DROP POLICY IF EXISTS "avatar uploads own folder" ON storage.objects;
DROP POLICY IF EXISTS "avatar updates own folder" ON storage.objects;
DROP POLICY IF EXISTS "auth update own media" ON storage.objects;
DROP POLICY IF EXISTS "auth delete own media" ON storage.objects;
DROP POLICY IF EXISTS "media owner insert" ON storage.objects;
DROP POLICY IF EXISTS "media owner update" ON storage.objects;
DROP POLICY IF EXISTS "media owner delete" ON storage.objects;

CREATE POLICY "media public read"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'media');

CREATE POLICY "media owner insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'media'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "media owner update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'media'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'media'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "media owner delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'media'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- 3. Storage policies for private `dm-media` bucket (Storage v1 & v2+ compatible)
DROP POLICY IF EXISTS "dm media participants read" ON storage.objects;
DROP POLICY IF EXISTS "dm media participants insert" ON storage.objects;
DROP POLICY IF EXISTS "dm media participants update" ON storage.objects;
DROP POLICY IF EXISTS "dm media owner delete" ON storage.objects;

CREATE POLICY "dm media participants read"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'dm-media'
    AND auth.uid()::text = ANY(string_to_array((storage.foldername(name))[1], '__'))
  );

CREATE POLICY "dm media participants insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'dm-media'
    AND auth.uid()::text = ANY(string_to_array((storage.foldername(name))[1], '__'))
    AND (owner IS NULL OR owner = auth.uid())
    AND (owner_id IS NULL OR owner_id = auth.uid()::text)
  );

CREATE POLICY "dm media participants update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'dm-media'
    AND (owner = auth.uid() OR owner_id = auth.uid()::text)
  )
  WITH CHECK (
    bucket_id = 'dm-media'
    AND auth.uid()::text = ANY(string_to_array((storage.foldername(name))[1], '__'))
    AND (owner IS NULL OR owner = auth.uid())
    AND (owner_id IS NULL OR owner_id = auth.uid()::text)
  );

CREATE POLICY "dm media owner delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'dm-media'
    AND (owner = auth.uid() OR owner_id = auth.uid()::text)
  );

-- 4. `public.chat_settings` (wallpapers, font, disappearing timer per owner/peer pair)
ALTER TABLE public.chat_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "chat settings own read" ON public.chat_settings;
DROP POLICY IF EXISTS "chat settings own write" ON public.chat_settings;
DROP POLICY IF EXISTS "chat settings own update" ON public.chat_settings;
DROP POLICY IF EXISTS "chat settings own delete" ON public.chat_settings;

CREATE POLICY "chat settings own read"
  ON public.chat_settings FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_id);

CREATE POLICY "chat settings own write"
  ON public.chat_settings FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id);

CREATE POLICY "chat settings own update"
  ON public.chat_settings FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

CREATE POLICY "chat settings own delete"
  ON public.chat_settings FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_id);

-- 5. `public.user_settings` (add explicit WITH CHECK on UPDATE)
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users upsert own settings ins" ON public.user_settings;
DROP POLICY IF EXISTS "users upsert own settings upd" ON public.user_settings;

CREATE POLICY "users upsert own settings ins"
  ON public.user_settings FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "users upsert own settings upd"
  ON public.user_settings FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 6. `public.messages` (strict participant-only access; sender-only INSERT)
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "messages readable by participants" ON public.messages;
DROP POLICY IF EXISTS "users send messages" ON public.messages;
DROP POLICY IF EXISTS "participants update message status" ON public.messages;
DROP POLICY IF EXISTS "participants delete messages" ON public.messages;

CREATE POLICY "messages readable by participants"
  ON public.messages FOR SELECT
  TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

CREATE POLICY "users send messages"
  ON public.messages FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = sender_id);

CREATE POLICY "participants update message status"
  ON public.messages FOR UPDATE
  TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = recipient_id)
  WITH CHECK (auth.uid() = sender_id OR auth.uid() = recipient_id);

CREATE POLICY "participants delete messages"
  ON public.messages FOR DELETE
  TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

-- 7. `public.notifications` (strict actor/recipient INSERT; owner-only READ/UPDATE/DELETE)
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "any authed insert notifications" ON public.notifications;
DROP POLICY IF EXISTS "users insert notifications as actor" ON public.notifications;

CREATE POLICY "users insert notifications as actor"
  ON public.notifications FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = actor_id OR auth.uid() = user_id);
