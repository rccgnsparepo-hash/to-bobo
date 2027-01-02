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

export interface DiscoverCreator {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string;
  bannerUrl?: string;
  category: string;
  bio: string;
  subscriberCount: string;
  verified: boolean;
  featured?: boolean;
  region?: string;
  channelUrl?: string;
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
  bio?: string;
  subscriberCount?: string;
  avatarUrl?: string;
}

export interface DiscoverAdminWeights {
  categoryAffinity: number;
  followedCreator: number;
  freshness: number;
  engagement: number;
  regionalRelevance: number;
  exposurePenalty: number;
}

export interface DiscoverAdminStatus {
  apiConfigured: boolean;
  quotaUsedEstimated: number;
  quotaLimitDaily: number;
  searchRequestsToday: number;
  searchLimitDaily: number;
  cacheItemCount: number;
  cachedCollections: number;
  lastIngestedAt: string;
  configuredChannelsCount: number;
  blockedChannelsCount: number;
  categoriesCount: number;
  activeSources: string[];
  ingestionErrors: Array<{ source: string; message: string; at: string }>;
  weights: DiscoverAdminWeights;
  channels: DiscoverChannelConfig[];
}

export interface VideoWatchRecord {
  durationSec: number;
  completionPct: number;
  watchedAtMs: number;
  replays: number;
}

export interface DiscoverUserSignals {
  likedIds: string[];
  savedIds: string[];
  savedItems: Record<string, DiscoverVideoItem>;
  recentItems: DiscoverVideoItem[];
  sharedIds: string[];
  notInterestedIds: string[];
  hiddenCreatorIds: string[];
  hiddenCategories: string[];
  followedCreatorIds: string[];
  followedCategories: string[];
  searchHistory: string[];
  watchHistory: Record<string, VideoWatchRecord>;
  categoryAffinities: Record<string, number>;
  creatorAffinities: Record<string, number>;
  feedbackNotes: Record<string, "more" | "less">;
  sensitiveFilterEnabled: boolean;
}

export interface ScoredDiscoverVideo {
  item: DiscoverVideoItem;
  score: number;
  explanation: string;
}

export const ALL_DISCOVER_CATEGORIES = [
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

export type DiscoverCategory = (typeof ALL_DISCOVER_CATEGORIES)[number];
