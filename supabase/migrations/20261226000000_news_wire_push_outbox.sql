-- ==============================================================================
-- FLICK: NEWS WIRE DURABLE PUSH OUTBOX & MULTI-DEVICE REGISTRY
-- Backward-compatible migration (never modifies or drops existing tables).
-- ==============================================================================

-- 1. Authoritative News Wire items table (source of truth for deep links)
CREATE TABLE IF NOT EXISTS public.news_wire_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT,
  url TEXT,
  source TEXT NOT NULL DEFAULT 'Flick News Wire',
  category TEXT NOT NULL DEFAULT 'world',
  image_url TEXT,
  audience TEXT NOT NULL DEFAULT 'subscribed',
  published_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS news_wire_items_published_at_idx
  ON public.news_wire_items (published_at DESC);

ALTER TABLE public.news_wire_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'news_wire_items' AND policyname = 'Authenticated users can read news wire items'
  ) THEN
    CREATE POLICY "Authenticated users can read news wire items"
      ON public.news_wire_items FOR SELECT
      TO authenticated, anon
      USING (true);
  END IF;
END $$;


-- 2. Durable Notification Outbox (server-owned dispatch queue)
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (
    category IN (
      'NEWS_WIRE',
      'DIRECT_MESSAGE',
      'GROUP_MESSAGE',
      'STORY_REPLY',
      'STORY_REACTION',
      'LIKE',
      'COMMENT',
      'MENTION',
      'FRIEND_REQUEST',
      'TYPING',
      'CALL',
      'SYSTEM'
    )
  ),
  source_record_id TEXT NOT NULL,
  audience_ref TEXT NOT NULL DEFAULT 'subscribed',
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'PROCESSING', 'ACCEPTED', 'RETRY', 'FAILED', 'CANCELLED')
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  provider_message_id TEXT,
  locked_at TIMESTAMPTZ,
  locked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notification_outbox_due_idx
  ON public.notification_outbox (status, next_retry_at)
  WHERE status IN ('PENDING', 'RETRY', 'PROCESSING');

CREATE INDEX IF NOT EXISTS notification_outbox_category_idx
  ON public.notification_outbox (category, created_at DESC);

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
-- No anon/authenticated policies: strictly server-side (service_role) access only.


-- 3. Multi-Device Push Registration Table (supplements existing push_subscriptions)
CREATE TABLE IF NOT EXISTS public.notification_device_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  onesignal_subscription_id TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  installation_id TEXT,
  permission_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
    permission_status IN ('granted', 'denied', 'default', 'unknown')
  ),
  subscription_status TEXT NOT NULL DEFAULT 'active' CHECK (
    subscription_status IN ('active', 'unsubscribed', 'invalid', 'logged_out')
  ),
  user_agent TEXT,
  last_registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notification_device_reg_user_idx
  ON public.notification_device_registrations (user_id, subscription_status);

ALTER TABLE public.notification_device_registrations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'notification_device_registrations' AND policyname = 'Users manage own device registrations'
  ) THEN
    CREATE POLICY "Users manage own device registrations"
      ON public.notification_device_registrations FOR ALL
      TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;


-- 4. Atomic job claim RPC with stale-lock recovery (crashed worker safety)
CREATE OR REPLACE FUNCTION public.claim_notification_outbox_jobs(
  p_limit INTEGER DEFAULT 10,
  p_worker_id TEXT DEFAULT 'edge-worker'
)
RETURNS SETOF public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Recover jobs orphaned in PROCESSING for more than 5 minutes
  UPDATE public.notification_outbox
     SET status = 'RETRY',
         locked_at = NULL,
         locked_by = NULL,
         next_retry_at = NOW(),
         updated_at = NOW()
   WHERE status = 'PROCESSING'
     AND locked_at < NOW() - INTERVAL '5 minutes';

  RETURN QUERY
  WITH due AS (
    SELECT event_id
      FROM public.notification_outbox
     WHERE category = 'NEWS_WIRE'
       AND (
         (status IN ('PENDING', 'RETRY') AND next_retry_at <= NOW())
       )
     ORDER BY next_retry_at ASC, created_at ASC
     LIMIT GREATEST(1, LEAST(p_limit, 50))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.notification_outbox o
     SET status = 'PROCESSING',
         attempt_count = o.attempt_count + 1,
         locked_at = NOW(),
         locked_by = p_worker_id,
         updated_at = NOW()
    FROM due
   WHERE o.event_id = due.event_id
  RETURNING o.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_notification_outbox_jobs(INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox_jobs(INTEGER, TEXT) TO service_role;


-- 5. Safe index on existing reply reference column for fast thread jumps
CREATE INDEX IF NOT EXISTS messages_reply_to_id_idx
  ON public.messages (reply_to_id)
  WHERE reply_to_id IS NOT NULL;


-- Optional expired-job cleanup helper (call periodically from cron)
CREATE OR REPLACE FUNCTION public.cleanup_old_notification_outbox(p_retention_days INTEGER DEFAULT 30)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.notification_outbox
   WHERE status IN ('ACCEPTED', 'CANCELLED', 'FAILED')
     AND updated_at < NOW() - make_interval(days => GREATEST(7, p_retention_days));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_notification_outbox(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_notification_outbox(INTEGER) TO service_role;
