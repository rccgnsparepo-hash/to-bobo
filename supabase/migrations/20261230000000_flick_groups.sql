-- =============================================================================
-- Flick Real Group Chats (Cloud-Synced + Realtime)
-- Run in Supabase SQL Editor or via `supabase db push` to enable persistent
-- multi-device group chats and offline message delivery for all group members.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.chat_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 64),
  avatar_emoji text NOT NULL DEFAULT '🔥',
  description text,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chat_group_members (
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_group_members_user_id
  ON public.chat_group_members (user_id);

CREATE TABLE IF NOT EXISTS public.group_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_group_messages_group_created
  ON public.group_messages (group_id, created_at ASC);

-- Helper: membership check without RLS recursion
CREATE OR REPLACE FUNCTION public.is_chat_group_member(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_group_members m
    WHERE m.group_id = p_group_id
      AND m.user_id = p_user_id
  );
$$;

CREATE OR REPLACE FUNCTION public.is_chat_group_admin(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_group_members m
    WHERE m.group_id = p_group_id
      AND m.user_id = p_user_id
      AND m.role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_chat_group_member(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_chat_group_member(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.is_chat_group_admin(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_chat_group_admin(uuid, uuid) TO authenticated;

-- Enable RLS
ALTER TABLE public.chat_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_messages ENABLE ROW LEVEL SECURITY;

-- chat_groups policies
DROP POLICY IF EXISTS "members read chat_groups" ON public.chat_groups;
CREATE POLICY "members read chat_groups"
  ON public.chat_groups FOR SELECT TO authenticated
  USING (
    created_by = auth.uid()
    OR public.is_chat_group_member(id, auth.uid())
  );

DROP POLICY IF EXISTS "users create chat_groups" ON public.chat_groups;
CREATE POLICY "users create chat_groups"
  ON public.chat_groups FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid());

DROP POLICY IF EXISTS "admins update chat_groups" ON public.chat_groups;
CREATE POLICY "admins update chat_groups"
  ON public.chat_groups FOR UPDATE TO authenticated
  USING (created_by = auth.uid() OR public.is_chat_group_admin(id, auth.uid()))
  WITH CHECK (created_by = auth.uid() OR public.is_chat_group_admin(id, auth.uid()));

DROP POLICY IF EXISTS "creator deletes chat_groups" ON public.chat_groups;
CREATE POLICY "creator deletes chat_groups"
  ON public.chat_groups FOR DELETE TO authenticated
  USING (created_by = auth.uid());

-- chat_group_members policies
DROP POLICY IF EXISTS "members read group_members" ON public.chat_group_members;
CREATE POLICY "members read group_members"
  ON public.chat_group_members FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_chat_group_member(group_id, auth.uid())
  );

DROP POLICY IF EXISTS "admins add group_members" ON public.chat_group_members;
CREATE POLICY "admins add group_members"
  ON public.chat_group_members FOR INSERT TO authenticated
  WITH CHECK (
    public.is_chat_group_admin(group_id, auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.chat_groups g
      WHERE g.id = group_id AND g.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "admins or self remove group_members" ON public.chat_group_members;
CREATE POLICY "admins or self remove group_members"
  ON public.chat_group_members FOR DELETE TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_chat_group_admin(group_id, auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.chat_groups g
      WHERE g.id = group_id AND g.created_by = auth.uid()
    )
  );

-- group_messages policies
DROP POLICY IF EXISTS "members read group_messages" ON public.group_messages;
CREATE POLICY "members read group_messages"
  ON public.group_messages FOR SELECT TO authenticated
  USING (public.is_chat_group_member(group_id, auth.uid()));

DROP POLICY IF EXISTS "members send group_messages" ON public.group_messages;
CREATE POLICY "members send group_messages"
  ON public.group_messages FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND public.is_chat_group_member(group_id, auth.uid())
  );

DROP POLICY IF EXISTS "senders delete own group_messages" ON public.group_messages;
CREATE POLICY "senders delete own group_messages"
  ON public.group_messages FOR DELETE TO authenticated
  USING (
    sender_id = auth.uid()
    OR public.is_chat_group_admin(group_id, auth.uid())
  );

-- Realtime publication
ALTER TABLE public.group_messages REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'group_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.group_messages;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_groups'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_groups;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_group_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_group_members;
  END IF;
END $$;
