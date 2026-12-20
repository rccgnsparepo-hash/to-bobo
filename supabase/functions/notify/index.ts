import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

type NotifyKind =
  | 'post'
  | 'message'
  | 'story'
  | 'comment'
  | 'like'
  | 'mention'
  | 'typing'
  | 'reaction'
  | 'follow'
  | 'verification'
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

const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID');
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY');
const NOTIFY_WEBHOOK_URL = Deno.env.get('NOTIFY_WEBHOOK_URL');
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

function channelFor(kind: Body['kind']): string {
  switch (kind) {
    case 'message':
      return 'messages';
    case 'like':
    case 'reaction':
      return 'likes';
    case 'story':
      return 'stories';
    default:
      return 'posts';
  }
}

function pathFor(kind: Body['kind'], id?: string | null): string {
  switch (kind) {
    case 'message':
    case 'typing':
      return id ? `/messages/${id}` : '/messages';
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
    default:
      return '/';
  }
}

const defaultTitle = (k: Body['kind'], who: string) => {
  switch (k) {
    case 'post': return `${who} just flicked`;
    case 'message': return `${who} sent a message`;
    case 'story': return `${who} posted a story`;
    case 'comment': return `${who} commented on your flick`;
    case 'like': return `${who} liked your flick`;
    case 'reaction': return `${who} reacted to your flick`;
    case 'follow': return `${who} started following you`;
    case 'mention': return `${who} mentioned you`;
    case 'verification': return `${who} updated verification`;
    default: return `${who} sent an update`;
  }
};

async function postWithRetry(url: string, init: RequestInit, attempts = 3): Promise<{ ok: boolean; body: string }> {
  let last = '';
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, init);
      last = await res.text();
      if (res.ok) return { ok: true, body: last };
      if (res.status < 500 && res.status !== 429) return { ok: false, body: last };
    } catch (e) {
      last = String(e);
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 500 * 2 ** i));
  }
  console.error('[notify] delivery failed after retries', url, last);
  return { ok: false, body: last };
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

    // Critical fix: NEVER fall back to broadcasting to "Total Subscriptions" when explicit recipients were emptied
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

    const tasks: Promise<unknown>[] = [];
    if (NOTIFY_WEBHOOK_URL) {
      tasks.push(postWithRetry(NOTIFY_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }));
    }

    if (ONESIGNAL_APP_ID && ONESIGNAL_REST_API_KEY) {
      const kind = body.kind;
      const senderId = (body.data as { senderId?: string } | undefined)?.senderId ?? actorId ?? null;
      const resourceId =
        (body.data as { message_id?: string; post_id?: string; story_id?: string; senderId?: string } | undefined)?.message_id ??
        (body.data as { message_id?: string; post_id?: string; story_id?: string; senderId?: string } | undefined)?.post_id ??
        (body.data as { message_id?: string; post_id?: string; story_id?: string; senderId?: string } | undefined)?.story_id ??
        senderId ??
        null;
      const relPath =
        body.url && body.url.startsWith('/')
          ? body.url
          : pathFor(kind, resourceId);

      const rawOrigin = (body.data as { app_origin?: string } | undefined)?.app_origin;
      const effectiveOrigin =
        rawOrigin && /^https?:\/\//.test(rawOrigin) ? rawOrigin.replace(/\/$/, '') : APP_ORIGIN;
      const launchUrl =
        body.url && /^https?:\/\//.test(body.url) ? body.url : `${effectiveOrigin}${relPath}`;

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

      const osPayload: Record<string, unknown> = {
        app_id: ONESIGNAL_APP_ID,
        headings: { en: title },
        contents: { en: message || title },
        url: launchUrl,
        web_url: launchUrl,
        app_url: `flick:${relPath}`,
        data: deepLinkData,
        collapse_id: body.dedupe_id ?? undefined,
        web_push_topic: kind === 'message' && senderId ? `dm-${senderId}` : body.dedupe_id ?? undefined,
        android_channel_id: channelFor(kind),
        chrome_web_icon: body.actor?.avatar_url || `${effectiveOrigin}/icon-192.png`,
        chrome_web_badge: `${effectiveOrigin}/icon-192.png`,
        priority: kind === 'message' || kind === 'mention' ? 10 : 6,
        ttl: kind === 'message' ? 86400 : 21600,
      };

      if (targets.length > 0) {
        osPayload.include_aliases = { external_id: targets };
        osPayload.target_channel = 'push';
        osPayload.include_external_user_ids = targets;
        osPayload.channel_for_external_user_ids = 'push';
      } else {
        // Only broadcast when no explicit recipients were supplied (e.g., global announcement)
        osPayload.included_segments = ['Total Subscriptions', 'Subscribed Users'];
      }

      tasks.push(postWithRetry('https://onesignal.com/api/v1/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${ONESIGNAL_REST_API_KEY}` },
        body: JSON.stringify(osPayload),
      }));
    }

    const results = (await Promise.all(tasks)) as { ok: boolean; body?: string }[];
    const delivered = results.filter((r) => r?.ok).length;
    return new Response(JSON.stringify({ ok: true, attempted: results.length, delivered, details: results }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});
