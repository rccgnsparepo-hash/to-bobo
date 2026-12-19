import { supabase } from "@/integrations/supabase/client";
import { parseInstitutionalNewsPost } from "@/lib/institutionalNews";

export type TrendWindow = "24h" | "7d" | "30d";
export type TrendDimension = "hashtags" | "topics";

export interface TrendItem {
  id: string;
  label: string;
  dimension: TrendDimension;
  mentions: number;
  previousMentions: number;
  velocityPct: number | null;
  engagementScore: number;
  likes: number;
  comments: number;
  reshares: number;
  color: string;
  samplePostId?: string;
}

export interface TrendTimePoint {
  bucketKey: string;
  label: string;
  totalMentions: number;
  totalEngagement: number;
  [seriesKey: string]: string | number;
}

export interface TrendDashboardData {
  window: TrendWindow;
  fetchedAt: string;
  totalPostsAnalyzed: number;
  activeHashtagsCount: number;
  totalHashtagMentions: number;
  totalEngagement: number;
  peakWindowLabel: string;
  topHashtag: TrendItem | null;
  topTopic: TrendItem | null;
  hashtags: TrendItem[];
  topics: TrendItem[];
  hashtagSeries: TrendTimePoint[];
  topicSeries: TrendTimePoint[];
}

export const TREND_COLORS = [
  "#c5e863", // Flick lime primary
  "#34d399", // Emerald
  "#38bdf8", // Sky
  "#fbbf24", // Amber
  "#a78bfa", // Violet
] as const;

export const trendQueryKeys = {
  all: ["trends"] as const,
  byWindow: (window: TrendWindow) => ["trends", "activity", window] as const,
};

interface RawPostRow {
  id: string;
  author_id: string;
  content: string;
  created_at: string;
}

interface TopicRule {
  id: string;
  label: string;
  keywords: RegExp;
}

const TOPIC_RULES: TopicRule[] = [
  {
    id: "topic_tech",
    label: "Tech & Code",
    keywords: /\b(code|dev|coding|tech|software|app|ai|react|typescript|js|bug|build|ship|launch|deploy|hackathon|api|design|ui|ux)\b/i,
  },
  {
    id: "topic_campus",
    label: "Campus Life",
    keywords: /\b(campus|class|lecture|exam|study|library|hostel|dorm|uni|college|lab|semester|prof|project|notes)\b/i,
  },
  {
    id: "topic_music",
    label: "Music & Live",
    keywords: /\b(music|song|track|beat|jam|live|concert|studio|playlist|audio|sing|mic|dj|guitar|listen|stage)\b/i,
  },
  {
    id: "topic_visuals",
    label: "Style & Visuals",
    keywords: /\b(fit|outfit|fashion|style|photo|shot|camera|flick|sunset|vibe|aesthetic|look|drip|snap|art|film)\b/i,
  },
  {
    id: "topic_games",
    label: "Gaming & Challenges",
    keywords: /\b(game|gaming|duel|challenge|rank|win|match|tournament|score|play|stream|gg)\b/i,
  },
  {
    id: "topic_sports",
    label: "Sports & Fitness",
    keywords: /\b(gym|run|workout|football|soccer|basketball|fit|training|match|goal|track)\b/i,
  },
];

const HASHTAG_TO_TOPIC: Record<string, string> = {
  codedrop: "topic_tech",
  lagostechies: "topic_tech",
  dev: "topic_tech",
  tech: "topic_tech",
  campuscreatives: "topic_campus",
  campus: "topic_campus",
  livejamsession: "topic_music",
  music: "topic_music",
  snapstories: "topic_visuals",
  flickvibes: "topic_visuals",
  fashion: "topic_visuals",
  flickgames: "topic_games",
  duel: "topic_games",
};

const WINDOW_MS: Record<TrendWindow, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const BUCKET_COUNT: Record<TrendWindow, number> = {
  "24h": 12, // 2-hour intervals
  "7d": 7, // daily intervals
  "30d": 10, // 3-day intervals
};

function getAnalyzablePostText(content: string | null | undefined): string {
  if (!content) return "";
  const parsed = parseInstitutionalNewsPost(content);
  if (!parsed) return content;
  return `${parsed.headline} ${parsed.body}`.trim();
}

export function extractHashtags(content: string): string[] {
  if (!content) return [];
  const matches = content.match(/#([a-zA-Z0-9_]{2,32})/g);
  if (!matches) return [];
  const unique = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const lower = raw.toLowerCase();
    if (!unique.has(lower)) {
      unique.add(lower);
      out.push(raw);
    }
  }
  return out;
}

