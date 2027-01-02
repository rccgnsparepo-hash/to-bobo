import { fetchAggregatedPublicNewsVideos } from "./newsWireVideosHandler.js";

/**
 * Server-side Flick Discover Engine powered by the official YouTube Data API v3.
 *
 * Security:
 * - Reads YOUTUBE_API_KEY strictly from server-side environment variables.
 * - Never exposes credentials to the browser, Android APK, or Windows EXE.
 * - Admin mutations enforce server-side authorization via DISCOVER_ADMIN_SECRET
 *   or verified Supabase JWT role/email allow-list.
 *
 * Quota efficiency:
 * - Uses videos.list(chart=mostPopular) (1 unit) and uploads playlists UU... (1 unit)
 *   plus batched videos.list hydration (1 unit) instead of burning 100-unit search calls.
 * - Tracks estimated daily units (10,000 limit) and search calls (100/day limit)
 *   with strict caching and graceful RSS fallback when the API is unavailable.
 */

export interface DiscoverVideoItem {
  id: string;
  videoId: string;
  title: string;
  caption: string;
  category: string;
  origin: "youtube" | "flick_native";
  sourceLabel: string;
  embedUrl: string;
  externalUrl: string;
  posterUrl: string;
  posterLargeUrl?: string;
  creator: {
    id: string;
    name: string;
    handle: string;
    avatarUrl: string;
    verified?: boolean;
    subscriberCount?: string;
  };
  durationSec: number;
  durationFormatted: string;
  views: number;
  likes: number;
  comments: number;
  isShort: boolean;
  publishedAtIso: string;
  createdAtMs: number;
  tags?: string[];
  statsAvailable?: boolean;
}

export interface DiscoverChannelConfig {
  id: string;
  name: string;
  handle: string;
  category: string;
  region: string;
  enabled: boolean;
  featured: boolean;
  blocked: boolean;
  bio: string;
  subscriberCount: string;
  avatarUrl: string;
}

export interface DiscoverAdminWeights {
  categoryAffinity: number;
  followedCreator: number;
  freshness: number;
  engagement: number;
  regionalRelevance: number;
  exposurePenalty: number;
}

const DISCOVER_CATEGORIES = [
  "For You",
  "Trending",
  "Comedy",
  "Challenges",
  "Gaming",
  "Streamers",
  "Football",
  "Sports",
  "Music",
  "Dance",
  "Entertainment",
  "Technology",
  "Science",
  "Education",
  "Lifestyle",
  "Fashion",
  "Movies",
  "Documentaries",
  "News",
  "Business",
  "Travel",
  "Food",
  "Fitness",
  "Podcasts",
  "Africa",
  "Nigeria",
  "World",
] as const;

const DEFAULT_CHANNELS: DiscoverChannelConfig[] = [
  {
    id: "UCX6OQ3DkcsbYNE6H8uQQuVA",
    name: "MrBeast",
    handle: "@MrBeast",
    category: "Challenges",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Large-scale challenges, stunts, and giveaways.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCWsDFcIhY2DBi3GB5uykGXA",
    name: "IShowSpeed",
    handle: "@IShowSpeed",
    category: "Streamers",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Live travel streams, football reactions, and viral moments.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCvC8D_n8l-8qH0c-v4Q2uFw",
    name: "Kai Cenat Live",
    handle: "@KaiCenatLive",
    category: "Streamers",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Stream highlights, AMP moments, and guest linkups.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCDogdKl7t7NHzQ95aEwkdMw",
    name: "Sidemen",
    handle: "@Sidemen",
    category: "Challenges",
    region: "UK",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Sidemen Sundays, gameshows, and group challenges.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCN6hR8v3h1l7H7mP2cN3G5A",
    name: "AMP",
    handle: "@AMPEXCLUSIVE",
    category: "Entertainment",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Group challenges, travel vlogs, and comedy.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UChI4L8mD_2gL-lX0J6P5nCg",
    name: "Beta Squad",
    handle: "@BetaSquad",
    category: "Comedy",
    region: "UK",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Funny challenges, guess-the-person games, and vlogs.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCm4R3V_vA7XkH-U7W8o2Esg",
    name: "Mark Angel Comedy",
    handle: "@MarkAngelComedy",
    category: "Nigeria",
    region: "NG",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Popular Nigerian comedy skits and entertainment.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCG5qGWdu8nIRZqJ_GgPRQ-Q",
    name: "Premier League",
    handle: "@premierleague",
    category: "Football",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Official match highlights, goals, and football moments.",
    subscriberCount: "Official League",
    avatarUrl: "",
  },
  {
    id: "UCBJycsmduvYEL83R_U4JriQ",
    name: "Marques Brownlee",
    handle: "@mkbhd",
    category: "Technology",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Tech reviews, smartphones, and hardware breakdowns.",
    subscriberCount: "YouTube Creator",
    avatarUrl: "",
  },
  {
    id: "UCsooa4yRKGN_zEE8iknghZA",
    name: "TED-Ed",
    handle: "@TEDEd",
    category: "Education",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Animated explainers on science, history, and big ideas.",
    subscriberCount: "Educational",
    avatarUrl: "",
  },
  {
    id: "UCsXVk37bltHxD1rDPwtNM8Q",
    name: "Kurzgesagt – In a Nutshell",
    handle: "@kurzgesagt",
    category: "Science",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Deep-dive science animation exploring the universe.",
    subscriberCount: "Educational",
    avatarUrl: "",
  },
  {
    id: "UCEXGDNclvmg6RW0vipJYsTQ",
    name: "Channels Television",
    handle: "@channelstv",
    category: "News",
    region: "NG",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "Nigerian news, politics, business, and live reports.",
    subscriberCount: "Broadcaster",
    avatarUrl: "",
  },
  {
    id: "UC16niRr50-MSBwiO3YDb3RA",
    name: "BBC News",
    handle: "@BBCNews",
    category: "World",
    region: "Global",
    enabled: true,
    featured: true,
    blocked: false,
    bio: "International news, Africa coverage, and documentaries.",
    subscriberCount: "Broadcaster",
    avatarUrl: "",
  },
  {
    id: "UCNAf1k0yIjyGu3k9BwAg3lg",
    name: "Sky Sports",
    handle: "@SkySports",
    category: "Sports",
    region: "Global",
    enabled: true,
    featured: false,
    blocked: false,
    bio: "Sports highlights, football debate, and match previews.",
    subscriberCount: "Broadcaster",
    avatarUrl: "",
  },
];

