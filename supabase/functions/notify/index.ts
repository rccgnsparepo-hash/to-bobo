import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

/**
 * FLICK Central Push Notification Dispatcher (Supabase Edge Function -> OneSignal -> FCM / APNs / Web Push)
 *
 * Pipeline:
 *   User Action -> notify() -> Edge Function /functions/v1/notify -> OneSignal REST API -> FCM -> Native Android Display
 *
 * - Supports all user-facing social categories (DMs, calls, likes, comments, replies, mentions, follows, stories, news, account).
 * - Never sends remote push for ephemeral typing indicators.
 * - Targets specific recipients strictly via OneSignal external_id aliases (never broadcasts DMs/social events).
 * - Maps every category to the exact Android NotificationChannel created by FlickNotificationChannels.java & channels.ts.
 * - Sets high FCM priority (10) for DMs, calls, mentions, replies, and breaking news so locked phones wake immediately.
 * - Retries transient OneSignal 429/5xx errors with bounded exponential backoff.
 * - Never exposes ONESIGNAL_REST_API_KEY to the client and never logs private message bodies.
 */

type NotifyKind =
  | 'post'
  | 'message'
  | 'dm'
  | 'direct_message'
  | 'group_message'
  | 'message_reply'
  | 'message_reaction'
  | 'call'
  | 'story'
  | 'story_reply'
  | 'story_reaction'
  | 'story_mention'
  | 'like_story'
  | 'comment'
  | 'reply'
  | 'like'
  | 'like_comment'
  | 'mention'
  | 'tag'
  | 'typing'
  | 'reaction'
  | 'follow'
  | 'friend_request'
  | 'verification'
  | 'news'
  | 'news_wire'
  | 'system'
  | 'other';

type Body = {
  kind: NotifyKind;
  title?: string;
  message?: string;
  url?: string;
  actor?: { id?: string; handle?: string | null; display_name?: string | null; avatar_url?: string | null } | null;
  data?: Record<string, unknown>;
  recipients?: string[];
  dedupe_id?: string | null;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') || '050ecfbd-c43d-453d-a578-2f3ece4649ea';
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY') ?? '';
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const DISABLED_REMOTE_CATEGORIES = new Set<string>(['typing']);

const CHANNEL_AND_PRIORITY: Record<string, { channel: string; priority: number; ttl: number }> = {
  message: { channel: 'messages', priority: 10, ttl: 86400 },
  dm: { channel: 'messages', priority: 10, ttl: 86400 },
  direct_message: { channel: 'messages', priority: 10, ttl: 86400 },
  group_message: { channel: 'messages', priority: 10, ttl: 86400 },
  message_reply: { channel: 'messages', priority: 10, ttl: 86400 },
  message_reaction: { channel: 'messages', priority: 8, ttl: 86400 },
  call: { channel: 'calls', priority: 10, ttl: 90 },
  mention: { channel: 'posts', priority: 10, ttl: 86400 },
  tag: { channel: 'posts', priority: 9, ttl: 86400 },
  comment: { channel: 'posts', priority: 9, ttl: 86400 },
  reply: { channel: 'posts', priority: 9, ttl: 86400 },
  post: { channel: 'posts', priority: 7, ttl: 43200 },
  like: { channel: 'likes', priority: 7, ttl: 43200 },
  like_comment: { channel: 'likes', priority: 7, ttl: 43200 },
  reaction: { channel: 'likes', priority: 7, ttl: 43200 },
  follow: { channel: 'social', priority: 8, ttl: 86400 },
  friend_request: { channel: 'social', priority: 8, ttl: 86400 },
  story: { channel: 'stories', priority: 7, ttl: 43200 },
  story_reply: { channel: 'stories', priority: 9, ttl: 86400 },
  story_reaction: { channel: 'stories', priority: 7, ttl: 43200 },
  story_mention: { channel: 'stories', priority: 9, ttl: 86400 },
  like_story: { channel: 'stories', priority: 7, ttl: 43200 },
  news: { channel: 'news', priority: 9, ttl: 86400 },
  news_wire: { channel: 'news', priority: 9, ttl: 86400 },
  verification: { channel: 'account', priority: 8, ttl: 86400 },
  system: { channel: 'account', priority: 8, ttl: 86400 },
  other: { channel: 'account', priority: 7, ttl: 43200 },
};

function oneSignalAuthHeader(key: string): string {
  return key.startsWith('os_v2_') ? `Key ${key}` : `Basic ${key}`;
}

function safeRelativePath(raw: string | undefined, fallback: string): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const u = new URL(trimmed);
      return `${u.pathname}${u.search}${u.hash}` || fallback;
    } catch {
      return fallback;
    }
  }
  if (trimmed.startsWith('flick://')) {
    return `/${trimmed.slice('flick://'.length).replace(/^\/+/, '')}`;
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
}

