-- =============================================================================
-- FLICK COMPLETE GROUP MESSAGING ARCHITECTURE (IDEMPOTENT MIGRATION)
-- Run this in Supabase Dashboard -> SQL Editor (or `supabase db push`).
--
-- Entities created:
--   1. public.groups                    (permanent group records, settings, owner)
--   2. public.group_members             (owner/admin/member roles, active/left/removed status, joined_at, last_read_at)
--   3. public.group_messages            (text/media/voice/reply/forward/system, client_id dedupe, edit/delete)
--   4. public.group_message_reactions   (per-user emoji reactions)
--   5. public.group_message_receipts    (delivered_at & read_at per member)
--   6. public.group_message_attachments (structured multi-file metadata)
--   7. public.group_message_hidden      ("Delete for myself" per user)
--   8. storage.buckets / storage.objects policies for private `group-media` bucket
--   9. Atomic SECURITY DEFINER RPCs with strict backend role & permission enforcement
--  10. Supabase Realtime publication for instant cross-device synchronization
-- =============================================================================

-- 1. public.groups
CREATE TABLE IF NOT EXISTS public.groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 64),
  avatar_emoji text NOT NULL DEFAULT '🔥',
  avatar_url text,
  description text CHECK (description IS NULL OR char_length(description) <= 280),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  allow_member_add boolean NOT NULL DEFAULT false,
  allow_member_edit_info boolean NOT NULL DEFAULT false,
  allow_member_send boolean NOT NULL DEFAULT true,
  allow_new_member_history boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_groups_owner_id ON public.groups (owner_id);
CREATE INDEX IF NOT EXISTS idx_groups_updated_at ON public.groups (updated_at DESC);