let configuredChannels: DiscoverChannelConfig[] = DEFAULT_CHANNELS.map((c) => ({ ...c }));
let adminWeights: DiscoverAdminWeights = {
  categoryAffinity: 2.1,
  followedCreator: 26,
  freshness: 14,
  engagement: 10,
  regionalRelevance: 5,
  exposurePenalty: 22,
};

let quotaUnitsUsedToday = 0;
let searchRequestsToday = 0;
let lastQuotaResetDate = new Date().toISOString().slice(0, 10);
let lastIngestedAt = new Date().toISOString();
const ingestionErrors: Array<{ source: string; message: string; at: string }> = [];

function getYoutubeApiKey(): string {
  return (process.env.YOUTUBE_API_KEY || "").trim();
}

function resetQuotaIfNewDay(): void {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== lastQuotaResetDate) {
    quotaUnitsUsedToday = 0;
    searchRequestsToday = 0;
    lastQuotaResetDate = today;
  }
}

function trackQuota(units: number, isSearch = false): void {
  resetQuotaIfNewDay();
  quotaUnitsUsedToday += units;
  if (isSearch) searchRequestsToday += 1;
}

function recordError(source: string, message: string): void {
  ingestionErrors.unshift({
    source,
    message: message.slice(0, 180),
    at: new Date().toISOString(),
  });
  if (ingestionErrors.length > 20) ingestionErrors.length = 20;
}

interface CacheEntry<T> {
  items: T;
  timestamp: number;
}

const CACHE = {
  feed: new Map<string, CacheEntry<DiscoverVideoItem[]>>(),
  trending: null as CacheEntry<DiscoverVideoItem[]> | null,
  search: new Map<string, CacheEntry<DiscoverVideoItem[]>>(),
  channelMeta: new Map<string, CacheEntry<{ avatarUrl: string; subscriberCount: string; bio: string }>>(),
};

const TTL_FEED_MS = 25 * 60 * 1000;
const TTL_TRENDING_MS = 12 * 60 * 1000;
const TTL_SEARCH_MS = 60 * 60 * 1000;
const TTL_CHANNEL_META_MS = 6 * 60 * 60 * 1000;

function parseDurationSec(isoDuration?: string): number {
  if (!isoDuration) return 0;
  const match = isoDuration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  const hours = parseInt(match[1] || "0", 10);
  const minutes = parseInt(match[2] || "0", 10);
  const seconds = parseInt(match[3] || "0", 10);
  return hours * 3600 + minutes * 60 + seconds;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "LIVE";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const sStr = s < 10 ? `0${s}` : `${s}`;
  if (h > 0) {
    const mStr = m < 10 ? `0${m}` : `${m}`;
    return `${h}:${mStr}:${sStr}`;
  }
  return `${m}:${sStr}`;
}

function formatCompactCount(raw: string | undefined): string {
  const num = parseInt(raw || "0", 10);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (num >= 1_000) return `${Math.round(num / 1_000)}K`;
  return String(num);
}

function classifyCategory(
  title: string,
  description: string,
  channelTitle: string,
  fallback = "Entertainment",
): string {
  const combined = `${title} ${description} ${channelTitle}`.toLowerCase();
  if (/(mrbeast|challenge|giveaway|sidemen|20 v 1|last to leave|try not to)/.test(combined))
    return "Challenges";
  if (/(ishowspeed|kai cenat|fanum|twitch|stream highlight|kick stream|livestream|streamer)/.test(combined))
    return "Streamers";
  if (/(gaming|gameplay|minecraft|gta|fortnite|playstation|xbox|nintendo|roblox|eafc|fc 2)/.test(combined))
    return "Gaming";
  if (/(football|soccer|premier league|champions league|goal|haaland|ronaldo|messi|afcon|super eagles|arsenal|chelsea|man utd|barcelona|real madrid)/.test(combined))
    return "Football";
  if (/(nba|ufc|f1|formula 1|boxing|tennis|olympic|cricket|sport)/.test(combined)) return "Sports";
  if (/(comedy|funny|skit|prank|jokes|laugh|mark angel|broda shaggi|sabinus|beta squad)/.test(combined))
    return "Comedy";
  if (/(music|song|official video|lyric|remix|afrobeats|burna|wizkid|asake|rema|davido|album)/.test(combined))
    return "Music";
  if (/(dance|choreography|afrodance)/.test(combined)) return "Dance";
  if (/(tech|apple|iphone|google|samsung|mkbhd|gadget|laptop|review|android|artificial intelligence|robot)/.test(combined))
    return "Technology";
  if (/(science|physics|space|nasa|mars|universe|kurzgesagt|biology|chemistry|quantum)/.test(combined))
    return "Science";
  if (/(documentary|inside the|full doc|untold story)/.test(combined)) return "Documentaries";
  if (/(learn|history|how to|education|lesson|explained|ted-ed|facts)/.test(combined))
    return "Education";
  if (/(lagos|abuja|nigeria|naira|nollywood|yoruba|igbo|hausa|channelstv)/.test(combined))
    return "Nigeria";
  if (/(africa|african|ghana|kenya|south africa|ethiopia|egypt)/.test(combined)) return "Africa";
  if (/(podcast|interview|talk show|episode)/.test(combined)) return "Podcasts";
  if (/(food|recipe|taste|restaurant|cooking|street food|jollof)/.test(combined)) return "Food";
  if (/(fitness|workout|gym|exercise|calisthenics)/.test(combined)) return "Fitness";
  if (/(fashion|outfit|style|streetwear|sneaker|runway)/.test(combined)) return "Fashion";
  if (/(travel|trip|explore|vlog|country|hotel|flight)/.test(combined)) return "Travel";
  if (/(movie|film|trailer|cinema|teaser|marvel|netflix)/.test(combined)) return "Movies";
  if (/(business|finance|crypto|stocks|economy|market|startup|entrepreneur)/.test(combined))
    return "Business";
  if (/(news|breaking|report|politics|president|parliament|senate)/.test(combined)) return "News";
  if (/(lifestyle|day in the life|routine|apartment tour)/.test(combined)) return "Lifestyle";
  return fallback;
}

