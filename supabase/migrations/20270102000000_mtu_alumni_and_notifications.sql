-- Non-destructive, idempotent migration for MTU Alumni Space, Product Updates,
-- Notification Preferences, and Creator Alert Subscriptions.
-- Safe to run multiple times in Supabase SQL Editor.

-- 1. MTU Alumni Profiles (never auto-verified by graduation year)
CREATE TABLE IF NOT EXISTS public.mtu_alumni_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT 'Alumni Member',
  handle TEXT NOT NULL DEFAULT 'alumni',
  avatar_url TEXT,
  graduation_year INTEGER CHECK (graduation_year IS NULL OR (graduation_year >= 1950 AND graduation_year <= 2035)),
  department TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  role_title TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  open_to_mentorship BOOLEAN NOT NULL DEFAULT TRUE,
  show_in_directory BOOLEAN NOT NULL DEFAULT TRUE,
  show_company BOOLEAN NOT NULL DEFAULT TRUE,
  show_location BOOLEAN NOT NULL DEFAULT TRUE,
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'rejected')),
  verification_note TEXT,
  verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  alumni_role TEXT NOT NULL DEFAULT 'alumni_member'
    CHECK (alumni_role IN ('alumni_member', 'verified_alumni', 'alumni_moderator', 'alumni_admin', 'mtu_space_admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mtu_alumni_profiles ENABLE ROW LEVEL SECURITY;

-- Users can view profiles opted into the directory or their own profile
DROP POLICY IF EXISTS "alumni_profiles_select" ON public.mtu_alumni_profiles;
CREATE POLICY "alumni_profiles_select" ON public.mtu_alumni_profiles
  FOR SELECT USING (auth.uid() = user_id OR show_in_directory = TRUE);

-- Users can insert/update ONLY their own profile and CANNOT self-verify or elevate roles
DROP POLICY IF EXISTS "alumni_profiles_insert_self" ON public.mtu_alumni_profiles;
CREATE POLICY "alumni_profiles_insert_self" ON public.mtu_alumni_profiles
  FOR INSERT WITH CHECK (
    auth.uid() = user_id
    AND verification_status IN ('unverified', 'pending')
    AND alumni_role = 'alumni_member'
  );

DROP POLICY IF EXISTS "alumni_profiles_update_self" ON public.mtu_alumni_profiles;
CREATE POLICY "alumni_profiles_update_self" ON public.mtu_alumni_profiles
  FOR UPDATE USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    AND alumni_role = (SELECT p.alumni_role FROM public.mtu_alumni_profiles p WHERE p.user_id = auth.uid())
    AND (
      verification_status = (SELECT p.verification_status FROM public.mtu_alumni_profiles p WHERE p.user_id = auth.uid())
      OR (
        verification_status = 'pending'
        AND (SELECT p.verification_status FROM public.mtu_alumni_profiles p WHERE p.user_id = auth.uid()) <> 'verified'
      )
    )
  );

-- 2. MTU Alumni Discussions
CREATE TABLE IF NOT EXISTS public.mtu_alumni_discussions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General'
    CHECK (category IN ('General', 'Career', 'Campus Memories', 'Mentorship', 'Chapters')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  likes_count INTEGER NOT NULL DEFAULT 0,
  replies_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mtu_alumni_discussions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "alumni_discussions_read" ON public.mtu_alumni_discussions;
CREATE POLICY "alumni_discussions_read" ON public.mtu_alumni_discussions
  FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "alumni_discussions_insert" ON public.mtu_alumni_discussions;
CREATE POLICY "alumni_discussions_insert" ON public.mtu_alumni_discussions
  FOR INSERT WITH CHECK (auth.uid() = author_id);

DROP POLICY IF EXISTS "alumni_discussions_delete_self" ON public.mtu_alumni_discussions;
CREATE POLICY "alumni_discussions_delete_self" ON public.mtu_alumni_discussions
  FOR DELETE USING (auth.uid() = author_id);

-- 3. MTU Alumni Events & RSVPs
CREATE TABLE IF NOT EXISTS public.mtu_alumni_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'Networking'
    CHECK (event_type IN ('Reunion', 'Webinar', 'Networking', 'Homecoming')),
  host_name TEXT NOT NULL DEFAULT 'MTU Alumni Office',
  rsvp_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mtu_alumni_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "alumni_events_read" ON public.mtu_alumni_events;
CREATE POLICY "alumni_events_read" ON public.mtu_alumni_events
  FOR SELECT USING (auth.role() = 'authenticated');

CREATE TABLE IF NOT EXISTS public.mtu_alumni_event_rsvps (
  event_id UUID NOT NULL REFERENCES public.mtu_alumni_events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, user_id)
);

ALTER TABLE public.mtu_alumni_event_rsvps ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "alumni_rsvps_own" ON public.mtu_alumni_event_rsvps;
CREATE POLICY "alumni_rsvps_own" ON public.mtu_alumni_event_rsvps
  FOR ALL USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 4. MTU Alumni Opportunities (Jobs, Internships, Mentorship, Scholarships)
CREATE TABLE IF NOT EXISTS public.mtu_alumni_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'job'
    CHECK (kind IN ('job', 'internship', 'mentorship', 'scholarship')),
  title TEXT NOT NULL,
  organization TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  apply_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.mtu_alumni_opportunities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "alumni_opps_read" ON public.mtu_alumni_opportunities;
CREATE POLICY "alumni_opps_read" ON public.mtu_alumni_opportunities
  FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "alumni_opps_insert" ON public.mtu_alumni_opportunities;
CREATE POLICY "alumni_opps_insert" ON public.mtu_alumni_opportunities
  FOR INSERT WITH CHECK (auth.uid() = author_id);

-- 5. Product Updates ("What's New")
CREATE TABLE IF NOT EXISTS public.product_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'feature'
    CHECK (category IN ('feature', 'improvement', 'fix', 'community')),
  how_to_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  deep_link TEXT NOT NULL DEFAULT '/',
  cta_label TEXT NOT NULL DEFAULT 'Open',
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.product_updates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "product_updates_read" ON public.product_updates;
CREATE POLICY "product_updates_read" ON public.product_updates
  FOR SELECT USING (is_published = TRUE);

-- 6. Central Notification Preferences (server-backed optional sync)
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  prefs JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notif_prefs_own" ON public.notification_preferences;
CREATE POLICY "notif_prefs_own" ON public.notification_preferences
  FOR ALL USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 7. Creator Notification Subscriptions
CREATE TABLE IF NOT EXISTS public.creator_notification_subscriptions (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  creator_name TEXT NOT NULL DEFAULT '',
  muted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, channel_id)
);

ALTER TABLE public.creator_notification_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "creator_subs_own" ON public.creator_notification_subscriptions;
CREATE POLICY "creator_subs_own" ON public.creator_notification_subscriptions
  FOR ALL USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_mtu_alumni_profiles_dir ON public.mtu_alumni_profiles (show_in_directory, verification_status);
CREATE INDEX IF NOT EXISTS idx_mtu_alumni_discussions_created ON public.mtu_alumni_discussions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mtu_alumni_events_starts ON public.mtu_alumni_events (starts_at ASC);
CREATE INDEX IF NOT EXISTS idx_mtu_alumni_opps_created ON public.mtu_alumni_opportunities (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_product_updates_pub ON public.product_updates (is_published, published_at DESC);
