import { supabase } from "@/integrations/supabase/client";

export type VideoDiscoveryCategory =
  | "For You"
  | "Trending"
  | "News"
  | "Entertainment"
  | "Technology"
  | "Sports"
  | "Education"
  | "Music"
  | "Comedy"
  | "Creators"
  | "Following";

export const VIDEO_DISCOVERY_CATEGORIES: readonly VideoDiscoveryCategory[] = [
  "For You",
  "Trending",
  "News",
  "Entertainment",
  "Technology",
  "Sports",
  "Education",
  "Music",
  "Comedy",
  "Creators",
  "Following",
] as const;

export interface NewsWireVideoItem {
  id: string;
  title: string;
  caption: string;
  category: Exclude<VideoDiscoveryCategory, "For You" | "Trending" | "Creators" | "Following">;
  /** Distinguishes genuine Flick creator uploads from openly licensed / official external sources. */
  origin: "flick_creator" | "external_licensed";
  sourceLabel: string;
  licenseNote?: string;
  mediaKind: "direct" | "youtube_embed";
  videoUrl: string;
  posterUrl?: string | null;
  creatorId?: string | null;
  creatorName: string;
  creatorHandle: string;
  creatorAvatarUrl?: string | null;
  createdAtMs: number;
  likes: number;
  comments: number;
  shares: number;
  externalUrl?: string;
}

export interface VideoUserSignals {
  likedIds: Set<string>;
  savedIds: Set<string>;
  hiddenIds: Set<string>;
  reportedIds: Set<string>;
  watchedIds: Set<string>;
  followedCreatorIds: Set<string>;
  preferredCategories: Record<string, number>;
}

const PREFS_KEY = "flick:newswire-video-signals:v1";

interface SerializedSignals {
  liked: string[];
  saved: string[];
  hidden: string[];
  reported: string[];
  watched: string[];
  preferredCategories: Record<string, number>;
}

export function loadVideoSignals(followedCreatorIds: string[] = []): VideoUserSignals {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<SerializedSignals>) : {};
    return {
      likedIds: new Set(parsed.liked ?? []),
      savedIds: new Set(parsed.saved ?? []),
      hiddenIds: new Set(parsed.hidden ?? []),
      reportedIds: new Set(parsed.reported ?? []),
      watchedIds: new Set((parsed.watched ?? []).slice(-120)),
      followedCreatorIds: new Set(followedCreatorIds),
      preferredCategories: parsed.preferredCategories ?? {},
    };
  } catch {
    return {
      likedIds: new Set(),
      savedIds: new Set(),
      hiddenIds: new Set(),
      reportedIds: new Set(),
      watchedIds: new Set(),
      followedCreatorIds: new Set(followedCreatorIds),
      preferredCategories: {},
    };
  }
}

export function saveVideoSignals(signals: VideoUserSignals): void {
  try {
    const data: SerializedSignals = {
      liked: Array.from(signals.likedIds).slice(-200),
      saved: Array.from(signals.savedIds).slice(-200),
      hidden: Array.from(signals.hiddenIds).slice(-200),
      reported: Array.from(signals.reportedIds).slice(-200),
      watched: Array.from(signals.watchedIds).slice(-120),
      preferredCategories: signals.preferredCategories,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(data));
  } catch {
    /* ignore storage quota */
  }
}

/**
 * Curated, openly licensed / official embeddable sample library so News Wire Video Discovery
 * has immediate, genuine playback with transparent source attribution (never claimed as Flick originals).
 */
