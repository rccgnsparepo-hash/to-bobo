import { supabase } from "@/integrations/supabase/client";

export type VideoDiscoveryCategory =
  | "For You"
  | "Breaking News"
  | "World"
  | "Nigeria"
  | "Politics"
  | "Technology"
  | "Business"
  | "Sports"
  | "Entertainment"
  | "Education"
  | "Science"
  | "Trending"
  | "Creators"
  | "Following";

export const VIDEO_DISCOVERY_CATEGORIES: readonly VideoDiscoveryCategory[] = [
  "For You",
  "Breaking News",
  "World",
  "Nigeria",
  "Politics",
  "Technology",
  "Business",
  "Sports",
  "Entertainment",
  "Education",
  "Science",
  "Trending",
  "Creators",
  "Following",
] as const;

export type VideoItemCategory = Exclude<
  VideoDiscoveryCategory,
  "For You" | "Trending" | "Creators" | "Following"
>;

export interface NewsWireVideoItem {
  id: string;
  title: string;
  caption: string;
  category: VideoItemCategory;
  /** Distinguishes genuine Flick creator uploads from official public news broadcaster embeds. */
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

function inferCategoryFromText(text: string): VideoItemCategory {
  const t = text.toLowerCase();
  if (/(nigeria|lagos|abuja|tinubu|naira|afcon|super eagles)/.test(t)) return "Nigeria";
  if (/(breaking|urgent|alert|just in)/.test(t)) return "Breaking News";
  if (/(goal|match|football|soccer|nba|sport|league|race|olympic)/.test(t)) return "Sports";
  if (/(tech|ai|phone|code|software|app|robot|chip|startup)/.test(t)) return "Technology";
  if (/(nasa|space|climate|science|research|planet|health|study)/.test(t)) return "Science";
  if (/(economy|market|bank|business|trade|finance|stock|inflation)/.test(t)) return "Business";
  if (/(election|senate|president|government|minister|policy|politics)/.test(t)) return "Politics";
  if (/(world|global|united nations|europe|asia|africa|middle east)/.test(t)) return "World";
  if (/(learn|tutorial|lesson|history|how to|guide|education)/.test(t)) return "Education";
  return "Entertainment";
}

interface RemoteVideoApiResponse {
  videos?: Array<{
    id: string;
    videoId: string;
    title: string;
    caption: string;
    category: VideoItemCategory;
    sourceLabel: string;
    publisherHandle: string;
    embedUrl: string;
    externalUrl: string;
    posterUrl: string | null;
    publishedAtIso: string;
    createdAtMs: number;
  }>;
}

/**
 * Loads real Flick creator video posts and combines them with live official public news
 * broadcaster feeds via /api/newswire/videos (no fake timestamps or scraped content).
 */
export async function fetchNewsWireVideos(
  limit = 30,
  forceRefresh = false,
): Promise<NewsWireVideoItem[]> {
  const apiUrl = forceRefresh ? "/api/newswire/videos?refresh=1" : "/api/newswire/videos";

  const [creatorRes, publicRes] = await Promise.allSettled([
    supabase
      .from("posts")
      .select(
        "id, content, media_url, media_type, created_at, author_id, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)",
      )
      .eq("media_type", "video")
      .not("media_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(limit),
    fetch(apiUrl).then((r) => (r.ok ? (r.json() as Promise<RemoteVideoApiResponse>) : { videos: [] })),
  ]);

  const creatorVideos: NewsWireVideoItem[] = [];
  if (creatorRes.status === "fulfilled" && !creatorRes.value.error && creatorRes.value.data) {
    for (const row of creatorRes.value.data as unknown as Array<{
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
        title: caption.slice(0, 64) || "Creator Flick",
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

  const publicVideos: NewsWireVideoItem[] = [];
  if (publicRes.status === "fulfilled" && Array.isArray(publicRes.value.videos)) {
    for (const v of publicRes.value.videos) {
      if (!v?.embedUrl || !v?.createdAtMs) continue;
      publicVideos.push({
        id: v.id,
        title: v.title,
        caption: v.caption,
        category: v.category,
        origin: "external_licensed",
        sourceLabel: v.sourceLabel,
        licenseNote: `Official public broadcast · ${v.sourceLabel}`,
        mediaKind: "youtube_embed",
        videoUrl: v.embedUrl,
        posterUrl: v.posterUrl,
        creatorName: v.sourceLabel,
        creatorHandle: v.publisherHandle,
        createdAtMs: v.createdAtMs,
        likes: 0,
        comments: 0,
        shares: 0,
        externalUrl: v.externalUrl,
      });
    }
  }

  // Deduplicate by video URL so items never repeat
  const seenUrls = new Set<string>();
  const merged: NewsWireVideoItem[] = [];
  for (const item of [...publicVideos, ...creatorVideos]) {
    if (seenUrls.has(item.videoUrl)) continue;
    seenUrls.add(item.videoUrl);
    merged.push(item);
  }
  return merged;
}

/**
 * Pure relevance ranking and category filtering engine.
 * Excludes hidden/reported items, prioritizes genuine recency and followed creators,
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
    const recencyScore = 50 / Math.sqrt(ageHours + 1);
    const engagementScore =
      Math.log10(item.likes + 1) * 16 +
      Math.log10(item.shares + 1) * 12 +
      Math.log10(item.comments + 1) * 8;
    const categoryAffinity = (signals.preferredCategories[item.category] ?? 0) * 8;
    const followBoost =
      item.creatorId && signals.followedCreatorIds.has(item.creatorId) ? 35 : 0;
    const breakingBoost = item.category === "Breaking News" ? 12 : 0;
    const likedBoost = signals.likedIds.has(item.id) ? 6 : 0;
    const savedBoost = signals.savedIds.has(item.id) ? 10 : 0;
    const watchedPenalty = signals.watchedIds.has(item.id) ? -24 : 0;

    const total =
      category === "Trending"
        ? recencyScore * 1.15 + engagementScore * 1.3 + breakingBoost + watchedPenalty * 0.4
        : recencyScore +
          engagementScore +
          categoryAffinity +
          followBoost +
          breakingBoost +
          likedBoost +
          savedBoost +
          watchedPenalty;

    return { item, score: total };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