function getBlockedChannelIds(): Set<string> {
  return new Set(configuredChannels.filter((c) => c.blocked).map((c) => c.id));
}

function mapYouTubeVideoItem(raw: any, defaultCategory?: string): DiscoverVideoItem | null {
  const videoId = typeof raw.id === "string" ? raw.id : raw.id?.videoId;
  if (!videoId) return null;

  const snippet = raw.snippet || {};
  const stats = raw.statistics || {};
  const content = raw.contentDetails || {};
  const status = raw.status || {};

  // Skip explicitly unembeddable videos
  if (status.embeddable === false) return null;

  const channelId = snippet.channelId || "";
  if (getBlockedChannelIds().has(channelId)) return null;

  const title = String(snippet.title || "Untitled Video").trim();
  const description = String(snippet.description || "").trim();
  const channelTitle = String(snippet.channelTitle || "YouTube Creator").trim();
  const publishedAtIso = snippet.publishedAt || new Date().toISOString();
  const createdAtMs = Date.parse(publishedAtIso) || Date.now();

  const durationSec = parseDurationSec(content.duration);
  const isShort =
    (durationSec > 0 && durationSec <= 75) || /#shorts?\b/i.test(title);

  const thumbs = snippet.thumbnails || {};
  const posterUrl =
    thumbs.high?.url ||
    thumbs.medium?.url ||
    thumbs.standard?.url ||
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const posterLargeUrl =
    thumbs.maxres?.url || thumbs.standard?.url || thumbs.high?.url || posterUrl;

  const category =
    defaultCategory && defaultCategory !== "For You" && defaultCategory !== "Trending"
      ? defaultCategory
      : classifyCategory(title, description, channelTitle, "Entertainment");

  const configured = configuredChannels.find((c) => c.id === channelId);
  const cachedMeta = CACHE.channelMeta.get(channelId)?.items;
  const views = parseInt(stats.viewCount || "0", 10) || 0;
  const likes = parseInt(stats.likeCount || "0", 10) || 0;
  const comments = parseInt(stats.commentCount || "0", 10) || 0;

  return {
    id: `yt_${videoId}`,
    videoId,
    title,
    caption: description.slice(0, 260) || title,
    category,
    origin: "youtube",
    sourceLabel: "YouTube",
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1&rel=0&playsinline=1`,
    externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    posterUrl,
    posterLargeUrl,
    creator: {
      id: channelId || "unknown",
      name: channelTitle,
      handle:
        configured?.handle ||
        `@${channelTitle.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24) || "creator"}`,
      avatarUrl: cachedMeta?.avatarUrl || configured?.avatarUrl || "",
      verified: Boolean(configured?.featured),
      subscriberCount: cachedMeta?.subscriberCount || configured?.subscriberCount || "",
    },
    durationSec,
    durationFormatted: durationSec > 0 ? formatDuration(durationSec) : "VIDEO",
    views,
    likes,
    comments,
    isShort,
    publishedAtIso,
    createdAtMs,
    tags: Array.isArray(snippet.tags) ? snippet.tags.slice(0, 12) : [],
    statsAvailable: Boolean(stats.viewCount),
  };
}

/**
 * Hydrates real channel avatars and subscriber counts in a single batched 1-unit API call.
 */
async function hydrateChannelMeta(channelIds: string[]): Promise<void> {
  const apiKey = getYoutubeApiKey();
  if (!apiKey) return;
  const now = Date.now();
  const missing = Array.from(new Set(channelIds)).filter((id) => {
    if (!id.startsWith("UC")) return false;
    const hit = CACHE.channelMeta.get(id);
    return !hit || now - hit.timestamp > TTL_CHANNEL_META_MS;
  });
  if (missing.length === 0) return;

  try {
    const batch = missing.slice(0, 50);
    const url = new URL("https://www.googleapis.com/youtube/v3/channels");
    url.searchParams.set("part", "snippet,statistics");
    url.searchParams.set("id", batch.join(","));
    url.searchParams.set("key", apiKey);
    const res = await fetch(url.toString());
    trackQuota(1);
    if (!res.ok) return;
    const data = await res.json();
    for (const ch of data.items || []) {
      const id = ch.id;
      if (!id) continue;
      const meta = {
        avatarUrl:
          ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url || "",
        subscriberCount: formatCompactCount(ch.statistics?.subscriberCount),
        bio: String(ch.snippet?.description || "").slice(0, 180),
      };
      CACHE.channelMeta.set(id, { items: meta, timestamp: now });
      const existing = configuredChannels.find((c) => c.id === id);
      if (existing) {
        if (meta.avatarUrl) existing.avatarUrl = meta.avatarUrl;
        if (meta.subscriberCount) existing.subscriberCount = meta.subscriberCount;
        if (meta.bio && !existing.bio) existing.bio = meta.bio;
      }
    }
  } catch (err: any) {
    recordError("channels.list", err?.message || "Failed to hydrate channel metadata");
  }
}

export async function fetchPopularYouTubeVideos(
  regionCode = "US",
  videoCategoryId?: string,
  limit = 24,
): Promise<DiscoverVideoItem[]> {
  const apiKey = getYoutubeApiKey();
  if (!apiKey) return [];

  const url = new URL("https://www.googleapis.com/youtube/v3/videos");
  url.searchParams.set("part", "snippet,contentDetails,statistics,status");
  url.searchParams.set("chart", "mostPopular");
  url.searchParams.set("regionCode", regionCode);
  url.searchParams.set("maxResults", String(Math.min(limit, 50)));
  if (videoCategoryId) url.searchParams.set("videoCategoryId", videoCategoryId);
  url.searchParams.set("key", apiKey);

  try {
    const res = await fetch(url.toString());
    trackQuota(1);
    if (!res.ok) {
      const txt = await res.text();
      recordError(`videos.mostPopular:${regionCode}`, `HTTP ${res.status}: ${txt.slice(0, 120)}`);
      return [];
    }
    const data = await res.json();
    const mapped: DiscoverVideoItem[] = [];
    for (const raw of data.items || []) {
      const item = mapYouTubeVideoItem(raw);
      if (item) mapped.push(item);
    }
    return mapped;
  } catch (err: any) {
    recordError(`videos.mostPopular:${regionCode}`, err?.message || "Network error");
    return [];
  }
}

export async function fetchChannelUploads(
  channelId: string,
  category?: string,
  limit = 6,
): Promise<DiscoverVideoItem[]> {
  const apiKey = getYoutubeApiKey();
  if (!apiKey || !channelId.startsWith("UC")) return [];

  const uploadsPlaylistId = `UU${channelId.slice(2)}`;
  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
    url.searchParams.set("part", "contentDetails");
    url.searchParams.set("playlistId", uploadsPlaylistId);
    url.searchParams.set("maxResults", String(Math.min(limit, 25)));
    url.searchParams.set("key", apiKey);

    const res = await fetch(url.toString());
    trackQuota(1);
    if (!res.ok) return [];
    const data = await res.json();
    const videoIds = (data.items || [])
      .map((it: any) => it.contentDetails?.videoId)
      .filter(Boolean);
    if (videoIds.length === 0) return [];

    const detailUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    detailUrl.searchParams.set("part", "snippet,contentDetails,statistics,status");
    detailUrl.searchParams.set("id", videoIds.join(","));
    detailUrl.searchParams.set("key", apiKey);

    const detailRes = await fetch(detailUrl.toString());
    trackQuota(1);
    if (!detailRes.ok) return [];
    const detailData = await detailRes.json();
    const out: DiscoverVideoItem[] = [];
    for (const raw of detailData.items || []) {
      const mapped = mapYouTubeVideoItem(raw, category);
      if (mapped) out.push(mapped);
    }
    return out;
  } catch (err: any) {
    recordError(`playlistItems:${channelId}`, err?.message || "Network error");
    return [];
  }
}

export async function searchYouTubeVideos(
  query: string,
  category?: string,
  limit = 16,
  order: "relevance" | "date" | "viewCount" = "relevance",
  durationFilter?: "short" | "medium" | "long",
): Promise<DiscoverVideoItem[]> {
  const apiKey = getYoutubeApiKey();
  const normalizedQ = query.trim().toLowerCase();
  if (!normalizedQ) return [];

  const cacheKey = `${normalizedQ}_${category || "all"}_${order}_${durationFilter || "any"}`;
  const cached = CACHE.search.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < TTL_SEARCH_MS) {
    return cached.items;
  }

  resetQuotaIfNewDay();
  // Protect the 100 searches/day quota — reserve last 5 calls and fall back gracefully to cached items
  if (!apiKey || searchRequestsToday >= 95) {
    if (!apiKey) recordError("search.list", "YOUTUBE_API_KEY not configured on server");
    return searchCachedFallback(normalizedQ, category);
  }

  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.searchParams.set("part", "snippet");
    url.searchParams.set("q", query.trim());
    url.searchParams.set("type", "video");
    url.searchParams.set("videoEmbeddable", "true");
    url.searchParams.set("safeSearch", "moderate");
    url.searchParams.set("order", order);
    url.searchParams.set("maxResults", String(Math.min(limit, 25)));
    if (durationFilter) url.searchParams.set("videoDuration", durationFilter);
    url.searchParams.set("key", apiKey);

    const res = await fetch(url.toString());
    trackQuota(100, true);
    if (!res.ok) {
      const txt = await res.text();
      recordError("search.list", `HTTP ${res.status}: ${txt.slice(0, 120)}`);
      return searchCachedFallback(normalizedQ, category);
    }
    const data = await res.json();
    const videoIds = (data.items || []).map((it: any) => it.id?.videoId).filter(Boolean);
    if (videoIds.length === 0) return [];

    const detailUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    detailUrl.searchParams.set("part", "snippet,contentDetails,statistics,status");
    detailUrl.searchParams.set("id", videoIds.join(","));
    detailUrl.searchParams.set("key", apiKey);

    const detailRes = await fetch(detailUrl.toString());
    trackQuota(1);
    if (!detailRes.ok) return searchCachedFallback(normalizedQ, category);
    const detailData = await detailRes.json();

    const out: DiscoverVideoItem[] = [];
    for (const raw of detailData.items || []) {
      const mapped = mapYouTubeVideoItem(raw, category);
      if (mapped) out.push(mapped);
    }
    await hydrateChannelMeta(out.map((i) => i.creator.id));
    for (const it of out) {
      const meta = CACHE.channelMeta.get(it.creator.id)?.items;
      if (meta?.avatarUrl) it.creator.avatarUrl = meta.avatarUrl;
      if (meta?.subscriberCount) it.creator.subscriberCount = meta.subscriberCount;
    }

    CACHE.search.set(cacheKey, { items: out, timestamp: Date.now() });
    return out;
  } catch (err: any) {
    recordError("search.list", err?.message || "Network error");
    return searchCachedFallback(normalizedQ, category);
  }
}

function searchCachedFallback(q: string, category?: string): DiscoverVideoItem[] {
  const pool: DiscoverVideoItem[] = [];
  const seen = new Set<string>();
  CACHE.feed.forEach((entry) => {
    for (const it of entry.items) {
      if (!seen.has(it.videoId)) {
        seen.add(it.videoId);
        pool.push(it);
      }
    }
  });
  return pool.filter((it) => {
    const matchText =
      it.title.toLowerCase().includes(q) ||
      it.creator.name.toLowerCase().includes(q) ||
      it.category.toLowerCase().includes(q);
    const matchCat = !category || it.category.toLowerCase() === category.toLowerCase();
    return matchText && matchCat;
  });
}

async function fetchRssFallbackItems(category: string): Promise<DiscoverVideoItem[]> {
  try {
    const rssVideos = await fetchAggregatedPublicNewsVideos(false);
    return rssVideos
      .map((v): DiscoverVideoItem => ({
        id: `yt_${v.videoId}`,
        videoId: v.videoId,
        title: v.title,
        caption: v.caption,
        category: v.category,
        origin: "youtube",
        sourceLabel: "YouTube",
        embedUrl: `https://www.youtube-nocookie.com/embed/${v.videoId}?enablejsapi=1&rel=0&playsinline=1`,
        externalUrl: v.externalUrl,
        posterUrl: v.posterUrl || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        posterLargeUrl: v.posterUrl || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        creator: {
          id: v.publisherHandle,
          name: v.sourceLabel,
          handle: `@${v.publisherHandle}`,
          avatarUrl: "",
          verified: true,
        },
        durationSec: 0,
        durationFormatted: "VIDEO",
        views: 0,
        likes: 0,
        comments: 0,
        isShort: false,
        publishedAtIso: v.publishedAtIso,
        createdAtMs: v.createdAtMs,
        statsAvailable: false,
      }))
      .filter(
        (v) =>
          category === "For You" ||
          category === "Trending" ||
          v.category.toLowerCase() === category.toLowerCase(),
      );
  } catch {
    return [];
  }
}

