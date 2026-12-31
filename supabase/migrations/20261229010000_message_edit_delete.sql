-- Flick Message Editing & Deletion (WhatsApp-style)
-- Idempotent migration: safe to re-run in Supabase SQL Editor.
--
-- Features:
-- 1. Edit message within 5 minutes of server-generated created_at (sender only).
-- 2. Delete for everyone within 5 minutes of server-generated created_at (sender only),
--    redacting text/media/reply preview and preserving the row UUID for sync/tombstones.
-- 3. Delete for myself at any time (per-user table `public.message_deletions`),
--    strictly isolated from other participants and persisted across sessions/devices.
-- 4. Server-authoritative time check via `public.get_server_time()`, SECURITY DEFINER RPCs,
--    and a BEFORE UPDATE trigger so local device clock tampering cannot bypass the 5-minute limit.

-- 1. Extend public.messages with edit / delete-for-everyone metadata
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_for_everyone_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_for_everyone_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_deleted_for_everyone
  ON public.messages (deleted_for_everyone_at)
  WHERE deleted_for_everyone_at IS NOT NULL;

-- Ensure UPDATE/DELETE broadcast full row payloads over Supabase Realtime
ALTER TABLE public.messages REPLICA IDENTITY FULL;

-- 2. Per-user hidden/deleted messages table ("Delete for myself")
CREATE TABLE IF NOT EXISTS public.message_deletions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_message_deletions_user_id
  ON public.message_deletions (user_id);

ALTER TABLE public.message_deletions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users read own message deletions" ON public.message_deletions;
DROP POLICY IF EXISTS "users insert own message deletions" ON public.message_deletions;
DROP POLICY IF EXISTS "users remove own message deletions" ON public.message_deletions;

CREATE POLICY "users read own message deletions"
  ON public.message_deletions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "users insert own message deletions"
  ON public.message_deletions FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.messages m
      WHERE m.id = message_id
        AND (m.sender_id = auth.uid() OR m.recipient_id = auth.uid())
    )
  );

CREATE POLICY "users remove own message deletions"
  ON public.message_deletions FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Add message_deletions to realtime publication if available
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.message_deletions;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

-- 3. Trigger enforcing sender ownership & strict 5-minute server-clock window
--    on ANY direct UPDATE to content/media/deletion columns (even if RPC is bypassed).
CREATE OR REPLACE FUNCTION public.enforce_message_mutation_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_content_changed boolean := (NEW.content IS DISTINCT FROM OLD.content);
  v_media_changed boolean := (
    NEW.media_url IS DISTINCT FROM OLD.media_url
    OR NEW.media_type IS DISTINCT FROM OLD.media_type
  );
  v_delete_changed boolean := (
    NEW.deleted_for_everyone_at IS DISTINCT FROM OLD.deleted_for_everyone_at
    OR NEW.deleted_for_everyone_by IS DISTINCT FROM OLD.deleted_for_everyone_by
  );
BEGIN
  -- Preserve immutable identity & server creation timestamp
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
     OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Message identity fields cannot be modified';
  END IF;

  -- Allow service-role / internal maintenance where auth.uid() is null
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- Read/delivery receipt updates remain allowed for participants without touching content
  IF NOT v_content_changed AND NOT v_media_changed AND NOT v_delete_changed THEN
    RETURN NEW;
  END IF;

  -- Once deleted for everyone, content and media cannot be restored or edited
  IF OLD.deleted_for_everyone_at IS NOT NULL THEN
    RAISE EXCEPTION 'This message was deleted and cannot be modified';
  END IF;

  -- Only the original sender may edit or delete for everyone
  IF v_uid IS DISTINCT FROM OLD.sender_id THEN
    RAISE EXCEPTION 'Only the sender can edit or delete this message for everyone';
  END IF;

  -- Enforce strict 5-minute server-authoritative window
  IF (now() - OLD.created_at) > interval '5 minutes' THEN
    RAISE EXCEPTION 'The 5-minute time limit for this action has expired';
  END IF;

  IF v_delete_changed AND NEW.deleted_for_everyone_at IS NOT NULL THEN
    NEW.content := NULL;
    NEW.media_url := NULL;
    NEW.media_type := NULL;
    NEW.reply_snippet := NULL;
    NEW.deleted_for_everyone_at := now();
    NEW.deleted_for_everyone_by := v_uid;
  ELSIF v_content_changed THEN
    NEW.edited_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_mutation_rules ON public.messages;