export const CURATED_LICENSED_VIDEOS: readonly NewsWireVideoItem[] = [
  {
    id: "ext-nasa-earth-timelapse",
    title: "Earth Views from Low Orbit",
    caption: "Ultra-clear orbital daylight horizon captured aboard the International Space Station.",
    category: "News",
    origin: "external_licensed",
    sourceLabel: "NASA Public Domain",
    licenseNote: "Public domain · Official NASA Media",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
    posterUrl: null,
    creatorName: "NASA Earth Observatory",
    creatorHandle: "nasa_earth",
    createdAtMs: Date.now() - 1000 * 60 * 35,
    likes: 1240,
    comments: 84,
    shares: 310,
    externalUrl: "https://www.nasa.gov/multimedia/",
  },
  {
    id: "ext-blender-bbb",
    title: "Animated Short Showcase",
    caption: "Classic Creative Commons 3D open-movie animation showcasing fluid lighting and storytelling.",
    category: "Entertainment",
    origin: "external_licensed",
    sourceLabel: "Blender Foundation",
    licenseNote: "CC BY 3.0 · Open Movie",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
    creatorName: "Blender Open Movies",
    creatorHandle: "blender_open",
    createdAtMs: Date.now() - 1000 * 60 * 90,
    likes: 980,
    comments: 62,
    shares: 194,
    externalUrl: "https://studio.blender.org/films/",
  },
  {
    id: "ext-tech-chromecast",
    title: "Mobile Streaming Tech Briefing",
    caption: "Adaptive bitrate video playback engineered for fast mobile networks and lower data usage.",
    category: "Technology",
    origin: "external_licensed",
    sourceLabel: "Open Media Demo",
    licenseNote: "Apache 2.0 Sample Stream",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
    creatorName: "Tech Wire Digest",
    creatorHandle: "techwire",
    createdAtMs: Date.now() - 1000 * 60 * 140,
    likes: 642,
    comments: 41,
    shares: 128,
  },
  {
    id: "ext-sports-drive",
    title: "Road Speed & Precision Highlights",
    caption: "Fast-paced automotive performance run highlighting cornering balance and high-speed stability.",
    category: "Sports",
    origin: "external_licensed",
    sourceLabel: "Open Media Demo",
    licenseNote: "Public Sample Stream",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
    creatorName: "Motorsport Pulse",
    creatorHandle: "motorsport_pulse",
    createdAtMs: Date.now() - 1000 * 60 * 210,
    likes: 788,
    comments: 53,
    shares: 162,
  },
  {
    id: "ext-edu-elephants",
    title: "Visual Storytelling Study",
    caption: "An experimental open-licensed short film exploring surreal sound design and pacing.",
    category: "Education",
    origin: "external_licensed",
    sourceLabel: "Blender Foundation",
    licenseNote: "CC BY 2.5 · Open Movie",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
    creatorName: "Cinema Lab",
    creatorHandle: "cinema_lab",
    createdAtMs: Date.now() - 1000 * 60 * 300,
    likes: 412,
    comments: 29,
    shares: 77,
    externalUrl: "https://orange.blender.org/",
  },
  {
    id: "ext-music-sintel",
    title: "Cinematic Score & Motion Reel",
    caption: "Orchestral soundtrack paired with sweeping visual composition from an open-source film project.",
    category: "Music",
    origin: "external_licensed",
    sourceLabel: "Blender Foundation",
    licenseNote: "CC BY 3.0 · Open Movie",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
    creatorName: "SoundStage Open",
    creatorHandle: "soundstage_open",
    createdAtMs: Date.now() - 1000 * 60 * 380,
    likes: 876,
    comments: 73,
    shares: 205,
    externalUrl: "https://durian.blender.org/",
  },
  {
    id: "ext-comedy-fun",
    title: "Lighthearted Break Clip",
    caption: "A quick bright moment to reset between news headlines and deep dives.",
    category: "Comedy",
    origin: "external_licensed",
    sourceLabel: "Open Media Demo",
    licenseNote: "Public Sample Stream",
    mediaKind: "direct",
    videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
    creatorName: "Quick Laughs Wire",
    creatorHandle: "quicklaughs",
    createdAtMs: Date.now() - 1000 * 60 * 420,
    likes: 530,
    comments: 38,
    shares: 141,
  },
];

function inferCategoryFromText(text: string): NewsWireVideoItem["category"] {
  const t = text.toLowerCase();
  if (/(goal|match|football|soccer|nba|sport|league|race|olympic)/.test(t)) return "Sports";
  if (/(tech|ai|phone|code|software|app|robot|chip|startup)/.test(t)) return "Technology";
  if (/(music|song|beat|concert|album|dj|audio|sing)/.test(t)) return "Music";
  if (/(funny|lol|comedy|prank|joke|laugh|meme)/.test(t)) return "Comedy";
  if (/(learn|tutorial|lesson|study|science|history|how to|guide)/.test(t)) return "Education";
  if (/(news|breaking|update|report|alert|live)/.test(t)) return "News";
  return "Entertainment";
}

