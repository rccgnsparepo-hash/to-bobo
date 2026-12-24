import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

type NotifyKind =
  | 'post'
  | 'message'
  | 'call'
  | 'story'
  | 'comment'
  | 'like'
  | 'mention'
  | 'typing'
  | 'reaction'
  | 'follow'
  | 'verification'
  | 'news'
  | 'system'
  | 'other';

type Body = {
  kind: NotifyKind;
  title?: string;
  message?: string;
  url?: string;
  actor?: { id?: string; handle?: string; display_name?: string; avatar_url?: string | null } | null;
  data?: Record<string, unknown>;
  recipients?: string[];
  dedupe_id?: string;
};

// Public OneSignal App ID matches src/config/onesignal.ts; REST API key MUST come from Edge Function secrets.
const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') || '050ecfbd-c43d-453d-a578-2f3ece4649ea';
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY');
const NOTIFY_WEBHOOK_URL = Deno.env.get('NOTIFY_WEBHOOK_URL');
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

function channelFor(kind: Body['kind']): string {
  switch (kind) {
    case 'message':
    case 'call':
      return 'messages';
    case 'like':
    case 'reaction':
      return 'likes';
    case 'story':
      return 'stories';
    case 'news':
      return 'news';
    default:
      return 'posts';
  }
}

function pathFor(kind: Body['kind'], id?: string | null): string {
  switch (kind) {
    case 'message':
    case 'typing':
      return id ? `/messages/${id}` : '/messages';
    case 'call':
      return '/calls';
    case 'story':
      return id ? `/?story=${encodeURIComponent(id)}` : '/';
    case 'post':
    case 'like':
    case 'comment':
    case 'reaction':
    case 'mention':
      return id ? `/post/${encodeURIComponent(id)}` : '/';
    case 'follow':
      return id ? `/u/${encodeURIComponent(id)}` : '/';
    case 'news':
      return id ? `/news/read?id=${encodeURIComponent(id)}` : '/news';
    default:
      return '/';
  }
}

const defaultTitle = (k: Body['kind'], who: string) => {
  switch (k) {
    case 'post': return `${who} just flicked`;
    case 'message': return `${who} sent a message`;
    case 'call': return `Incoming call from ${who}`;
    case 'story': return `${who} posted a story`;
    case 'comment': return `${who} commented on your flick`;
    case 'like': return `${who} liked your flick`;
    case 'reaction': return `${who} reacted to your flick`;
    case 'follow': return `${who} started flicking you`;
    case 'mention': return `${who} mentioned you`;
    case 'verification': return `${who} updated verification`;
    case 'news': return 'Flick News Wire';
    default: return `${who} sent an update`;
  }
};

function oneSignalAuthHeader(key: string): string {
  // Support both OneSignal v2 API keys ("os_v2_app_...") and legacy REST keys
  return key.startsWith('os_v2_') ? `Key ${key}` : `Basic ${key}`;
}