-- 2. public.group_members
CREATE TABLE IF NOT EXISTS public.group_members (
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left', 'removed')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  left_at timestamptz,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  muted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_members_user_active
  ON public.group_members (user_id, status);
CREATE INDEX IF NOT EXISTS idx_group_members_group_status
  ON public.group_members (group_id, status);

-- 3. public.group_messages
CREATE TABLE IF NOT EXISTS public.group_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_id text,
  content text CHECK (content IS NULL OR char_length(content) <= 8000),
  media_url text,
  media_type text CHECK (media_type IS NULL OR media_type IN ('image', 'video', 'audio', 'file')),
  reply_to_id uuid REFERENCES public.group_messages(id) ON DELETE SET NULL,
  reply_snippet text CHECK (reply_snippet IS NULL OR char_length(reply_snippet) <= 200),
  forwarded_from_id uuid,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  deleted_for_everyone_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_group_messages_client_id_unique
  ON public.group_messages (group_id, client_id)
  WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_group_messages_group_created
  ON public.group_messages (group_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_group_messages_sender_id
  ON public.group_messages (sender_id);

-- 4. public.group_message_reactions
CREATE TABLE IF NOT EXISTS public.group_message_reactions (
  message_id uuid NOT NULL REFERENCES public.group_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji text NOT NULL CHECK (char_length(trim(emoji)) BETWEEN 1 AND 16),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_group_reactions_message_id
  ON public.group_message_reactions (message_id);

-- 5. public.group_message_receipts
CREATE TABLE IF NOT EXISTS public.group_message_receipts (
  message_id uuid NOT NULL REFERENCES public.group_messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_receipts_message_id
  ON public.group_message_receipts (message_id);
CREATE INDEX IF NOT EXISTS idx_group_receipts_user_id
  ON public.group_message_receipts (user_id);

-- 6. public.group_message_attachments
CREATE TABLE IF NOT EXISTS public.group_message_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.group_messages(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  uploader_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  mime_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes >= 0),
  media_type text NOT NULL CHECK (media_type IN ('image', 'video', 'audio', 'file')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_attachments_message_id
  ON public.group_message_attachments (message_id);
CREATE INDEX IF NOT EXISTS idx_group_attachments_group_id
  ON public.group_message_attachments (group_id);

-- 7. public.group_message_hidden ("Delete for myself")
CREATE TABLE IF NOT EXISTS public.group_message_hidden (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.group_messages(id) ON DELETE CASCADE,
  hidden_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);

-- =============================================================================
-- SECURITY DEFINER HELPER FUNCTIONS (prevent RLS recursion & enforce roles)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_active_group_member(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = p_user_id
      AND gm.status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.get_active_group_role(p_group_id uuid, p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT gm.role
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id
    AND gm.user_id = p_user_id
    AND gm.status = 'active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.can_read_group_message(p_message_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.group_messages m
    JOIN public.groups g ON g.id = m.group_id
    JOIN public.group_members gm ON gm.group_id = m.group_id AND gm.user_id = p_user_id
    WHERE m.id = p_message_id
      AND gm.status = 'active'
      AND (g.allow_new_member_history = true OR m.created_at >= gm.joined_at)
  );
$$;

REVOKE ALL ON FUNCTION public.is_active_group_member(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_group_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_active_group_role(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_group_role(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.can_read_group_message(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_read_group_message(uuid, uuid) TO authenticated;

-- Trigger: keep groups.updated_at fresh whenever a message arrives
CREATE OR REPLACE FUNCTION public.touch_group_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.groups SET updated_at = now() WHERE id = NEW.group_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_group_message_touch_group ON public.group_messages;
CREATE TRIGGER trg_group_message_touch_group
  AFTER INSERT ON public.group_messages
  FOR EACH ROW EXECUTE FUNCTION public.touch_group_updated_at();

-- =============================================================================
-- ROW LEVEL SECURITY POLICIES
-- =============================================================================

ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_message_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_message_hidden ENABLE ROW LEVEL SECURITY;

-- groups
DROP POLICY IF EXISTS "active members read groups" ON public.groups;
CREATE POLICY "active members read groups"
  ON public.groups FOR SELECT TO authenticated
  USING (public.is_active_group_member(id, auth.uid()) OR owner_id = auth.uid());

DROP POLICY IF EXISTS "users create groups" ON public.groups;
CREATE POLICY "users create groups"
  ON public.groups FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "authorized update groups" ON public.groups;
CREATE POLICY "authorized update groups"
  ON public.groups FOR UPDATE TO authenticated
  USING (
    owner_id = auth.uid()
    OR public.get_active_group_role(id, auth.uid()) = 'admin'
    OR (allow_member_edit_info = true AND public.is_active_group_member(id, auth.uid()))
  )
  WITH CHECK (
    owner_id = auth.uid()
    OR public.get_active_group_role(id, auth.uid()) = 'admin'
    OR (allow_member_edit_info = true AND public.is_active_group_member(id, auth.uid()))
  );

DROP POLICY IF EXISTS "owner deletes groups" ON public.groups;
CREATE POLICY "owner deletes groups"
  ON public.groups FOR DELETE TO authenticated
  USING (owner_id = auth.uid());

-- group_members
DROP POLICY IF EXISTS "members read group_members" ON public.group_members;
CREATE POLICY "members read group_members"
  ON public.group_members FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_active_group_member(group_id, auth.uid())
  );

DROP POLICY IF EXISTS "authorized add group_members" ON public.group_members;
CREATE POLICY "authorized add group_members"
  ON public.group_members FOR INSERT TO authenticated
  WITH CHECK (
    (
      role = 'member'
      AND status = 'active'
      AND (
        public.get_active_group_role(group_id, auth.uid()) IN ('owner', 'admin')
        OR EXISTS (
          SELECT 1 FROM public.groups g
          WHERE g.id = group_id
            AND g.allow_member_add = true
            AND public.is_active_group_member(group_id, auth.uid())
        )
      )
    )
    OR (
      user_id = auth.uid()
      AND role = 'owner'
      AND EXISTS (SELECT 1 FROM public.groups g WHERE g.id = group_id AND g.owner_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "self updates read state or owner updates role" ON public.group_members;
CREATE POLICY "self updates read state or owner updates role"
  ON public.group_members FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    OR public.get_active_group_role(group_id, auth.uid()) IN ('owner', 'admin')
  )
  WITH CHECK (
    (
      user_id = auth.uid()
      AND role = public.get_active_group_role(group_id, auth.uid())
    )
    OR public.get_active_group_role(group_id, auth.uid()) = 'owner'
    OR (
      public.get_active_group_role(group_id, auth.uid()) = 'admin'
      AND role = 'member'
      AND status IN ('active', 'removed')
    )
  );

-- group_messages (strict active membership + joined_at history respect!)
DROP POLICY IF EXISTS "active members read group_messages" ON public.group_messages;
CREATE POLICY "active members read group_messages"
  ON public.group_messages FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id
      WHERE gm.group_id = group_messages.group_id
        AND gm.user_id = auth.uid()
        AND gm.status = 'active'
        AND (g.allow_new_member_history = true OR group_messages.created_at >= gm.joined_at)
    )
  );

DROP POLICY IF EXISTS "active members insert group_messages" ON public.group_messages;
CREATE POLICY "active members insert group_messages"
  ON public.group_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND public.is_active_group_member(group_id, auth.uid())
    AND (
      public.get_active_group_role(group_id, auth.uid()) IN ('owner', 'admin')
      OR EXISTS (
        SELECT 1 FROM public.groups g
        WHERE g.id = group_id AND g.allow_member_send = true
      )
    )
  );

DROP POLICY IF EXISTS "sender edits or authorized deletes group_messages" ON public.group_messages;
CREATE POLICY "sender edits or authorized deletes group_messages"
  ON public.group_messages FOR UPDATE TO authenticated
  USING (
    sender_id = auth.uid()
    OR public.get_active_group_role(group_id, auth.uid()) IN ('owner', 'admin')
  )
  WITH CHECK (
    public.is_active_group_member(group_id, auth.uid())
  );

-- group_message_reactions
DROP POLICY IF EXISTS "members read group reactions" ON public.group_message_reactions;
CREATE POLICY "members read group reactions"
  ON public.group_message_reactions FOR SELECT TO authenticated
  USING (public.can_read_group_message(message_id, auth.uid()));

DROP POLICY IF EXISTS "members add own group reaction" ON public.group_message_reactions;
CREATE POLICY "members add own group reaction"
  ON public.group_message_reactions FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.can_read_group_message(message_id, auth.uid()));

DROP POLICY IF EXISTS "members remove own group reaction" ON public.group_message_reactions;
CREATE POLICY "members remove own group reaction"
  ON public.group_message_reactions FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- group_message_receipts
DROP POLICY IF EXISTS "members read group receipts" ON public.group_message_receipts;
CREATE POLICY "members read group receipts"
  ON public.group_message_receipts FOR SELECT TO authenticated
  USING (public.can_read_group_message(message_id, auth.uid()));

DROP POLICY IF EXISTS "members insert own receipt" ON public.group_message_receipts;
CREATE POLICY "members insert own receipt"
  ON public.group_message_receipts FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.can_read_group_message(message_id, auth.uid()));

DROP POLICY IF EXISTS "members update own receipt" ON public.group_message_receipts;
CREATE POLICY "members update own receipt"
  ON public.group_message_receipts FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- group_message_attachments
DROP POLICY IF EXISTS "members read group attachments" ON public.group_message_attachments;
CREATE POLICY "members read group attachments"
  ON public.group_message_attachments FOR SELECT TO authenticated
  USING (public.is_active_group_member(group_id, auth.uid()));

DROP POLICY IF EXISTS "members insert own group attachments" ON public.group_message_attachments;
CREATE POLICY "members insert own group attachments"
  ON public.group_message_attachments FOR INSERT TO authenticated
  WITH CHECK (uploader_id = auth.uid() AND public.is_active_group_member(group_id, auth.uid()));

-- group_message_hidden ("Delete for myself")
DROP POLICY IF EXISTS "users manage own hidden group messages" ON public.group_message_hidden;
CREATE POLICY "users manage own hidden group messages"
  ON public.group_message_hidden FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- =============================================================================
-- ATOMIC BACKEND RPCS (server-side validation, role enforcement, transactions)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.create_group_with_members(
  p_name text,
  p_avatar_emoji text DEFAULT '🔥',
  p_avatar_url text DEFAULT NULL,
  p_description text DEFAULT NULL,
  p_member_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS public.groups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_group public.groups;
  v_clean_name text := trim(coalesce(p_name, ''));
  v_member uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF char_length(v_clean_name) < 1 OR char_length(v_clean_name) > 64 THEN
    RAISE EXCEPTION 'Group name must be between 1 and 64 characters';
  END IF;

  INSERT INTO public.groups (name, avatar_emoji, avatar_url, description, owner_id)
  VALUES (v_clean_name, coalesce(nullif(trim(p_avatar_emoji), ''), '🔥'), p_avatar_url, p_description, v_uid)
  RETURNING * INTO v_group;

  -- Add creator as group owner
  INSERT INTO public.group_members (group_id, user_id, role, status, joined_at, last_read_at)
  VALUES (v_group.id, v_uid, 'owner', 'active', now(), now());

  -- Add all valid selected participants atomically
  IF p_member_ids IS NOT NULL THEN
    FOREACH v_member IN ARRAY p_member_ids LOOP
      IF v_member IS NOT NULL AND v_member <> v_uid THEN
        INSERT INTO public.group_members (group_id, user_id, role, status, joined_at, last_read_at)
        SELECT v_group.id, p.id, 'member', 'active', now(), now()
        FROM public.profiles p
        WHERE p.id = v_member
        ON CONFLICT (group_id, user_id) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  -- Initialize group message history with a clean system message
  INSERT INTO public.group_messages (group_id, sender_id, content, is_system)
  VALUES (v_group.id, v_uid, 'created group "' || v_group.name || '"', true);

  RETURN v_group;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_group_members(
  p_group_id uuid,
  p_user_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := public.get_active_group_role(p_group_id, v_uid);
  v_allow_add boolean := false;
  v_target uuid;
  v_added integer := 0;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Not an active member of this group';
  END IF;

  SELECT allow_member_add INTO v_allow_add FROM public.groups WHERE id = p_group_id;
  IF v_role NOT IN ('owner', 'admin') AND NOT coalesce(v_allow_add, false) THEN
    RAISE EXCEPTION 'You do not have permission to add members';
  END IF;

  FOREACH v_target IN ARRAY coalesce(p_user_ids, ARRAY[]::uuid[]) LOOP
    IF v_target IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_target) THEN
      INSERT INTO public.group_members (group_id, user_id, role, status, joined_at, left_at, last_read_at)
      VALUES (p_group_id, v_target, 'member', 'active', now(), NULL, now())
      ON CONFLICT (group_id, user_id) DO UPDATE
        SET status = 'active',
            role = CASE WHEN group_members.status = 'active' THEN group_members.role ELSE 'member' END,
            joined_at = CASE WHEN group_members.status = 'active' THEN group_members.joined_at ELSE now() END,
            left_at = NULL
        WHERE group_members.status <> 'active';
      IF FOUND THEN v_added := v_added + 1; END IF;
    END IF;
  END LOOP;

  RETURN v_added;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_group_member(
  p_group_id uuid,
  p_target_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_caller_role text := public.get_active_group_role(p_group_id, v_uid);
  v_target_role text := public.get_active_group_role(p_group_id, p_target_user_id);
BEGIN
  IF v_uid IS NULL OR v_caller_role IS NULL THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF v_target_role IS NULL THEN
    RETURN;
  END IF;
  IF p_target_user_id = v_uid THEN
    RAISE EXCEPTION 'Use leave_group to leave the group';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Group owner cannot be removed';
  END IF;
  IF v_caller_role = 'member' THEN
    RAISE EXCEPTION 'Only owner or admins can remove members';
  END IF;
  IF v_caller_role = 'admin' AND v_target_role = 'admin' THEN
    RAISE EXCEPTION 'Admins cannot remove other admins';
  END IF;

  UPDATE public.group_members
  SET status = 'removed', left_at = now(), role = 'member'
  WHERE group_id = p_group_id AND user_id = p_target_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_group_member_role(
  p_group_id uuid,
  p_target_user_id uuid,
  p_role text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_caller_role text := public.get_active_group_role(p_group_id, v_uid);
BEGIN
  IF v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'Only the group owner can promote or demote admins';
  END IF;
  IF p_role NOT IN ('admin', 'member') THEN
    RAISE EXCEPTION 'Role must be admin or member';
  END IF;
  IF p_target_user_id = v_uid THEN
    RAISE EXCEPTION 'Owner role cannot be changed here';
  END IF;

  UPDATE public.group_members
  SET role = p_role
  WHERE group_id = p_group_id
    AND user_id = p_target_user_id
    AND status = 'active';
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_group(p_group_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := public.get_active_group_role(p_group_id, v_uid);
  v_successor uuid;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.group_members
  SET status = 'left', left_at = now(), role = 'member'
  WHERE group_id = p_group_id AND user_id = v_uid;

  IF v_role = 'owner' THEN
    SELECT user_id INTO v_successor
    FROM public.group_members
    WHERE group_id = p_group_id AND status = 'active'
    ORDER BY (CASE WHEN role = 'admin' THEN 0 ELSE 1 END), joined_at ASC
    LIMIT 1;

    IF v_successor IS NOT NULL THEN
      UPDATE public.group_members SET role = 'owner' WHERE group_id = p_group_id AND user_id = v_successor;
      UPDATE public.groups SET owner_id = v_successor WHERE id = p_group_id;
    END IF;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.edit_group_message(
  p_message_id uuid,
  p_content text
)
RETURNS public.group_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.group_messages;
  v_clean text := trim(coalesce(p_content, ''));
BEGIN
  SELECT * INTO v_msg FROM public.group_messages WHERE id = p_message_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message not found'; END IF;
  IF v_msg.sender_id <> v_uid THEN RAISE EXCEPTION 'Only sender can edit this message'; END IF;
  IF NOT public.is_active_group_member(v_msg.group_id, v_uid) THEN RAISE EXCEPTION 'Not an active member'; END IF;
  IF v_msg.deleted_for_everyone_at IS NOT NULL THEN RAISE EXCEPTION 'Deleted messages cannot be edited'; END IF;
  IF v_msg.created_at < now() - interval '5 minutes' THEN RAISE EXCEPTION 'Edit window (5 minutes) has expired'; END IF;
  IF char_length(v_clean) < 1 THEN RAISE EXCEPTION 'Message cannot be empty'; END IF;

  UPDATE public.group_messages
  SET content = v_clean, edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN v_msg;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_group_message_for_everyone(p_message_id uuid)
RETURNS public.group_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg public.group_messages;
  v_role text;
BEGIN
  SELECT * INTO v_msg FROM public.group_messages WHERE id = p_message_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Message not found'; END IF;
  v_role := public.get_active_group_role(v_msg.group_id, v_uid);
  IF v_role IS NULL THEN RAISE EXCEPTION 'Not authorized'; END IF;

  IF v_role NOT IN ('owner', 'admin') THEN
    IF v_msg.sender_id <> v_uid THEN RAISE EXCEPTION 'Only sender or admin can delete for everyone'; END IF;
    IF v_msg.created_at < now() - interval '5 minutes' THEN RAISE EXCEPTION 'Delete-for-everyone window (5 minutes) has expired'; END IF;
  END IF;

  UPDATE public.group_messages
  SET content = NULL,
      media_url = NULL,
      media_type = NULL,
      reply_snippet = NULL,
      deleted_for_everyone_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_msg;

  RETURN v_msg;
END;
$$;

REVOKE ALL ON FUNCTION public.create_group_with_members(text, text, text, text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_group_with_members(text, text, text, text, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.add_group_members(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_group_members(uuid, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.remove_group_member(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_group_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_group_member_role(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_group_member_role(uuid, uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.leave_group(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.leave_group(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.edit_group_message(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.edit_group_message(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.delete_group_message_for_everyone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_group_message_for_everyone(uuid) TO authenticated;

-- =============================================================================
-- PRIVATE `group-media` STORAGE BUCKET (Storage v1 & v2+ compatible)
-- Path convention: {group_id}/{random}-{filename}
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('group-media', 'group-media', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "group media members read" ON storage.objects;
DROP POLICY IF EXISTS "group media members insert" ON storage.objects;
DROP POLICY IF EXISTS "group media owner delete" ON storage.objects;

CREATE POLICY "group media members read"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'group-media'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_active_group_member(((storage.foldername(name))[1])::uuid, auth.uid())
  );

CREATE POLICY "group media members insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'group-media'
    AND (storage.foldername(name))[1] ~* '^[0-9a-f-]{36}$'
    AND public.is_active_group_member(((storage.foldername(name))[1])::uuid, auth.uid())
    AND (owner IS NULL OR owner = auth.uid())
    AND (owner_id IS NULL OR owner_id = auth.uid()::text)
  );

CREATE POLICY "group media owner delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'group-media'
    AND (owner = auth.uid() OR owner_id = auth.uid()::text)
  );

-- =============================================================================
-- SUPABASE REALTIME PUBLICATION
-- =============================================================================

ALTER TABLE public.group_messages REPLICA IDENTITY FULL;
ALTER TABLE public.group_members REPLICA IDENTITY FULL;
ALTER TABLE public.group_message_reactions REPLICA IDENTITY FULL;
ALTER TABLE public.group_message_receipts REPLICA IDENTITY FULL;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'groups',
    'group_members',
    'group_messages',
    'group_message_reactions',
    'group_message_receipts',
    'group_message_attachments'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;