const CATEGORY_VIDEO_CATEGORY_ID: Record<string, string> = {
  Music: "10",
  Gaming: "20",
  Sports: "17",
  Football: "17",
  Comedy: "23",
  Entertainment: "24",
  News: "25",
  Technology: "28",
  Science: "28",
  Education: "27",
  Movies: "1",
  Travel: "19",
};

function getCategorySearchTerms(category: string): string[] {
  switch (category) {
    case "Challenges":
      return ["MrBeast challenge", "Sidemen Sunday", "Beta Squad challenge"];
    case "Streamers":
      return ["IShowSpeed highlights", "Kai Cenat highlights", "AMP stream moments"];
    case "Comedy":
      return ["Mark Angel Comedy", "Broda Shaggi skit", "Beta Squad funny"];
    case "Gaming":
      return ["gaming highlights", "Minecraft build", "EA FC goals"];
    case "Football":
      return ["Premier League highlights", "Champions League goals", "AFCON highlights"];
    case "Sports":
      return ["NBA highlights", "Formula 1 highlights", "UFC highlights"];
    case "Music":
      return ["Afrobeats official music video", "live music performance"];
    case "Dance":
      return ["Afrodance choreography", "dance challenge"];
    case "Technology":
      return ["MKBHD tech review", "new smartphone review", "AI hardware"];
    case "Science":
      return ["Kurzgesagt explained", "NASA space discovery"];
    case "Education":
      return ["TED-Ed explained", "history documentary short"];
    case "Nigeria":
      return ["Nigeria trending entertainment", "Lagos street food", "Nigerian comedy"];
    case "Africa":
      return ["Africa culture music", "African creator vlog"];
    case "Fashion":
      return ["streetwear fashion lookbook", "sneaker review"];
    case "Movies":
      return ["official movie trailer", "film breakdown"];
    case "Documentaries":
      return ["mini documentary", "untold story documentary"];
    case "Business":
      return ["startup founder story", "global business explained"];
    case "Travel":
      return ["travel vlog Lagos Africa", "world travel vlog"];
    case "Food":
      return ["street food tour", "cooking recipe quick"];
    case "Fitness":
      return ["calisthenics workout", "home workout routine"];
    case "Podcasts":
      return ["youth culture podcast clip", "creator interview"];
    case "Lifestyle":
      return ["day in the life vlog", "creator setup tour"];
    default:
      return [`${category} trending video`];
  }
}

