/**
 * Server-side aggregator for official public broadcaster YouTube RSS video feeds.
 * Zero scraping — uses standard public Atom RSS feeds published by broadcasters.
 */

export interface AggregatedNewsVideo {
  id: string;
  videoId: string;
  title: string;
  caption: string;
  category:
    | "Breaking News"
    | "World"
    | "Nigeria"
    | "Politics"
    | "Technology"
    | "Business"
    | "Sports"
    | "Entertainment"
    | "Education"
    | "Science";
  sourceLabel: string;
  publisherHandle: string;
  embedUrl: string;
  externalUrl: string;
  posterUrl: string | null;
  publishedAtIso: string;
  createdAtMs: number;
}

interface FeedSource {
  channelId: string;
  publisher: string;
  handle: string;
  defaultCategory: AggregatedNewsVideo["category"];
}

const PUBLIC_NEWS_VIDEO_FEEDS: readonly FeedSource[] = [
  { channelId: "UC16niRr50-MSBwiO3YDb3RA", publisher: "BBC News", handle: "bbcnews", defaultCategory: "World" },
  { channelId: "UCNye-wNBqNL5ZzHSJj3l8Bg", publisher: "Al Jazeera English", handle: "aljazeera", defaultCategory: "Breaking News" },
  { channelId: "UCknLrEdhRCp1aegoMqRaCZg", publisher: "DW News", handle: "dwnews", defaultCategory: "World" },
  { channelId: "UCQfwfsi5VrQ8yKZ-UWmAEFg", publisher: "France 24", handle: "france24", defaultCategory: "Politics" },
  { channelId: "UCEXGDNclvmg6RW0vipJYsTQ", publisher: "Channels Television", handle: "channelstv", defaultCategory: "Nigeria" },
  { channelId: "UCLA_DiR1FfKNvjuUpBHmylQ", publisher: "NASA", handle: "nasa", defaultCategory: "Science" },
  { channelId: "UCIALMKvObZNtJ6AmdCLP7Lg", publisher: "Bloomberg Television", handle: "bloomberg", defaultCategory: "Business" },
  { channelId: "UCsooa4yRKGN_zEE8iknghZA", publisher: "TED-Ed", handle: "teded", defaultCategory: "Education" },
  { channelId: "UChqUTb7kYRX8-EiaN3XFrSQ", publisher: "Reuters", handle: "reuters", defaultCategory: "Breaking News" },
  { channelId: "UCNAf1k0yIjyGu3k9BwAg3lg", publisher: "Sky Sports", handle: "skysports", defaultCategory: "Sports" },
];

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedItems: AggregatedNewsVideo[] = [];
let cachedAtMs = 0;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function classifyCategory(
  title: string,
  description: string,
  fallback: AggregatedNewsVideo["category"],
): AggregatedNewsVideo["category"] {
  const t = `${title} ${description}`.toLowerCase();
  if (/(nigeria|lagos|abuja|tinubu|naira|efcc|cbn|kano|port harcourt)/.test(t)) return "Nigeria";
  if (/(breaking|urgent|alert|just in|developing)/.test(t)) return "Breaking News";
  if (/(ai|artificial intelligence|tech|iphone|apple|google|microsoft|chip|cyber|startup|software|app\b)/.test(t)) return "Technology";
  if (/(nasa|space|rocket|orbit|climate|science|planet|research|physics|mars|moon)/.test(t)) return "Science";
  if (/(market|economy|inflation|stock|bank|trade|gdp|business|finance|oil|dollar)/.test(t)) return "Business";
  if (/(election|parliament|senate|president|minister|government|policy|diploma|vote|politics)/.test(t)) return "Politics";
  if (/(football|soccer|premier league|goal|match|champions|nba|tennis|olympic|sport|f1|afcon)/.test(t)) return "Sports";
  if (/(music|movie|film|festival|award|celebrity|concert|entertainment|culture|art)/.test(t)) return "Entertainment";
  if (/(explained|history|how |why |education|lesson|learn|study)/.test(t)) return "Education";
  return fallback;
}

function parseYouTubeAtom(xml: string, src: FeedSource): AggregatedNewsVideo[] {
  const out: AggregatedNewsVideo[] = [];
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const entry of entries.slice(0, 6)) {
    const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
    const pubMatch = entry.match(/<published>([^<]+)<\/published>/);
    const descMatch = entry.match(/<media:description>([\s\S]*?)<\/media:description>/);
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url="([^"]+)"/);

    const videoId = vidMatch?.[1]?.trim();
    const publishedAtIso = pubMatch?.[1]?.trim();
    if (!videoId || !publishedAtIso) continue;
    const createdAtMs = Date.parse(publishedAtIso);
    if (!Number.isFinite(createdAtMs)) continue;

    const title = decodeXmlEntities(titleMatch?.[1] || `${src.publisher} Video Report`);
    const rawDesc = decodeXmlEntities(descMatch?.[1] || "");
    const caption = rawDesc.slice(0, 180) || `${src.publisher} video update`;
    const posterUrl = thumbMatch?.[1] || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    out.push({
      id: `yt-${videoId}`,
      videoId,
      title,
      caption,
      category: classifyCategory(title, rawDesc, src.defaultCategory),
      sourceLabel: src.publisher,
      publisherHandle: src.handle,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1`,
      externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      posterUrl,
      publishedAtIso,
      createdAtMs,
    });
  }
  return out;
}

export async function fetchAggregatedPublicNewsVideos(forceRefresh = false): Promise<AggregatedNewsVideo[]> {
  if (!forceRefresh && cachedItems.length > 0 && Date.now() - cachedAtMs < CACHE_TTL_MS) {
    return cachedItems;
  }

  const results = await Promise.allSettled(
    PUBLIC_NEWS_VIDEO_FEEDS.map(async (src) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(src.channelId)}`;
        const res = await fetch(rssUrl, {
          signal: controller.signal,
          headers: { "User-Agent": "FlickNewsWire/1.0 (+https://itzflick.vercel.app)" },
        });
        if (!res.ok) return [];
        const xml = await res.text();
        return parseYouTubeAtom(xml, src);
      } catch {
        return [];
      } finally {
        clearTimeout(timeout);
      }
    }),
  );

  const seen = new Set<string>();
  const merged: AggregatedNewsVideo[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const item of r.value) {
      if (seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      merged.push(item);
    }
  }

  merged.sort((a, b) => b.createdAtMs - a.createdAtMs);
  if (merged.length > 0) {
    cachedItems = merged;
    cachedAtMs = Date.now();
  }
  return merged;
}

export async function handleNewsWireVideosMiddleware(
  req: { url?: string; method?: string; headers?: Record<string, string | string[] | undefined> },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (body: string) => void;
  },
): Promise<boolean> {
  const rawUrl = req.url || "";
  if (!rawUrl.startsWith("/api/newswire/videos")) return false;

  const url = new URL(rawUrl, "http://localhost");
  const refresh = url.searchParams.get("refresh") === "1";

  try {
    const videos = await fetchAggregatedPublicNewsVideos(refresh);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(
      JSON.stringify({
        videos,
        count: videos.length,
        fetchedAt: new Date().toISOString(),
        sources: PUBLIC_NEWS_VIDEO_FEEDS.map((s) => s.publisher),
      }),
    );
  } catch {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ videos: [], count: 0, fetchedAt: new Date().toISOString(), sources: [] }));
  }
  return true;
}
