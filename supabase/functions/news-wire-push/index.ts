import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

// Server-side News Wire push broadcaster.
// Call on a schedule (e.g. Supabase Cron / pg_cron every 15 min) so breaking Sports,
// Nigeria Local & Tech headlines push to Android/Web via OneSignal even when the app is
// minimized, force-closed, or after a device reboot.

const ONESIGNAL_APP_ID = Deno.env.get('ONESIGNAL_APP_ID') || '050ecfbd-c43d-453d-a578-2f3ece4649ea';
const ONESIGNAL_REST_API_KEY = Deno.env.get('ONESIGNAL_REST_API_KEY');
const APP_ORIGIN = (Deno.env.get('PUBLIC_APP_URL') ?? 'https://itzflick.vercel.app').replace(/\/$/, '');

interface WireArticle {
  id: string;
  title: string;
  url: string;
  source: string;
  category: 'sports' | 'nigeria' | 'tech';
  image: string | null;
}

function oneSignalAuthHeader(key: string): string {
  return key.startsWith('os_v2_') ? `Key ${key}` : `Basic ${key}`;
}

async function fetchTopArticle(category: 'sports' | 'nigeria' | 'tech'): Promise<WireArticle | null> {
  try {
    if (category === 'tech') {
      const res = await fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=5');
      if (!res.ok) return null;
      const j = await res.json();
      const hit = j?.hits?.[0];
      if (!hit?.title) return null;
      return {
        id: `hn-${hit.objectID}`,
        title: hit.title,
        url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
        source: 'Hacker News',
        category: 'tech',
        image: null,
      };
    }

    const sub = category === 'sports' ? 'soccer' : 'Nigeria';
    const res = await fetch(`https://www.reddit.com/r/${sub}/hot.json?limit=8`, {
      headers: { 'User-Agent': 'FlickNewsWire/1.0' },
    });
    if (!res.ok) return null;
    const j = await res.json();
    const child = (j?.data?.children ?? []).find(
      (c: { data?: { stickied?: boolean; over_18?: boolean; title?: string } }) =>
        c?.data && !c.data.stickied && !c.data.over_18 && Boolean(c.data.title),
    );
    if (!child?.data) return null;
    const d = child.data;
    const img =
      d.preview?.images?.[0]?.source?.url?.replace(/&amp;/g, '&') ||
      (typeof d.thumbnail === 'string' && d.thumbnail.startsWith('http') ? d.thumbnail : null);
    return {
      id: `rd-${d.id}`,
      title: d.title,
      url: d.url,
      source: d.subreddit_name_prefixed || sub,
      category,
      image: img,
    };
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (!ONESIGNAL_REST_API_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: 'ONESIGNAL_REST_API_KEY secret is missing' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 503 },
    );
  }

  try {
    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const requestedCat = body?.category as 'sports' | 'nigeria' | 'tech' | undefined;
    const categories: Array<'sports' | 'nigeria' | 'tech'> = ['sports', 'nigeria', 'tech'];
    const category = requestedCat && categories.includes(requestedCat)
      ? requestedCat
      : categories[Math.floor(Date.now() / (15 * 60 * 1000)) % categories.length];

    const article = await fetchTopArticle(category);
    if (!article) {
      return new Response(JSON.stringify({ ok: false, error: 'No fresh headline fetched' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 502,
      });
    }

    const heading =
      category === 'sports'
        ? 'Flick Sports Wire'
        : category === 'nigeria'
          ? 'Nigeria Local Wire'
          : 'Flick Tech Wire';
    const relPath = `/news/read?u=${encodeURIComponent(article.url)}&t=${encodeURIComponent(article.title)}&s=${encodeURIComponent(article.source)}`;

    const osRes = await fetch('https://onesignal.com/api/v1/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: oneSignalAuthHeader(ONESIGNAL_REST_API_KEY),
      },
      body: JSON.stringify({
        app_id: ONESIGNAL_APP_ID,
        included_segments: ['Subscribed Users'],
        headings: { en: heading },
        contents: { en: article.title },
        url: `${APP_ORIGIN}${relPath}`,
        web_url: `${APP_ORIGIN}${relPath}`,
        app_url: `flick://${relPath.replace(/^\/+/, '')}`,
        collapse_id: article.id,
        existing_android_channel_id: 'news',
        small_icon: 'ic_launcher',
        big_picture: article.image || undefined,
        android_accent_color: 'FFC5E863',
        android_visibility: 1,
        priority: 8,
        ttl: 14400,
        data: {
          type: 'news',
          kind: 'news',
          deepLink: relPath,
          url: relPath,
          source: article.source,
          articleId: article.id,
        },
      }),
    });

    const text = await osRes.text();
    return new Response(
      JSON.stringify({ ok: osRes.ok, status: osRes.status, article, response: text }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: osRes.ok ? 200 : 502 },
    );
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: (e as Error).message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 500,
    });
  }
});