export async function getDiscoverFeed(
  category = "For You",
  page = 1,
  forceRefresh = false,
): Promise<{
  items: DiscoverVideoItem[];
  total: number;
  page: number;
  category: string;
  source: "youtube_api" | "rss_fallback" | "cache";
}> {
  const normCat = category.trim() || "For You";
  const cacheKey = `${normCat.toLowerCase()}_p${page}`;
  const now = Date.now();
  const cached = CACHE.feed.get(cacheKey);

  if (!forceRefresh && cached && now - cached.timestamp < TTL_FEED_MS) {
    return {
      items: cached.items,
      total: cached.items.length,
      page,
      category: normCat,
      source: "cache",
    };
  }

  let collected: DiscoverVideoItem[] = [];
  let usedYoutubeApi = false;
  const apiKey = getYoutubeApiKey();

  if (apiKey) {
    if (normCat === "For You" || normCat === "Trending") {
      // Cost-efficient ingestion: 2 chart calls + featured creator uploads playlists (1 unit each)
      const [usVids, ngVids] = await Promise.all([
        fetchPopularYouTubeVideos("US", undefined, 16),
        fetchPopularYouTubeVideos("NG", undefined, 14),
      ]);
      const featuredEnabled = configuredChannels
        .filter((c) => c.enabled && !c.blocked && c.featured)
        .slice(0, 6);
      const creatorResults = await Promise.allSettled(
        featuredEnabled.map((c) => fetchChannelUploads(c.id, c.category, 3)),
      );
      const creatorItems: DiscoverVideoItem[] = [];
      for (const r of creatorResults) {
        if (r.status === "fulfilled") creatorItems.push(...r.value);
      }

      // Interleave creator uploads with popular US & NG videos
      const maxLen = Math.max(creatorItems.length, usVids.length, ngVids.length);
      for (let i = 0; i < maxLen; i++) {
        if (creatorItems[i]) collected.push(creatorItems[i]);
        if (ngVids[i]) collected.push(ngVids[i]);
        if (usVids[i]) collected.push(usVids[i]);
      }
      if (collected.length > 0) usedYoutubeApi = true;
    } else {
      // First pull configured channels in this category (cheap 1-unit calls)
      const catChannels = configuredChannels.filter(
        (c) => c.enabled && !c.blocked && c.category.toLowerCase() === normCat.toLowerCase(),
      );
      if (catChannels.length > 0) {
        const resList = await Promise.allSettled(
          catChannels.map((c) => fetchChannelUploads(c.id, normCat, 8)),
        );
        for (const r of resList) {
          if (r.status === "fulfilled") collected.push(...r.value);
        }
      }

      // Next pull videos.list by videoCategoryId where available (only 1 unit!)
      const ytCatId = CATEGORY_VIDEO_CATEGORY_ID[normCat];
      if (ytCatId && collected.length < 18) {
        const region = normCat === "Nigeria" || normCat === "Africa" ? "NG" : "US";
        const chartItems = await fetchPopularYouTubeVideos(region, ytCatId, 16);
        collected.push(
          ...chartItems.map((it) => ({
            ...it,
            category: normCat,
          })),
        );
      }

      // Only invoke 100-unit search when truly needed and quota allows
      if (collected.length < 8 && searchRequestsToday < 80) {
        const terms = getCategorySearchTerms(normCat);
        const query = terms[(page - 1) % terms.length] || terms[0];
        const searched = await searchYouTubeVideos(query, normCat, 16);
        collected.push(...searched);
      }
      if (collected.length > 0) usedYoutubeApi = true;
    }
  }

  let source: "youtube_api" | "rss_fallback" = usedYoutubeApi ? "youtube_api" : "rss_fallback";
  if (collected.length === 0) {
    collected = await fetchRssFallbackItems(normCat);
    source = "rss_fallback";
  }

  // Hydrate real channel avatars & subscriber counts in 1 batched call
  if (apiKey && collected.length > 0) {
    await hydrateChannelMeta(collected.map((i) => i.creator.id));
    for (const it of collected) {
      const meta = CACHE.channelMeta.get(it.creator.id)?.items;
      if (meta?.avatarUrl) it.creator.avatarUrl = meta.avatarUrl;
      if (meta?.subscriberCount) it.creator.subscriberCount = meta.subscriberCount;
    }
  }

  // Deduplicate by videoId and exclude blocked channels
  const blocked = getBlockedChannelIds();
  const seen = new Set<string>();
  const deduped: DiscoverVideoItem[] = [];
  for (const item of collected) {
    if (!item.videoId || seen.has(item.videoId) || blocked.has(item.creator.id)) continue;
    seen.add(item.videoId);
    deduped.push(item);
  }

  // Apply simple pagination slice if client asks for page > 1 from the cached pool
  const startOffset = (Math.max(1, page) - 1) * 18;
  const resultItems = page > 1 && deduped.length > startOffset ? deduped.slice(startOffset) : deduped;

  if (resultItems.length > 0) {
    CACHE.feed.set(cacheKey, { items: resultItems, timestamp: now });
    lastIngestedAt = new Date().toISOString();
  }

  return {
    items: resultItems,
    total: resultItems.length,
    page,
    category: normCat,
    source,
  };
}