function buildFallbackTitle(kind: string, actorName: string): string {
  switch (kind) {
    case 'message':
    case 'dm':
    case 'direct_message':
    case 'group_message':
    case 'message_reply':
      return `${actorName} · New message`;
    case 'call':
      return `Incoming call from ${actorName}`;
    case 'like':
    case 'like_comment':
    case 'like_story':
      return `${actorName} liked your flick`;
    case 'reaction':
    case 'story_reaction':
    case 'message_reaction':
      return `${actorName} reacted`;
    case 'comment':
    case 'reply':
      return `${actorName} commented on your flick`;
    case 'mention':
    case 'tag':
    case 'story_mention':
      return `${actorName} mentioned you`;
    case 'follow':
    case 'friend_request':
      return `${actorName} started following you`;
    case 'story':
    case 'story_reply':
      return `${actorName} · Story`;
    case 'news':
    case 'news_wire':
      return 'FLICK NEWS WIRE';
    default:
      return actorName !== 'Someone' ? `${actorName} on Flick` : 'Flick';
  }
}

async function postToOneSignal(payload: Record<string, unknown>, maxAttempts = 3): Promise<{
  ok: boolean;
  status: number;
  bodyText: string;
}> {
  let lastStatus = 0;
  let lastText = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch('https://api.onesignal.com/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: oneSignalAuthHeader(ONESIGNAL_REST_API_KEY),
        },
        body: JSON.stringify(payload),
      });
      lastStatus = res.status;
      lastText = await res.text();
      if (res.ok) {
        return { ok: true, status: res.status, bodyText: lastText };
      }
      // Retry only on transient rate limit or 5xx errors
      if (res.status !== 429 && res.status < 500) {
        return { ok: false, status: res.status, bodyText: lastText };
      }
    } catch (err) {
      lastStatus = 0;
      lastText = (err as Error).message || 'network_error';
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 350 * 2 ** (attempt - 1)));
    }
  }
  return { ok: false, status: lastStatus, bodyText: lastText };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 405,
    });
  }

  try {
    // Require either a trusted service_role bearer token or a valid user JWT.
    const authHeader = req.headers.get('Authorization') ?? '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const isTrustedServiceCall =
      Boolean(SUPABASE_SERVICE_ROLE_KEY) &&
      constantTimeEquals(bearerToken, SUPABASE_SERVICE_ROLE_KEY);

    let verifiedUserId: string | null = null;
    if (!isTrustedServiceCall) {
      if (!bearerToken || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
        return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 401,
        });
      }
      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: userData, error: userErr } = await authClient.auth.getUser(bearerToken);
      if (userErr || !userData?.user?.id) {
        return new Response(JSON.stringify({ ok: false, error: 'Invalid session' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 401,
        });
      }
      verifiedUserId = userData.user.id;
    }

    const body = (await req.json()) as Body;
    const normalizedKind = String(body.kind ?? 'system').trim().toLowerCase();

    if (DISABLED_REMOTE_CATEGORIES.has(normalizedKind)) {
      return new Response(
        JSON.stringify({
          ok: true,
          dispatched: false,
          skipped: 'ephemeral_category',
          category: normalizedKind,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 },
      );
    }

    if (!ONESIGNAL_APP_ID || !ONESIGNAL_REST_API_KEY) {
      console.error(JSON.stringify({ service: 'notify', event: 'missing_onesignal_secret', kind: normalizedKind }));
      return new Response(
        JSON.stringify({
          ok: false,
          configured: false,
          error: 'ONESIGNAL_REST_API_KEY secret is not configured in Supabase Edge Function secrets.',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 },
      );
    }

    // For user JWT callers, always pin actorId to the authenticated user to prevent spoofing.
    const actorId = isTrustedServiceCall
      ? (typeof body.actor?.id === 'string' && body.actor.id.trim() ? body.actor.id.trim() : null)
      : verifiedUserId;
    const actorName =
      body.actor?.display_name?.trim() ||
      (body.actor?.handle ? `@${body.actor.handle.trim()}` : '') ||
      'Someone';

    const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
    const targetIds = Array.from(
      new Set(
        rawRecipients
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim())
          .filter((id) => id !== actorId),
      ),
    ).slice(0, 500);

    const isBroadcastNews = normalizedKind === 'news' || normalizedKind === 'news_wire';

    // Safety guard: never allow client JWT callers to trigger global broadcasts,
    // and never broadcast non-news events (DMs, likes, comments, etc.) to all users.
    if ((!isBroadcastNews || !isTrustedServiceCall) && targetIds.length === 0) {
      return new Response(
        JSON.stringify({
          ok: true,
          dispatched: false,
          skipped: isBroadcastNews ? 'broadcast_requires_server_auth' : 'no_target_recipients',
          category: normalizedKind,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 },
      );
    }

    const policy = CHANNEL_AND_PRIORITY[normalizedKind] ?? CHANNEL_AND_PRIORITY.other;
    const dataObj = (body.data ?? {}) as Record<string, unknown>;
    const newsWireId = String(dataObj.newsWireId ?? dataObj.articleId ?? dataObj.resourceId ?? '');
    const defaultPath = isBroadcastNews
      ? (newsWireId ? `/news/read?id=${encodeURIComponent(newsWireId)}` : '/news')
      : normalizedKind === 'message' || normalizedKind === 'dm'
        ? (actorId ? `/messages/${encodeURIComponent(actorId)}` : '/messages')
        : '/';

    const relPath = safeRelativePath(body.url, defaultPath);
    const launchUrl = `${APP_ORIGIN}${relPath}`;
    const deepLinkUrl = `flick://${relPath.replace(/^\/+/, '')}`;
    const title = String(body.title || buildFallbackTitle(normalizedKind, actorName)).slice(0, 90);
    const message = String(body.message || 'Tap to view on Flick').slice(0, 220);
    const collapseId = body.dedupe_id ? String(body.dedupe_id).slice(0, 64) : undefined;
    const isDm = policy.channel === 'messages';
    const isUrgent = policy.priority >= 10 || dataObj.urgency === 'breaking';

    const osPayload: Record<string, unknown> = {
      app_id: ONESIGNAL_APP_ID,
      headings: { en: title },
      contents: { en: message },
      url: launchUrl,
      web_url: launchUrl,
      app_url: deepLinkUrl,
      existing_android_channel_id: policy.channel,
      small_icon: 'ic_launcher',
      large_icon: typeof body.actor?.avatar_url === 'string' && body.actor.avatar_url.startsWith('https://')
        ? body.actor.avatar_url
        : undefined,
      android_accent_color: 'FFC5E863',
      android_visibility: 1,
      android_group: isDm && actorId ? `dm-${actorId}` : `flick-${policy.channel}`,
      android_group_message: { en: isDm ? '$[notif_count] new messages' : '$[notif_count] new notifications' },
      priority: isUrgent ? 10 : policy.priority,
      ttl: policy.ttl,
      collapse_id: collapseId,
      data: {
        ...dataObj,
        type: normalizedKind,
        kind: normalizedKind,
        senderId: actorId ?? (typeof dataObj.senderId === 'string' ? dataObj.senderId : null),
        actorId,
        deepLink: relPath,
        url: relPath,
        dedupe_id: collapseId ?? null,
      },
    };

    if (isBroadcastNews && targetIds.length === 0) {
      osPayload.included_segments = ['Subscribed Users'];
    } else {
      osPayload.include_aliases = { external_id: targetIds };
      osPayload.target_channel = 'push';
    }

    const osRes = await postToOneSignal(osPayload, 3);

    let providerMessageId: string | null = null;
    let recipientsCount: number | null = null;
    let providerErrors: unknown = null;
    try {
      const parsed = JSON.parse(osRes.bodyText) as {
        id?: string;
        recipients?: number;
        errors?: unknown;
      };
      providerMessageId = parsed.id ?? null;
      recipientsCount = typeof parsed.recipients === 'number' ? parsed.recipients : null;
      providerErrors = parsed.errors ?? null;
    } catch {
      /* non-JSON body */
    }

    console.info(
      JSON.stringify({
        service: 'notify',
        event: osRes.ok ? 'provider_accepted' : 'provider_failed',
        kind: normalizedKind,
        channel: policy.channel,
        targeted: isBroadcastNews && targetIds.length === 0 ? 'subscribed_segment' : targetIds.length,
        provider_status: osRes.status,
        provider_message_id: providerMessageId,
        provider_recipients: recipientsCount,
        has_errors: Boolean(providerErrors),
      }),
    );

    return new Response(
      JSON.stringify({
        ok: osRes.ok,
        dispatched: osRes.ok,
        status: osRes.ok ? 'ACCEPTED' : 'FAILED',
        category: normalizedKind,
        android_channel: policy.channel,
        targeted_count: isBroadcastNews && targetIds.length === 0 ? null : targetIds.length,
        provider_status: osRes.status,
        provider_message_id: providerMessageId,
        provider_recipients: recipientsCount,
        provider_errors: providerErrors,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: osRes.ok ? 200 : 502,
      },
    );
  } catch (e) {
    console.error(JSON.stringify({ service: 'notify', event: 'handler_error', error: (e as Error).message }));
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});