async function postWithRetry(url: string, init: RequestInit, attempts = 3): Promise<{ ok: boolean; status?: number; body: string }> {
  let last = '';
  let status = 0;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, init);
      status = res.status;
      last = await res.text();
      if (res.ok) return { ok: true, status, body: last };
      if (res.status < 500 && res.status !== 429) {
        console.error('[notify] non-retryable delivery failure', status, url, last);
        return { ok: false, status, body: last };
      }
    } catch (e) {
      last = String(e);
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
  }
  console.error('[notify] delivery failed after retries', status, url, last);
  return { ok: false, status, body: last };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const body = (await req.json()) as Body;

    // Never push typing indicators
    if (body.kind === 'typing') {
      return new Response(JSON.stringify({ ok: true, skipped: 'typing' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      });
    }

    const actorId = body.actor?.id ?? null;
    const hadExplicitRecipients = Array.isArray(body.recipients) && body.recipients.length > 0;
    // Strictly remove actor from targets so users NEVER receive push notifications for their own actions
    const targets = hadExplicitRecipients
      ? Array.from(new Set(body.recipients!.filter((r) => Boolean(r) && r !== actorId)))
      : [];

    if (hadExplicitRecipients && targets.length === 0) {
      return new Response(JSON.stringify({ ok: true, attempted: 0, delivered: 0, skipped: 'no_non_self_recipients' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      });
    }

    const who = body.actor?.display_name || body.actor?.handle || 'Someone';
    const title = body.title ?? defaultTitle(body.kind, who);
    const message = body.message ?? '';
    const payload = {
      kind: body.kind,
      title,
      message,
      url: body.url ?? null,
      actor: body.actor ?? null,
      recipients: targets,
      data: body.data ?? {},
      at: new Date().toISOString(),
    };

    const tasks: Promise<{ ok: boolean; status?: number; body?: string }>[] = [];
    if (NOTIFY_WEBHOOK_URL) {
      tasks.push(postWithRetry(NOTIFY_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }));
    }

    if (ONESIGNAL_APP_ID && ONESIGNAL_REST_API_KEY) {
      const kind = body.kind;
      const d = (body.data ?? {}) as {
        senderId?: string;
        message_id?: string;
        post_id?: string;
        story_id?: string;
        app_origin?: string;
      };
      const senderId = d.senderId ?? actorId ?? null;
      const resourceId = d.message_id ?? d.post_id ?? d.story_id ?? senderId ?? null;
      const relPath = body.url && body.url.startsWith('/') ? body.url : pathFor(kind, resourceId);

      const effectiveOrigin =
        d.app_origin && /^https?:\/\//.test(d.app_origin) ? d.app_origin.replace(/\/$/, '') : APP_ORIGIN;
      const launchUrl =
        body.url && /^https?:\/\//.test(body.url) ? body.url : `${effectiveOrigin}${relPath}`;
      const deepLinkUrl = `flick://${relPath.replace(/^\/+/, '')}`;

      const deepLinkData = {
        type: kind,
        kind,
        resourceId,
        senderId,
        actorId,
        deepLink: relPath,
        url: relPath,
        title,
        body: message || title,
        timestamp: payload.at,
        dedupe_id: body.dedupe_id ?? null,
      };

      const isHighPriority = kind === 'message' || kind === 'call' || kind === 'mention' || kind === 'news';

      const osPayload: Record<string, unknown> = {
        app_id: ONESIGNAL_APP_ID,
        headings: { en: title },
        contents: { en: message || title },
        url: launchUrl,
        web_url: launchUrl,
        app_url: deepLinkUrl,
        data: deepLinkData,
        collapse_id: body.dedupe_id ?? undefined,
        web_push_topic: kind === 'message' && senderId ? `dm-${senderId}` : body.dedupe_id ?? undefined,
        // CRITICAL: use existing_android_channel_id (string ID created by channels.ts), NOT android_channel_id (UUID only!)
        existing_android_channel_id: channelFor(kind),
        small_icon: 'ic_launcher',
        large_icon: body.actor?.avatar_url || undefined,
        android_accent_color: 'FFC5E863',
        android_led_color: 'FFC5E863',
        android_sound: 'default',
        android_visibility: 1,
        android_group: kind === 'message' && senderId ? `dm-${senderId}` : kind,
        content_available: true,
        chrome_web_icon: body.actor?.avatar_url || `${effectiveOrigin}/icon-192.png`,
        chrome_web_badge: `${effectiveOrigin}/icon-192.png`,
        priority: isHighPriority ? 10 : 6,
        // Keep DMs queued up to 3 days (like WhatsApp) when a phone is offline/powered off
        ttl: kind === 'message' ? 259200 : kind === 'call' ? 60 : 86400,
      };

      if (targets.length > 0) {
        osPayload.include_aliases = { external_id: targets };
        osPayload.target_channel = 'push';
      } else {
        osPayload.included_segments = ['Subscribed Users', 'Total Subscriptions'];
      }

      tasks.push(postWithRetry('https://onesignal.com/api/v1/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: oneSignalAuthHeader(ONESIGNAL_REST_API_KEY),
        },
        body: JSON.stringify(osPayload),
      }));
    } else if (!ONESIGNAL_REST_API_KEY) {
      console.warn('[notify] ONESIGNAL_REST_API_KEY secret is not configured in Supabase Edge Function secrets.');
    }

    const results = await Promise.all(tasks);
    const delivered = results.filter((r) => r?.ok).length;
    return new Response(
      JSON.stringify({
        ok: true,
        configured: Boolean(ONESIGNAL_APP_ID && ONESIGNAL_REST_API_KEY),
        attempted: results.length,
        delivered,
        details: results,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 200,
      },
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});