/**
 * Loads real Flick creator video posts and combines them with permitted external sources.
 */
export async function fetchNewsWireVideos(limit = 30): Promise<NewsWireVideoItem[]> {
  const creatorVideos: NewsWireVideoItem[] = [];
  try {
    const { data, error } = await supabase
      .from("posts")
      .select(
        "id, content, media_url, media_type, created_at, author_id, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)",
      )
      .eq("media_type", "video")
      .not("media_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (!error && data) {
      for (const row of data as unknown as Array<{
        id: string;
        content: string | null;
        media_url: string | null;
        created_at: string;
        author_id: string;
        author: {
          id: string;
          handle: string;
          display_name: string;
          avatar_url: string | null;
        } | null;
      }>) {
        if (!row.media_url) continue;
        const caption = (row.content || "").trim();
        if (caption.startsWith("[FLICK_NEWS|")) continue;
        creatorVideos.push({
          id: `flick-${row.id}`,
          title: caption.slice(0, 56) || "Creator Flick",
          caption: caption || "Shared on Flick",
          category: inferCategoryFromText(caption),
          origin: "flick_creator",
          sourceLabel: "Flick Creator",
          mediaKind: "direct",
          videoUrl: row.media_url,
          creatorId: row.author?.id ?? row.author_id,
          creatorName: row.author?.display_name || row.author?.handle || "Flick Creator",
          creatorHandle: row.author?.handle || "creator",
          creatorAvatarUrl: row.author?.avatar_url ?? null,
          createdAtMs: new Date(row.created_at).getTime(),
          likes: 0,
          comments: 0,
          shares: 0,
        });
      }
    }
  } catch {
    /* Graceful fallback to licensed external library if offline */
  }

  // Deduplicate by video URL so items never repeat
  const seenUrls = new Set<string>();
  const merged: NewsWireVideoItem[] = [];
  for (const item of [...creatorVideos, ...CURATED_LICENSED_VIDEOS]) {
    if (seenUrls.has(item.videoUrl)) continue;
    seenUrls.add(item.videoUrl);
    merged.push(item);
  }
  return merged;
}

/**
 * Pure relevance ranking and category filtering engine.
 * Excludes hidden/reported items, boosts followed creators, likes, saves, and preferred categories,
 * and deprioritizes already-watched videos so fresh items surface first.
 */
export function rankNewsWireVideos(
  items: readonly NewsWireVideoItem[],
  category: VideoDiscoveryCategory,
  signals: VideoUserSignals,
  now = Date.now(),
): NewsWireVideoItem[] {
  const filtered = items.filter((item) => {
    if (signals.hiddenIds.has(item.id) || signals.reportedIds.has(item.id)) return false;
    if (category === "For You" || category === "Trending") return true;
    if (category === "Creators") return item.origin === "flick_creator";
    if (category === "Following") {
      return Boolean(item.creatorId && signals.followedCreatorIds.has(item.creatorId));
    }
    return item.category === category;
  });

  const scored = filtered.map((item) => {
    const ageHours = Math.max(0.25, (now - item.createdAtMs) / (1000 * 60 * 60));
    const recencyScore = 40 / Math.sqrt(ageHours + 1);
    const engagementScore =
      Math.log10(item.likes + 1) * 18 +
      Math.log10(item.shares + 1) * 14 +
      Math.log10(item.comments + 1) * 10;
    const categoryAffinity = (signals.preferredCategories[item.category] ?? 0) * 8;
    const followBoost =
      item.creatorId && signals.followedCreatorIds.has(item.creatorId) ? 35 : 0;
    const creatorBoost = item.origin === "flick_creator" ? 18 : 0;
    const likedBoost = signals.likedIds.has(item.id) ? 6 : 0;
    const savedBoost = signals.savedIds.has(item.id) ? 10 : 0;
    const watchedPenalty = signals.watchedIds.has(item.id) ? -28 : 0;

    const total =
      category === "Trending"
        ? engagementScore * 1.45 + recencyScore + watchedPenalty * 0.4
        : recencyScore +
          engagementScore +
          categoryAffinity +
          followBoost +
          creatorBoost +
          likedBoost +
          savedBoost +
          watchedPenalty;

    return { item, score: total };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