export function classifyTopics(content: string, hashtags: string[]): { id: string; label: string }[] {
  const matched = new Map<string, string>();

  for (const tag of hashtags) {
    const key = tag.replace(/^#/, "").toLowerCase();
    const mappedId = HASHTAG_TO_TOPIC[key];
    if (mappedId) {
      const rule = TOPIC_RULES.find((r) => r.id === mappedId);
      if (rule) matched.set(rule.id, rule.label);
    }
  }

  for (const rule of TOPIC_RULES) {
    if (rule.keywords.test(content)) {
      matched.set(rule.id, rule.label);
    }
  }

  if (matched.size === 0 && content.trim().length > 0) {
    matched.set("topic_community", "Community Feed");
  }

  return Array.from(matched.entries()).map(([id, label]) => ({ id, label }));
}

function formatBucketLabel(timestampMs: number, window: TrendWindow): string {
  const date = new Date(timestampMs);
  if (window === "24h") {
    return date.toLocaleTimeString(undefined, { hour: "numeric" });
  }
  if (window === "7d") {
    return date.toLocaleDateString(undefined, { weekday: "short" });
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function computeVelocityPct(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return Math.round(((current - previous) / previous) * 100);
}

export async function fetchTrendActivity(window: TrendWindow): Promise<TrendDashboardData> {
  const nowMs = Date.now();
  const durationMs = WINDOW_MS[window];
  const currentStartMs = nowMs - durationMs;
  const previousStartMs = currentStartMs - durationMs;
  const previousStartIso = new Date(previousStartMs).toISOString();

  const { data: rawPosts, error: postsError } = await supabase
    .from("posts")
    .select("id, author_id, content, created_at")
    .gte("created_at", previousStartIso)
    .order("created_at", { ascending: false })
    .limit(800);

  if (postsError) {
    throw postsError;
  }

  const posts = ((rawPosts || []) as RawPostRow[]).filter(
    (p) => !p.content?.startsWith("[FLICK_ANON|")
  );
  const currentPosts = posts.filter((p) => new Date(p.created_at).getTime() >= currentStartMs);
  const previousPosts = posts.filter((p) => {
    const ts = new Date(p.created_at).getTime();
    return ts >= previousStartMs && ts < currentStartMs;
  });

  const currentPostIds = currentPosts.map((p) => p.id);

  // Count real engagement per post in the active window
  const likesByPost = new Map<string, number>();
  const commentsByPost = new Map<string, number>();
  const resharesByPost = new Map<string, number>();

  if (currentPostIds.length > 0) {
    const chunk = currentPostIds.slice(0, 300);
    const [likesRes, commentsRes, resharesRes] = await Promise.all([
      supabase.from("likes").select("post_id").in("post_id", chunk),
      supabase.from("comments").select("post_id").in("post_id", chunk),
      supabase.from("reshares").select("post_id").in("post_id", chunk),
    ]);

    for (const row of (likesRes.data || []) as { post_id: string }[]) {
      likesByPost.set(row.post_id, (likesByPost.get(row.post_id) || 0) + 1);
    }
    for (const row of (commentsRes.data || []) as { post_id: string }[]) {
      commentsByPost.set(row.post_id, (commentsByPost.get(row.post_id) || 0) + 1);
    }
    for (const row of (resharesRes.data || []) as { post_id: string }[]) {
      resharesByPost.set(row.post_id, (resharesByPost.get(row.post_id) || 0) + 1);
    }
  }

  // Aggregate hashtags (normalized lower-case key -> display casing & stats)
  interface MutableAgg {
    id: string;
    labelCounts: Map<string, number>;
    fallbackLabel: string;
    mentions: number;
    previousMentions: number;
    likes: number;
    comments: number;
    reshares: number;
    engagementScore: number;
    samplePostId?: string;
    bucketActivity: number[];
  }

  const bucketCount = BUCKET_COUNT[window];
  const bucketWidthMs = durationMs / bucketCount;

  const getBucketIndex = (tsMs: number) => {
    const idx = Math.floor((tsMs - currentStartMs) / bucketWidthMs);
    return Math.max(0, Math.min(bucketCount - 1, idx));
  };

  const hashtagMap = new Map<string, MutableAgg>();
  const topicMap = new Map<string, MutableAgg>();
  const overallBucketMentions = new Array<number>(bucketCount).fill(0);
  const overallBucketEngagement = new Array<number>(bucketCount).fill(0);

  const ensureAgg = (
    map: Map<string, MutableAgg>,
    id: string,
    label: string
  ): MutableAgg => {
    let existing = map.get(id);
    if (!existing) {
      existing = {
        id,
        labelCounts: new Map(),
        fallbackLabel: label,
        mentions: 0,
        previousMentions: 0,
        likes: 0,
        comments: 0,
        reshares: 0,
        engagementScore: 0,
        bucketActivity: new Array<number>(bucketCount).fill(0),
      };
      map.set(id, existing);
    }
    existing.labelCounts.set(label, (existing.labelCounts.get(label) || 0) + 1);
    return existing;
  };

  let totalEngagement = 0;
  let totalHashtagMentions = 0;

  for (const post of currentPosts) {
    const tsMs = new Date(post.created_at).getTime();
    const bucketIdx = getBucketIndex(tsMs);
    const likes = likesByPost.get(post.id) || 0;
    const comments = commentsByPost.get(post.id) || 0;
    const reshares = resharesByPost.get(post.id) || 0;
    const postEngagement = likes + comments * 2 + reshares * 2;
    const weight = 1 + postEngagement;

    totalEngagement += postEngagement;
    overallBucketMentions[bucketIdx] += 1;
    overallBucketEngagement[bucketIdx] += weight;

    const cleanContent = getAnalyzablePostText(post.content);
    const tags = extractHashtags(cleanContent);
    for (const rawTag of tags) {
      totalHashtagMentions += 1;
      const key = rawTag.toLowerCase();
      const agg = ensureAgg(hashtagMap, key, rawTag);
      agg.mentions += 1;
      agg.likes += likes;
      agg.comments += comments;
      agg.reshares += reshares;
      agg.engagementScore += weight;
      agg.bucketActivity[bucketIdx] += 1;
      if (!agg.samplePostId) agg.samplePostId = post.id;
    }

    const postTopics = classifyTopics(cleanContent, tags);
    for (const t of postTopics) {
      const agg = ensureAgg(topicMap, t.id, t.label);
      agg.mentions += 1;
      agg.likes += likes;
      agg.comments += comments;
      agg.reshares += reshares;
      agg.engagementScore += weight;
      agg.bucketActivity[bucketIdx] += 1;
      if (!agg.samplePostId) agg.samplePostId = post.id;
    }
  }

  for (const post of previousPosts) {
    const cleanContent = getAnalyzablePostText(post.content);
    const tags = extractHashtags(cleanContent);
    for (const rawTag of tags) {
      const key = rawTag.toLowerCase();
      const existing = hashtagMap.get(key);
      if (existing) existing.previousMentions += 1;
    }
    const postTopics = classifyTopics(cleanContent, tags);
    for (const t of postTopics) {
      const existing = topicMap.get(t.id);
      if (existing) existing.previousMentions += 1;
    }
  }

  const resolveDisplayLabel = (agg: MutableAgg): string => {
    let best = agg.fallbackLabel;
    let bestCount = -1;
    for (const [label, count] of agg.labelCounts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        best = label;
      }
    }
    return best;
  };

  const toSortedItems = (
    map: Map<string, MutableAgg>,
    dimension: TrendDimension
  ): { items: TrendItem[]; topAggs: MutableAgg[] } => {
    const sortedAggs = Array.from(map.values()).sort((a, b) => {
      if (b.mentions !== a.mentions) return b.mentions - a.mentions;
      return b.engagementScore - a.engagementScore;
    });

    const items: TrendItem[] = sortedAggs.slice(0, 10).map((agg, index) => ({
      id: agg.id,
      label: resolveDisplayLabel(agg),
      dimension,
      mentions: agg.mentions,
      previousMentions: agg.previousMentions,
      velocityPct: computeVelocityPct(agg.mentions, agg.previousMentions),
      engagementScore: agg.engagementScore,
      likes: agg.likes,
      comments: agg.comments,
      reshares: agg.reshares,
      color: TREND_COLORS[index % TREND_COLORS.length],
      samplePostId: agg.samplePostId,
    }));

    return { items, topAggs: sortedAggs.slice(0, 5) };
  };

  const hashtagResult = toSortedItems(hashtagMap, "hashtags");
  const topicResult = toSortedItems(topicMap, "topics");

  const buildSeries = (items: TrendItem[], topAggs: MutableAgg[]): TrendTimePoint[] => {
    const series: TrendTimePoint[] = [];
    for (let i = 0; i < bucketCount; i++) {
      const bucketTs = currentStartMs + i * bucketWidthMs + bucketWidthMs / 2;
      const point: TrendTimePoint = {
        bucketKey: `b_${i}`,
        label: formatBucketLabel(bucketTs, window),
        totalMentions: overallBucketMentions[i],
        totalEngagement: overallBucketEngagement[i],
      };
      topAggs.forEach((agg, idx) => {
        const item = items[idx];
        if (item) {
          point[item.id] = agg.bucketActivity[i] || 0;
        }
      });
      series.push(point);
    }
    return series;
  };

  const hashtagSeries = buildSeries(hashtagResult.items, hashtagResult.topAggs);
  const topicSeries = buildSeries(topicResult.items, topicResult.topAggs);

  let peakIdx = 0;
  for (let i = 1; i < bucketCount; i++) {
    if (overallBucketEngagement[i] > overallBucketEngagement[peakIdx]) {
      peakIdx = i;
    }
  }
  const peakWindowLabel =
    currentPosts.length > 0 && hashtagSeries[peakIdx] ? hashtagSeries[peakIdx].label : "—";

  return {
    window,
    fetchedAt: new Date(nowMs).toISOString(),
    totalPostsAnalyzed: currentPosts.length,
    activeHashtagsCount: hashtagMap.size,
    totalHashtagMentions,
    totalEngagement,
    peakWindowLabel,
    topHashtag: hashtagResult.items[0] ?? null,
    topTopic: topicResult.items[0] ?? null,
    hashtags: hashtagResult.items,
    topics: topicResult.items,
    hashtagSeries,
    topicSeries,
  };
}
