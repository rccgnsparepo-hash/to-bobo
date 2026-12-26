-- Cleanup script: Remove users inactive for more than 90 days (3 months)
-- Run this in your Supabase Dashboard -> SQL Editor.
-- STEP 1: Preview which accounts will be removed before deleting anything!

WITH last_activity AS (
  SELECT
    p.id,
    p.handle,
    p.display_name,
    u.email,
    GREATEST(
      COALESCE(p.created_at, '1970-01-01'::timestamptz),
      COALESCE(u.last_sign_in_at, '1970-01-01'::timestamptz),
      COALESCE((SELECT MAX(m.created_at) FROM public.messages m WHERE m.sender_id = p.id OR m.recipient_id = p.id), '1970-01-01'::timestamptz),
      COALESCE((SELECT MAX(po.created_at) FROM public.posts po WHERE po.author_id = p.id), '1970-01-01'::timestamptz),
      COALESCE((SELECT MAX(st.created_at) FROM public.stories st WHERE st.author_id = p.id), '1970-01-01'::timestamptz)
    ) AS last_active_at
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
)
SELECT
  id,
  handle,
  display_name,
  email,
  last_active_at,
  NOW() - last_active_at AS inactive_duration
FROM last_activity
WHERE last_active_at < NOW() - INTERVAL '90 days'
ORDER BY last_active_at ASC;

-- =========================================================================
-- STEP 2: Uncomment the block below ONLY after reviewing Step 1 results.
-- Deleting from auth.users cascades to public.profiles and dependent rows
-- if foreign keys use ON DELETE CASCADE; profiles are explicitly cleaned first.
-- =========================================================================

/*
BEGIN;

WITH inactive_ids AS (
  SELECT p.id
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  WHERE GREATEST(
    COALESCE(p.created_at, '1970-01-01'::timestamptz),
    COALESCE(u.last_sign_in_at, '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(m.created_at) FROM public.messages m WHERE m.sender_id = p.id OR m.recipient_id = p.id), '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(po.created_at) FROM public.posts po WHERE po.author_id = p.id), '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(st.created_at) FROM public.stories st WHERE st.author_id = p.id), '1970-01-01'::timestamptz)
  ) < NOW() - INTERVAL '90 days'
)
DELETE FROM public.profiles
WHERE id IN (SELECT id FROM inactive_ids);

WITH inactive_auth_ids AS (
  SELECT u.id
  FROM auth.users u
  WHERE GREATEST(
    COALESCE(u.created_at, '1970-01-01'::timestamptz),
    COALESCE(u.last_sign_in_at, '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(m.created_at) FROM public.messages m WHERE m.sender_id = u.id OR m.recipient_id = u.id), '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(po.created_at) FROM public.posts po WHERE po.author_id = u.id), '1970-01-01'::timestamptz),
    COALESCE((SELECT MAX(st.created_at) FROM public.stories st WHERE st.author_id = u.id), '1970-01-01'::timestamptz)
  ) < NOW() - INTERVAL '90 days'
)
DELETE FROM auth.users
WHERE id IN (SELECT id FROM inactive_auth_ids);

COMMIT;
*/