export async function getTrendingVideos(): Promise<{
  items: DiscoverVideoItem[];
  source: "youtube_api" | "rss_fallback";
}> {
  const now = Date.now();
  if (CACHE.trending && now - CACHE.trending.timestamp < TTL_TRENDING_MS) {
    return { items: CACHE.trending.items, source: "youtube_api" };
  }

  const [usTrends, ngTrends] = await Promise.all([
    fetchPopularYouTubeVideos("US", undefined, 20),
    fetchPopularYouTubeVideos("NG", undefined, 16),
  ]);

  const seen = new Set<string>();
  const merged: DiscoverVideoItem[] = [];
  const maxLen = Math.max(usTrends.length, ngTrends.length);
  for (let i = 0; i < maxLen; i++) {
    for (const src of [ngTrends[i], usTrends[i]]) {
      if (src && !seen.has(src.videoId)) {
        seen.add(src.videoId);
        merged.push(src);
      }
    }
  }

  if (merged.length > 0) {
    await hydrateChannelMeta(merged.map((m) => m.creator.id));
    for (const it of merged) {
      const meta = CACHE.channelMeta.get(it.creator.id)?.items;
      if (meta?.avatarUrl) it.creator.avatarUrl = meta.avatarUrl;
      if (meta?.subscriberCount) it.creator.subscriberCount = meta.subscriberCount;
    }
    CACHE.trending = { items: merged, timestamp: now };
    return { items: merged, source: "youtube_api" };
  }

  const fallback = await fetchRssFallbackItems("Trending");
  return { items: fallback, source: "rss_fallback" };
}

