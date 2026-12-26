import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

// Central server-side category gate.
// For this release, ONLY NEWS_WIRE ('news') is enabled for remote push delivery.
// All other categories are stored & synced normally in the database.
const PUSH_ENABLED_CATEGORIES = new Set<string>(['news', 'news_wire']);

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

const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') || '050ecfbd-c43d-453d-a578-2f3ece4649ea';
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY');
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

function oneSignalAuthHeader(key: string): string {
  return key.startsWith('os_v2_') ? `Key ${key}` : `Basic ${key}`;
}

function safeRelativePath(raw: string | undefined, fallback: string): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  return trimmed;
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
    const body = (await req.json()) as Body;
    const normalizedKind = String(body.kind ?? '').trim().toLowerCase();

    // Enforce NEWS_WIRE-only push policy at the server boundary
    if (!PUSH_ENABLED_CATEGORIES.has(normalizedKind)) {
      return new Response(
        JSON.stringify({
          ok: true,
          dispatched: false,
          skipped: 'category_push_disabled',
          category: normalizedKind || 'unknown',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 },
      );
    }

    if (!ONESIGNAL_APP_ID || !ONESIGNAL_REST_API_KEY) {
      return new Response(
        JSON.stringify({
          ok: false,
          configured: false,
          error: 'ONESIGNAL_REST_API_KEY secret is not configured in Supabase Edge Function secrets.',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 },
      );
    }

    // Never trust arbitrary client-supplied recipient lists for broadcast News Wire alerts.
    const d = (body.data ?? {}) as { newsWireId?: string; articleId?: string; resourceId?: string };
    const newsWireId = String(d.newsWireId ?? d.articleId ?? d.resourceId ?? body.dedupe_id ?? '');
    const relPath = safeRelativePath(
      body.url,
      newsWireId ? `/news/read?id=${encodeURIComponent(newsWireId)}` : '/news',
    );
    const launchUrl = `${APP_ORIGIN}${relPath}`;
    const deepLinkUrl = `flick://${relPath.replace(/^\/+/, '')}`;
    const title = (body.title || 'FLICK NEWS WIRE').slice(0, 80);
    const message = (body.message || 'A new update is available. Tap to read.').slice(0, 180);

    const osRes = await fetch('https://onesignal.com/api/v1/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: oneSignalAuthHeader(ONESIGNAL_REST_API_KEY),
      },
      body: JSON.stringify({
        app_id: ONESIGNAL_APP_ID,
        included_segments: ['Subscribed Users'],
        headings: { en: title },
        contents: { en: message },
        url: launchUrl,
        web_url: launchUrl,
        app_url: deepLinkUrl,
        collapse_id: newsWireId || body.dedupe_id || undefined,
        existing_android_channel_id: 'news',
        small_icon: 'ic_launcher',
        android_accent_color: 'FFC5E863',
        android_visibility: 1,
        priority: 8,
        ttl: 86400,
        data: {
          type: 'news',
          kind: 'news',
          category: 'NEWS_WIRE',
          newsWireId: newsWireId || null,
          deepLink: relPath,
          url: relPath,
        },
      }),
    });

    const text = await osRes.text();
    let providerMessageId: string | null = null;
    try {
      const parsed = JSON.parse(text) as { id?: string };
      providerMessageId = parsed.id ?? null;
    } catch {
      /* ignore non-JSON body */
    }

    return new Response(
      JSON.stringify({
        ok: osRes.ok,
        status: osRes.ok ? 'ACCEPTED' : 'FAILED',
        provider_status: osRes.status,
        provider_message_id: providerMessageId,
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: osRes.ok ? 200 : 502,
      },
    );
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 400,
    });
  }
});