CREATE TRIGGER trg_enforce_message_mutation_rules
  BEFORE UPDATE ON public.messages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_message_mutation_rules();

-- 4. Server-authoritative clock RPC (prevents client clock tampering)
CREATE OR REPLACE FUNCTION public.get_server_time()
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT now();
$$;

GRANT EXECUTE ON FUNCTION public.get_server_time() TO authenticated, anon;

-- 5. Edit DM message RPC (sender only, <= 5 min from server created_at)
CREATE OR REPLACE FUNCTION public.edit_dm_message(
  p_message_id uuid,
  p_new_content text
)
RETURNS public.messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.messages;
  v_trimmed text := btrim(coalesce(p_new_content, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF v_trimmed = '' THEN
    RAISE EXCEPTION 'Message content cannot be empty';
  END IF;
  IF length(v_trimmed) > 5000 THEN
    RAISE EXCEPTION 'Message is too long';
  END IF;

  SELECT * INTO v_msg
  FROM public.messages
  WHERE id = p_message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found';
  END IF;

  IF v_msg.sender_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the sender can edit this message';
  END IF;

  IF v_msg.deleted_for_everyone_at IS NOT NULL THEN
    RAISE EXCEPTION 'This message was deleted and cannot be edited';
  END IF;

  IF (now() - v_msg.created_at) > interval '5 minutes' THEN
    RAISE EXCEPTION 'The 5-minute edit window has expired';
  END IF;

  UPDATE public.messages
  SET content = v_trimmed,
      edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN v_msg;
END;
$$;

GRANT EXECUTE ON FUNCTION public.edit_dm_message(uuid, text) TO authenticated;

-- 6. Delete DM message for everyone RPC (sender only, <= 5 min from server created_at)
CREATE OR REPLACE FUNCTION public.delete_dm_message_for_everyone(
  p_message_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.messages;
  v_prev_media_url text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_msg
  FROM public.messages
  WHERE id = p_message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Message not found';
  END IF;

  IF v_msg.sender_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the sender can delete this message for everyone';
  END IF;

  IF v_msg.deleted_for_everyone_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'message', to_jsonb(v_msg),
      'previous_media_url', NULL
    );
  END IF;

  IF (now() - v_msg.created_at) > interval '5 minutes' THEN
    RAISE EXCEPTION 'The 5-minute delete-for-everyone window has expired';
  END IF;

  v_prev_media_url := v_msg.media_url;

  UPDATE public.messages
  SET content = NULL,
      media_url = NULL,
      media_type = NULL,
      reply_snippet = NULL,
      deleted_for_everyone_at = now(),
      deleted_for_everyone_by = v_uid
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN jsonb_build_object(
    'message', to_jsonb(v_msg),
    'previous_media_url', v_prev_media_url
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_dm_message_for_everyone(uuid) TO authenticated;

-- 7. Delete DM message for myself RPC (any participant, no time limit)
CREATE OR REPLACE FUNCTION public.delete_dm_message_for_me(
  p_message_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.messages m
    WHERE m.id = p_message_id
      AND (m.sender_id = v_uid OR m.recipient_id = v_uid)
  ) INTO v_allowed;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Message not found or access denied';
  END IF;

  INSERT INTO public.message_deletions (user_id, message_id, deleted_at)
  VALUES (v_uid, p_message_id, now())
  ON CONFLICT (user_id, message_id) DO NOTHING;

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_dm_message_for_me(uuid) TO authenticated;

-- 8. Replace participant-wide DELETE policy with sender-only guard inside 5m
--    (actual redaction/deletion flows through the RPCs above while keeping RLS strictly enabled)
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "participants delete messages" ON public.messages;
CREATE POLICY "participants delete messages"
  ON public.messages FOR DELETE
  TO authenticated
  USING (
    auth.uid() = sender_id
    AND (now() - created_at) <= interval '5 minutes'
  );

-- Refresh API schema cache so RPCs are immediately discoverable
NOTIFY pgrst, 'reload schema';