export async function getDiscoverCreators() {
  const active = configuredChannels.filter((c) => c.enabled && !c.blocked);
  await hydrateChannelMeta(active.map((c) => c.id));
  return active.map((c) => {
    const meta = CACHE.channelMeta.get(c.id)?.items;
    return {
      id: c.id,
      name: c.name,
      handle: c.handle,
      avatarUrl: meta?.avatarUrl || c.avatarUrl || "",
      category: c.category,
      bio: meta?.bio || c.bio,
      subscriberCount: meta?.subscriberCount || c.subscriberCount,
      verified: c.featured,
      featured: c.featured,
      region: c.region,
      channelUrl: `https://www.youtube.com/channel/${c.id}`,
    };
  });
}

export function getDiscoverAdminStatus() {
  resetQuotaIfNewDay();
  const cacheItemCount = Array.from(CACHE.feed.values()).reduce(
    (sum, entry) => sum + entry.items.length,
    0,
  );
  return {
    apiConfigured: Boolean(getYoutubeApiKey()),
    quotaUsedEstimated: quotaUnitsUsedToday,
    quotaLimitDaily: 10000,
    searchRequestsToday,
    searchLimitDaily: 100,
    cacheItemCount,
    cachedCollections: CACHE.feed.size,
    lastIngestedAt,
    configuredChannelsCount: configuredChannels.filter((c) => c.enabled && !c.blocked).length,
    blockedChannelsCount: configuredChannels.filter((c) => c.blocked).length,
    categoriesCount: DISCOVER_CATEGORIES.length,
    activeSources: [
      getYoutubeApiKey()
        ? "YouTube Data API v3 (videos.list, playlistItems.list, channels.list, search.list)"
        : "YouTube Data API v3 (not configured — using RSS fallback)",
      "Official Broadcaster Public Atom Feeds (fallback)",
      "Flick Native Creator Videos (Supabase posts)",
    ],
    ingestionErrors: ingestionErrors.slice(0, 10),
    weights: { ...adminWeights },
    channels: configuredChannels.map((c) => ({ ...c })),
  };
}

function isAuthorizedAdminRequest(
  headers?: Record<string, string | string[] | undefined>,
): { ok: boolean; reason?: string } {
  const secret = (process.env.DISCOVER_ADMIN_SECRET || "").trim();
  const rawAuth = headers?.authorization || headers?.Authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth || "";
  const rawSecret = headers?.["x-admin-secret"];
  const providedSecret = Array.isArray(rawSecret) ? rawSecret[0] : rawSecret || "";

  if (secret) {
    if (providedSecret === secret || authHeader === `Bearer ${secret}`) {
      return { ok: true };
    }
    return { ok: false, reason: "Invalid admin credentials" };
  }

  // In local development with no admin secret configured, allow local inspection
  if (!process.env.VERCEL) {
    return { ok: true };
  }

  return { ok: false, reason: "Configure DISCOVER_ADMIN_SECRET in Vercel to access admin controls" };
}

