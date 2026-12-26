import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

/**
 * Production-grade Server-Owned News Wire Push Dispatcher.
 *
 * Architecture:
 *   Authorized publish / Cron
 *     -> public.news_wire_items (source of truth)
 *     -> public.notification_outbox (durable, idempotent queue)
 *     -> claim_notification_outbox_jobs() (atomic SKIP LOCKED + stale-lock recovery)
 *     -> OneSignal REST API -> FCM / APNs / Web Push
 *
 * Security:
 *   - Requires NEWS_WIRE_CRON_SECRET header OR authenticated admin/publisher JWT.
 *   - Never trusts client-supplied recipient lists.
 *   - Keeps ONESIGNAL_REST_API_KEY and SUPABASE_SERVICE_ROLE_KEY strictly server-side.
 *
 * Delivery semantics:
 *   - Marks ACCEPTED when OneSignal accepts the notification (NOT "device delivered").
 *   - Retries transient errors with exponential backoff + jitter up to max_attempts.
 *   - Marks FAILED (dead-letter) once retries are exhausted.
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') || '050ecfbd-c43d-453d-a578-2f3ece4649ea';
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY') ?? '';
const NEWS_WIRE_CRON_SECRET = Deno.env.get('NEWS_WIRE_CRON_SECRET') ?? '';
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

type WireCategory = 'sports' | 'nigeria' | 'tech' | 'world' | 'official';

interface WireArticle {
  id: string;
  title: string;
  summary: string;
  url: string | null;
  source: string;
  category: WireCategory;
  image_url: string | null;
}

interface OutboxRow {
  event_id: string;
  idempotency_key: string;
  category: string;
  source_record_id: string;
  audience_ref: string;
  payload_json: {
    title?: string;
    body?: string;
    newsWireId?: string;
    deepLink?: string;
    imageUrl?: string | null;
    category?: string;
  };
  status: string;
  attempt_count: number;
  max_attempts: number;
}

function logEvent(level: 'info' | 'warn' | 'error', event: string, meta: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ ts: new Date().toISOString(), service: 'news-wire-push', event, ...meta }));
}

function oneSignalAuthHeader(key: string): string {
  return key.startsWith('os_v2_') ? `Key ${key}` : `Basic ${key}`;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function backoffWithJitterMs(attempt: number): number {
  const base = Math.min(60_000 * 60, 15_000 * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.min(15_000, base * 0.25));
  return base + jitter;
}

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

async function fetchTopArticle(category: 'sports' | 'nigeria' | 'tech'): Promise<WireArticle | null> {
  try {
    if (category === 'tech') {
      const res = await fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=5');
      if (!res.ok) return null;
      const j = await res.json();
      const hit = j?.hits?.[0];
      if (!hit?.title || !hit?.objectID) return null;
      return {
        id: `hn-${hit.objectID}`,
        title: String(hit.title).slice(0, 180),
        summary: 'A new technology update is available on Flick News Wire.',
        url: safeHttpUrl(hit.url) ?? `https://news.ycombinator.com/item?id=${hit.objectID}`,
        source: 'Hacker News',
        category: 'tech',
        image_url: null,
      };
    }

    const sub = category === 'sports' ? 'soccer' : 'Nigeria';
    const res = await fetch(`https://www.reddit.com/r/${sub}/hot.json?limit=8`, {
      headers: { 'User-Agent': 'FlickNewsWire/2.0' },
    });
    if (!res.ok) return null;
    const j = await res.json();
    const child = (j?.data?.children ?? []).find(
      (c: { data?: { stickied?: boolean; over_18?: boolean; title?: string; id?: string } }) =>
        c?.data && !c.data.stickied && !c.data.over_18 && Boolean(c.data.title) && Boolean(c.data.id),
    );
    if (!child?.data) return null;
    const d = child.data;
    const img =
      safeHttpUrl(d.preview?.images?.[0]?.source?.url?.replace(/&amp;/g, '&')) ||
      safeHttpUrl(d.thumbnail);
    return {
      id: `rd-${d.id}`,
      title: String(d.title).slice(0, 180),
      summary: 'A new update is available. Tap to read.',
      url: safeHttpUrl(d.url),
      source: String(d.subreddit_name_prefixed || sub).slice(0, 60),
      category,
      image_url: img,
    };
  } catch (e) {
    logEvent('warn', 'feed_fetch_failed', { category, error: (e as Error).message });
    return null;
  }
}

async function authorizeRequest(
  req: Request,
  adminClient: ReturnType<typeof createClient>,
): Promise<{ ok: true; publisherId: string | null; mode: 'cron' | 'user' } | { ok: false; status: number; error: string }> {
  const cronHeader = req.headers.get('x-news-wire-secret') ?? '';
  if (NEWS_WIRE_CRON_SECRET && constantTimeEquals(cronHeader, NEWS_WIRE_CRON_SECRET)) {
    return { ok: true, publisherId: null, mode: 'cron' };
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return { ok: false, status: 401, error: 'Missing authorization credentials' };
  }

  const { data: userRes, error: authErr } = await adminClient.auth.getUser(jwt);
  if (authErr || !userRes?.user) {
    return { ok: false, status: 401, error: 'Invalid or expired session token' };
  }

  const user = userRes.user;
  const appMetaRole = String(user.app_metadata?.role ?? '').toLowerCase();
  const isAdminClaim = appMetaRole === 'admin' || appMetaRole === 'publisher' || user.app_metadata?.is_admin === true;
  if (isAdminClaim) {
    return { ok: true, publisherId: user.id, mode: 'user' };
  }

  // Fallback check against optional public.user_roles table if present
  try {
    const { data: roleRow } = await adminClient
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'moderator', 'publisher'])
      .maybeSingle();
    if (roleRow) {
      return { ok: true, publisherId: user.id, mode: 'user' };
    }
  } catch {
    /* table may not exist in all environments */
  }

  return { ok: false, status: 403, error: 'Not authorized to publish News Wire pushes' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 405,
    });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY secret is missing' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 },
    );
  }
  if (!ONESIGNAL_REST_API_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: 'ONESIGNAL_REST_API_KEY secret is missing' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 },
    );
  }

  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const auth = await authorizeRequest(req, adminClient);
  if (!auth.ok) {
    logEvent('warn', 'unauthorized_request', { status: auth.status });
    return new Response(JSON.stringify({ ok: false, error: auth.error }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: auth.status,
    });
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'publish' | 'process_only';
      article?: Partial<WireArticle>;
      category?: 'sports' | 'nigeria' | 'tech';
      maxJobs?: number;
    };

    const action = body.action ?? 'publish';
    let enqueuedId: string | null = null;

    if (action !== 'process_only') {
      let article: WireArticle | null = null;
      if (body.article?.title) {
        const cleanId =
          body.article.id && /^[a-zA-Z0-9_-]{4,80}$/.test(body.article.id)
            ? body.article.id
            : `nw-${crypto.randomUUID()}`;
        article = {
          id: cleanId,
          title: String(body.article.title).trim().slice(0, 180),
          summary: String(body.article.summary ?? 'A new update is available. Tap to read.')
            .trim()
            .slice(0, 280),
          url: safeHttpUrl(body.article.url),
          source: String(body.article.source ?? 'Flick News Wire').trim().slice(0, 60),
          category: (['sports', 'nigeria', 'tech', 'world', 'official'].includes(
            String(body.article.category),
          )
            ? body.article.category
            : 'official') as WireCategory,
          image_url: safeHttpUrl(body.article.image_url),
        };
      } else {
        const cats: Array<'sports' | 'nigeria' | 'tech'> = ['sports', 'nigeria', 'tech'];
        const chosen = body.category && cats.includes(body.category)
          ? body.category
          : cats[Math.floor(Date.now() / (15 * 60 * 1000)) % cats.length];
        article = await fetchTopArticle(chosen);
      }

      if (!article) {
        logEvent('warn', 'no_article_available');
      } else {
        // 1. Persist source-of-truth News Wire item
        const { error: itemErr } = await adminClient
          .from('news_wire_items')
          .upsert(
            {
              id: article.id,
              title: article.title,
              summary: article.summary,
              url: article.url,
              source: article.source,
              category: article.category,
              image_url: article.image_url,
              audience: 'subscribed',
              published_by: auth.publisherId,
              published_at: new Date().toISOString(),
            },
            { onConflict: 'id', ignoreDuplicates: true },
          );
        if (itemErr) {
          throw new Error(`Failed to save news_wire_items row: ${itemErr.message}`);
        }

        // 2. Enqueue durable, idempotent outbox job (category = NEWS_WIRE only)
        const idempotencyKey = `news_wire:${article.id}`;
        const deepLink = `/news/read?id=${encodeURIComponent(article.id)}`;
        const { error: outboxErr } = await adminClient
          .from('notification_outbox')
          .upsert(
            {
              idempotency_key: idempotencyKey,
              category: 'NEWS_WIRE',
              source_record_id: article.id,
              audience_ref: 'subscribed',
              status: 'PENDING',
              payload_json: {
                title: 'FLICK NEWS WIRE',
                body: article.title || 'A new update is available. Tap to read.',
                newsWireId: article.id,
                deepLink,
                imageUrl: article.image_url,
                category: article.category,
              },
            },
            { onConflict: 'idempotency_key', ignoreDuplicates: true },
          );
        if (outboxErr) {
          throw new Error(`Failed to enqueue outbox event: ${outboxErr.message}`);
        }
        enqueuedId = article.id;
        logEvent('info', 'outbox_enqueued', { articleId: article.id, idempotencyKey });
      }
    }

    // 3. Atomically claim due outbox jobs (supports crash recovery + concurrency)
    const workerId = `edge-${crypto.randomUUID().slice(0, 8)}`;
    const limit = Math.max(1, Math.min(25, Number(body.maxJobs ?? 10)));
    const { data: jobs, error: claimErr } = await adminClient.rpc('claim_notification_outbox_jobs', {
      p_limit: limit,
      p_worker_id: workerId,
    });
    if (claimErr) {
      throw new Error(`Failed to claim outbox jobs: ${claimErr.message}`);
    }

    const claimed = (jobs ?? []) as OutboxRow[];
    const outcomes: Array<{ eventId: string; status: string; providerMessageId?: string | null }> = [];

    for (const job of claimed) {
      // Double-check category gate at dispatch boundary
      if (job.category !== 'NEWS_WIRE') {
        await adminClient
          .from('notification_outbox')
          .update({ status: 'CANCELLED', last_error: 'category_disabled', locked_at: null, locked_by: null, updated_at: new Date().toISOString() })
          .eq('event_id', job.event_id);
        outcomes.push({ eventId: job.event_id, status: 'CANCELLED' });
        continue;
      }

      const relPath = job.payload_json?.deepLink || `/news/read?id=${encodeURIComponent(job.source_record_id)}`;
      const launchUrl = `${APP_ORIGIN}${relPath}`;
      const deepLinkUrl = `flick://${relPath.replace(/^\/+/, '')}`;
      const title = (job.payload_json?.title || 'FLICK NEWS WIRE').slice(0, 80);
      const bodyText = (job.payload_json?.body || 'A new update is available. Tap to read.').slice(0, 180);

      try {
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
            contents: { en: bodyText },
            url: launchUrl,
            web_url: launchUrl,
            app_url: deepLinkUrl,
            collapse_id: job.source_record_id,
            external_id: job.idempotency_key,
            existing_android_channel_id: 'news',
            small_icon: 'ic_launcher',
            big_picture: job.payload_json?.imageUrl || undefined,
            android_accent_color: 'FFC5E863',
            android_visibility: 1,
            priority: 8,
            ttl: 86400,
            data: {
              type: 'news',
              kind: 'news',
              category: 'NEWS_WIRE',
              newsWireId: job.source_record_id,
              deepLink: relPath,
              url: relPath,
            },
          }),
        });

        const resText = await osRes.text();
        if (osRes.ok) {
          let providerMessageId: string | null = null;
          try {
            providerMessageId = (JSON.parse(resText) as { id?: string }).id ?? null;
          } catch {
            /* ignore */
          }
          await adminClient
            .from('notification_outbox')
            .update({
              status: 'ACCEPTED',
              provider_message_id: providerMessageId,
              last_error: null,
              locked_at: null,
              locked_by: null,
              updated_at: new Date().toISOString(),
            })
            .eq('event_id', job.event_id);
          logEvent('info', 'onesignal_accepted', { eventId: job.event_id, providerMessageId });
          outcomes.push({ eventId: job.event_id, status: 'ACCEPTED', providerMessageId });
        } else {
          const isRetryable = osRes.status === 429 || osRes.status >= 500;
          const exhausted = job.attempt_count >= job.max_attempts;
          const nextStatus = isRetryable && !exhausted ? 'RETRY' : 'FAILED';
          const nextRetryAt = new Date(Date.now() + backoffWithJitterMs(job.attempt_count)).toISOString();

          await adminClient
            .from('notification_outbox')
            .update({
              status: nextStatus,
              last_error: `HTTP ${osRes.status}: ${resText.slice(0, 300)}`,
              next_retry_at: nextRetryAt,
              locked_at: null,
              locked_by: null,
              updated_at: new Date().toISOString(),
            })
            .eq('event_id', job.event_id);
          logEvent(nextStatus === 'FAILED' ? 'error' : 'warn', 'onesignal_rejected', {
            eventId: job.event_id,
            httpStatus: osRes.status,
            nextStatus,
          });
          outcomes.push({ eventId: job.event_id, status: nextStatus });
        }
      } catch (err) {
        const exhausted = job.attempt_count >= job.max_attempts;
        const nextStatus = exhausted ? 'FAILED' : 'RETRY';
        const nextRetryAt = new Date(Date.now() + backoffWithJitterMs(job.attempt_count)).toISOString();
        await adminClient
          .from('notification_outbox')
          .update({
            status: nextStatus,
            last_error: (err as Error).message.slice(0, 300),
            next_retry_at: nextRetryAt,
            locked_at: null,
            locked_by: null,
            updated_at: new Date().toISOString(),
          })
          .eq('event_id', job.event_id);
        logEvent('error', 'dispatch_exception', { eventId: job.event_id, nextStatus, error: (err as Error).message });
        outcomes.push({ eventId: job.event_id, status: nextStatus });
      }
    }

    return new Response(
      JSON.stringify({ ok: true, enqueuedId, processed: outcomes.length, outcomes }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 },
    );
  } catch (e) {
    logEvent('error', 'handler_error', { error: (e as Error).message });
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