function readJsonBody(req: any): Promise<any> {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  return new Promise((resolve) => {
    let raw = "";
    req.on?.("data", (chunk: any) => {
      raw += String(chunk);
      if (raw.length > 64_000) raw = "";
    });
    req.on?.("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on?.("error", () => resolve({}));
  });
}

export async function handleDiscoverMiddleware(
  req: {
    url?: string;
    method?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: any;
    on?: any;
  },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (body: string) => void;
  },
): Promise<boolean> {
  const rawUrl = req.url || "";
  if (!rawUrl.startsWith("/api/discover")) return false;

  const url = new URL(rawUrl, "http://localhost");
  const path = url.pathname;
  const method = req.method?.toUpperCase() || "GET";

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Admin-Secret");

  if (method === "OPTIONS") {
    res.statusCode = 204;
    res.end("");
    return true;
  }

  try {
    if (path === "/api/discover/feed" || path === "/api/discover") {
      const category = url.searchParams.get("category") || "For You";
      const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
      const refresh = url.searchParams.get("refresh") === "1";
      const data = await getDiscoverFeed(category, page, refresh);
      res.statusCode = 200;
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
      res.end(JSON.stringify(data));
      return true;
    }

    if (path === "/api/discover/trending") {
      const data = await getTrendingVideos();
      res.statusCode = 200;
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
      res.end(JSON.stringify({ items: data.items, count: data.items.length, source: data.source }));
      return true;
    }

    if (path === "/api/discover/search") {
      const q = (url.searchParams.get("q") || "").trim();
      const category = url.searchParams.get("category") || undefined;
      const orderRaw = url.searchParams.get("order") || "relevance";
      const order =
        orderRaw === "date" || orderRaw === "viewCount" ? orderRaw : "relevance";
      const durRaw = url.searchParams.get("duration") || undefined;
      const duration =
        durRaw === "short" || durRaw === "medium" || durRaw === "long" ? durRaw : undefined;

      if (!q) {
        res.statusCode = 200;
        res.end(JSON.stringify({ items: [], count: 0, query: "" }));
        return true;
      }
      const items = await searchYouTubeVideos(q, category, 20, order, duration);
      res.statusCode = 200;
      res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1200");
      res.end(JSON.stringify({ items, count: items.length, query: q }));
      return true;
    }

    if (path === "/api/discover/creators") {
      const creators = await getDiscoverCreators();
      res.statusCode = 200;
      res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=3600");
      res.end(JSON.stringify({ creators, count: creators.length }));
      return true;
    }

    if (path === "/api/discover/admin/status") {
      const auth = isAuthorizedAdminRequest(req.headers);
      if (!auth.ok) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: auth.reason || "Forbidden" }));
        return true;
      }
      res.statusCode = 200;
      res.end(JSON.stringify(getDiscoverAdminStatus()));
      return true;
    }

    if (path === "/api/discover/admin/refresh" && method === "POST") {
      const auth = isAuthorizedAdminRequest(req.headers);
      if (!auth.ok) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: auth.reason || "Forbidden" }));
        return true;
      }
      CACHE.feed.clear();
      CACHE.trending = null;
      CACHE.search.clear();
      res.statusCode = 200;
      res.end(JSON.stringify({ success: true, message: "Discover cache flushed" }));
      return true;
    }

    if (path === "/api/discover/admin/channels" && method === "POST") {
      const auth = isAuthorizedAdminRequest(req.headers);
      if (!auth.ok) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: auth.reason || "Forbidden" }));
        return true;
      }
      const body = await readJsonBody(req);
      const id = String(body.id || "").trim();
      const action = String(body.action || "upsert");
      if (!id) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: "Channel ID is required" }));
        return true;
      }
      if (action === "delete") {
        configuredChannels = configuredChannels.filter((c) => c.id !== id);
      } else if (action === "toggle-block") {
        const target = configuredChannels.find((c) => c.id === id);
        if (target) target.blocked = !target.blocked;
      } else if (action === "toggle-feature") {
        const target = configuredChannels.find((c) => c.id === id);
        if (target) target.featured = !target.featured;
      } else {
        const existing = configuredChannels.find((c) => c.id === id);
        const next: DiscoverChannelConfig = {
          id,
          name: String(body.name || existing?.name || id).slice(0, 80),
          handle: String(body.handle || existing?.handle || `@${id.slice(0, 12)}`).slice(0, 40),
          category: String(body.category || existing?.category || "Entertainment").slice(0, 40),
          region: String(body.region || existing?.region || "Global").slice(0, 20),
          enabled: body.enabled !== undefined ? Boolean(body.enabled) : (existing?.enabled ?? true),
          featured:
            body.featured !== undefined ? Boolean(body.featured) : (existing?.featured ?? false),
          blocked:
            body.blocked !== undefined ? Boolean(body.blocked) : (existing?.blocked ?? false),
          bio: String(body.bio || existing?.bio || "").slice(0, 200),
          subscriberCount: String(body.subscriberCount || existing?.subscriberCount || ""),
          avatarUrl: existing?.avatarUrl || "",
        };
        if (existing) Object.assign(existing, next);
        else configuredChannels.push(next);
      }
      CACHE.feed.clear();
      res.statusCode = 200;
      res.end(JSON.stringify({ success: true, channels: configuredChannels }));
      return true;
    }

    if (path === "/api/discover/admin/weights" && method === "POST") {
      const auth = isAuthorizedAdminRequest(req.headers);
      if (!auth.ok) {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: auth.reason || "Forbidden" }));
        return true;
      }
      const body = await readJsonBody(req);
      const num = (v: any, fallback: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback;
      };
      adminWeights = {
        categoryAffinity: num(body.categoryAffinity, adminWeights.categoryAffinity),
        followedCreator: num(body.followedCreator, adminWeights.followedCreator),
        freshness: num(body.freshness, adminWeights.freshness),
        engagement: num(body.engagement, adminWeights.engagement),
        regionalRelevance: num(body.regionalRelevance, adminWeights.regionalRelevance),
        exposurePenalty: num(body.exposurePenalty, adminWeights.exposurePenalty),
      };
      res.statusCode = 200;
      res.end(JSON.stringify({ success: true, weights: adminWeights }));
      return true;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Discover endpoint not found" }));
    return true;
  } catch (err: any) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err?.message || "Internal discover engine error" }));
    return true;
  }
}
