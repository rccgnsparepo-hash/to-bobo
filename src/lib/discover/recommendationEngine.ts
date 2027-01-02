import type {
  DiscoverUserSignals,
  DiscoverVideoItem,
  ScoredDiscoverVideo,
  VideoWatchRecord,
} from "./types";

const SIGNALS_STORAGE_KEY = "flick:discover-signals:v2";

export function getDefaultSignals(): DiscoverUserSignals {
  return {
    likedIds: [],
    savedIds: [],
    savedItems: {},
    recentItems: [],
    sharedIds: [],
    notInterestedIds: [],
    hiddenCreatorIds: [],
    hiddenCategories: [],
    followedCreatorIds: [],
    followedCategories: [],
    searchHistory: [],
    watchHistory: {},
    categoryAffinities: {},
    creatorAffinities: {},
    feedbackNotes: {},
    sensitiveFilterEnabled: true,
  };
}

export function loadDiscoverSignals(): DiscoverUserSignals {
  if (typeof window === "undefined") return getDefaultSignals();
  try {
    const raw = window.localStorage.getItem(SIGNALS_STORAGE_KEY);
    if (!raw) return getDefaultSignals();
    const parsed = JSON.parse(raw) as Partial<DiscoverUserSignals>;
    return {
      likedIds: Array.isArray(parsed.likedIds) ? parsed.likedIds : [],
      savedIds: Array.isArray(parsed.savedIds) ? parsed.savedIds : [],
      savedItems:
        parsed.savedItems && typeof parsed.savedItems === "object" ? parsed.savedItems : {},
      recentItems: Array.isArray(parsed.recentItems) ? parsed.recentItems.slice(0, 30) : [],
      sharedIds: Array.isArray(parsed.sharedIds) ? parsed.sharedIds : [],
      notInterestedIds: Array.isArray(parsed.notInterestedIds) ? parsed.notInterestedIds : [],
      hiddenCreatorIds: Array.isArray(parsed.hiddenCreatorIds) ? parsed.hiddenCreatorIds : [],
      hiddenCategories: Array.isArray(parsed.hiddenCategories) ? parsed.hiddenCategories : [],
      followedCreatorIds: Array.isArray(parsed.followedCreatorIds)
        ? parsed.followedCreatorIds
        : [],
      followedCategories: Array.isArray(parsed.followedCategories)
        ? parsed.followedCategories
        : [],
      searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory.slice(0, 20) : [],
      watchHistory:
        parsed.watchHistory && typeof parsed.watchHistory === "object" ? parsed.watchHistory : {},
      categoryAffinities:
        parsed.categoryAffinities && typeof parsed.categoryAffinities === "object"
          ? parsed.categoryAffinities
          : {},
      creatorAffinities:
        parsed.creatorAffinities && typeof parsed.creatorAffinities === "object"
          ? parsed.creatorAffinities
          : {},
      feedbackNotes:
        parsed.feedbackNotes && typeof parsed.feedbackNotes === "object"
          ? parsed.feedbackNotes
          : {},
      sensitiveFilterEnabled: parsed.sensitiveFilterEnabled ?? true,
    };
  } catch {
    return getDefaultSignals();
  }
}

export function saveDiscoverSignals(signals: DiscoverUserSignals): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SIGNALS_STORAGE_KEY, JSON.stringify(signals));
    window.dispatchEvent(new CustomEvent("flick:discover-signals-updated", { detail: signals }));
  } catch {
    /* ignore storage quota errors */
  }
}

export function recordVideoWatch(
  videoId: string,
  category: string,
  creatorId: string,
  durationSec: number,
  totalSec: number,
  item?: DiscoverVideoItem,
): void {
  const s = loadDiscoverSignals();
  const prev: VideoWatchRecord = s.watchHistory[videoId] || {
    durationSec: 0,
    completionPct: 0,
    watchedAtMs: 0,
    replays: 0,
  };

  const completionPct =
    totalSec > 0 ? Math.min(100, Math.round((durationSec / totalSec) * 100)) : 50;
  const isReplay = prev.completionPct > 75 && completionPct > 25;

  s.watchHistory[videoId] = {
    durationSec: Math.max(prev.durationSec, Math.round(durationSec)),
    completionPct: Math.max(prev.completionPct, completionPct),
    watchedAtMs: Date.now(),
    replays: prev.replays + (isReplay ? 1 : 0),
  };

  if (item) {
    s.recentItems = [item, ...s.recentItems.filter((r) => r.videoId !== item.videoId)].slice(
      0,
      30,
    );
  }

  const catWeight = s.categoryAffinities[category] || 0;
  if (completionPct > 70) {
    s.categoryAffinities[category] = Math.min(60, catWeight + 3);
  } else if (completionPct > 30) {
    s.categoryAffinities[category] = Math.min(60, catWeight + 1);
  } else if (durationSec < 5 && totalSec > 30) {
    s.categoryAffinities[category] = Math.max(-15, catWeight - 1);
  }

  if (creatorId) {
    const creatorWeight = s.creatorAffinities[creatorId] || 0;
    if (completionPct > 60) {
      s.creatorAffinities[creatorId] = Math.min(40, creatorWeight + 2);
    }
  }

  saveDiscoverSignals(s);
}

export function recordVideoLike(
  videoId: string,
  category: string,
  creatorId: string,
  liked: boolean,
): void {
  const s = loadDiscoverSignals();
  if (liked) {
    if (!s.likedIds.includes(videoId)) s.likedIds.push(videoId);
    s.categoryAffinities[category] = (s.categoryAffinities[category] || 0) + 4;
    if (creatorId) s.creatorAffinities[creatorId] = (s.creatorAffinities[creatorId] || 0) + 3;
  } else {
    s.likedIds = s.likedIds.filter((id) => id !== videoId);
  }
  saveDiscoverSignals(s);
}

export function recordVideoSave(
  videoId: string,
  category: string,
  creatorId: string,
  saved: boolean,
  item?: DiscoverVideoItem,
): void {
  const s = loadDiscoverSignals();
  if (saved) {
    if (!s.savedIds.includes(videoId)) s.savedIds.push(videoId);
    if (item) s.savedItems[videoId] = item;
    s.categoryAffinities[category] = (s.categoryAffinities[category] || 0) + 5;
    if (creatorId) s.creatorAffinities[creatorId] = (s.creatorAffinities[creatorId] || 0) + 3;
  } else {
    s.savedIds = s.savedIds.filter((id) => id !== videoId);
    delete s.savedItems[videoId];
  }
  saveDiscoverSignals(s);
}

export function recordVideoShare(videoId: string, category: string, creatorId: string): void {
  const s = loadDiscoverSignals();
  if (!s.sharedIds.includes(videoId)) s.sharedIds.push(videoId);
  s.categoryAffinities[category] = (s.categoryAffinities[category] || 0) + 6;
  if (creatorId) s.creatorAffinities[creatorId] = (s.creatorAffinities[creatorId] || 0) + 4;
  saveDiscoverSignals(s);
}

export function recordSearchInterest(query: string): void {
  const trimmed = query.trim();
  if (!trimmed) return;
  const s = loadDiscoverSignals();
  s.searchHistory = [
    trimmed,
    ...s.searchHistory.filter((q) => q.toLowerCase() !== trimmed.toLowerCase()),
  ].slice(0, 20);
  saveDiscoverSignals(s);
}

export function recordNotInterested(videoId: string, category: string): void {
  const s = loadDiscoverSignals();
  if (!s.notInterestedIds.includes(videoId)) s.notInterestedIds.push(videoId);
  s.categoryAffinities[category] = Math.max(-20, (s.categoryAffinities[category] || 0) - 6);
  saveDiscoverSignals(s);
}

export function recordHideCreator(creatorId: string): void {
  const s = loadDiscoverSignals();
  if (!s.hiddenCreatorIds.includes(creatorId)) s.hiddenCreatorIds.push(creatorId);
  s.creatorAffinities[creatorId] = -100;
  saveDiscoverSignals(s);
}

export function toggleHideCategory(category: string): boolean {
  const s = loadDiscoverSignals();
  const exists = s.hiddenCategories.includes(category);
  if (exists) {
    s.hiddenCategories = s.hiddenCategories.filter((c) => c !== category);
  } else {
    s.hiddenCategories.push(category);
    s.followedCategories = s.followedCategories.filter((c) => c !== category);
  }
  saveDiscoverSignals(s);
  return !exists;
}

export function toggleFollowCategory(category: string): boolean {
  const s = loadDiscoverSignals();
  const exists = s.followedCategories.includes(category);
  if (exists) {
    s.followedCategories = s.followedCategories.filter((c) => c !== category);
    s.categoryAffinities[category] = Math.max(0, (s.categoryAffinities[category] || 0) - 8);
  } else {
    s.followedCategories.push(category);
    s.hiddenCategories = s.hiddenCategories.filter((c) => c !== category);
    s.categoryAffinities[category] = (s.categoryAffinities[category] || 0) + 10;
  }
  saveDiscoverSignals(s);
  return !exists;
}

export function recordCategoryFeedback(category: string, feedback: "more" | "less"): void {
  const s = loadDiscoverSignals();
  s.feedbackNotes[category] = feedback;
  if (feedback === "more") {
    s.categoryAffinities[category] = (s.categoryAffinities[category] || 0) + 12;
  } else {
    s.categoryAffinities[category] = Math.max(-25, (s.categoryAffinities[category] || 0) - 15);
  }
  saveDiscoverSignals(s);
}

export function toggleFollowCreator(creatorId: string): boolean {
  const s = loadDiscoverSignals();
  const exists = s.followedCreatorIds.includes(creatorId);
  if (exists) {
    s.followedCreatorIds = s.followedCreatorIds.filter((id) => id !== creatorId);
  } else {
    s.followedCreatorIds.push(creatorId);
    s.creatorAffinities[creatorId] = (s.creatorAffinities[creatorId] || 0) + 20;
  }
  saveDiscoverSignals(s);
  return !exists;
}

export function resetDiscoverRecommendations(): void {
  const prev = loadDiscoverSignals();
  const clean = getDefaultSignals();
  // Preserve explicit user Watchlist & followed creators unless they also unfollow manually
  clean.savedIds = prev.savedIds;
  clean.savedItems = prev.savedItems;
  saveDiscoverSignals(clean);
}

/**
 * Balanced, explainable youth recommendation algorithm.
 * Combines real user signals (watch completion, replays, likes, saves, shares,
 * followed creators/topics, search interests) with freshness, engagement quality,
 * regional relevance, exposure penalties, and category diversity smoothing.
 */
export function rankVideosForYou(
  videos: DiscoverVideoItem[],
  signals?: DiscoverUserSignals,
): ScoredDiscoverVideo[] {
  const sig = signals || loadDiscoverSignals();
  const hiddenCreators = new Set(sig.hiddenCreatorIds);
  const hiddenCategories = new Set(sig.hiddenCategories);
  const notInterested = new Set(sig.notInterestedIds);
  const followed = new Set(sig.followedCreatorIds);
  const followedCats = new Set(sig.followedCategories);
  const liked = new Set(sig.likedIds);
  const saved = new Set(sig.savedIds);
  const now = Date.now();
  const searchTerms = sig.searchHistory.map((q) => q.toLowerCase()).slice(0, 8);

  const candidates: ScoredDiscoverVideo[] = [];

  for (const item of videos) {
    if (hiddenCreators.has(item.creator.id)) continue;
    if (hiddenCategories.has(item.category)) continue;
    if (notInterested.has(item.videoId) || notInterested.has(item.id)) continue;

    let score = 50;
    const reasons: string[] = [];

    // 1. Personal Category Affinity & Explicit Topic Follow
    const catWeight = sig.categoryAffinities[item.category] ?? 0;
    if (followedCats.has(item.category)) {
      score += 18;
      reasons.push(`Following ${item.category}`);
    }
    score += catWeight * 2.1;
    if (catWeight > 6 && !reasons.length) {
      reasons.push(`Because you watch ${item.category}`);
    }

    // 2. Followed Creator & Creator Affinity
    if (followed.has(item.creator.id)) {
      score += 26;
      reasons.push(`From ${item.creator.name} you follow`);
    } else {
      const creatorWeight = sig.creatorAffinities[item.creator.id] ?? 0;
      if (creatorWeight > 5) {
        score += creatorWeight * 1.5;
        if (!reasons.length) reasons.push(`More from ${item.creator.name}`);
      }
    }

    // 3. Search Interest Match
    if (searchTerms.length > 0) {
      const hay = `${item.title} ${item.creator.name} ${item.category}`.toLowerCase();
      const matched = searchTerms.find((t) => t.length >= 3 && hay.includes(t));
      if (matched) {
        score += 14;
        if (!reasons.length) reasons.push(`Matches your interest in "${matched}"`);
      }
    }

    // 4. Freshness Curve
    const ageHrs = Math.max(0, (now - item.createdAtMs) / (1000 * 3600));
    if (ageHrs < 24) {
      score += 14;
      if (!reasons.length) reasons.push("Fresh upload today");
    } else if (ageHrs < 72) {
      score += 8;
    } else if (ageHrs < 168) {
      score += 4;
    }

    // 5. Engagement Quality (only when real API stats are present)
    if (item.statsAvailable !== false && item.views > 1000 && item.likes > 0) {
      const ratio = item.likes / Math.max(1, item.views);
      if (ratio > 0.04) score += 6;
      if (ratio > 0.07) score += 4;
    }

    // 6. Native Flick creator boost for community discovery
    if (item.origin === "flick_native") {
      score += 12;
      if (!reasons.length) reasons.push("From a Flick creator");
    }

    // 7. Exposure penalty & replay boost
    const watchRec = sig.watchHistory[item.videoId] || sig.watchHistory[item.id];
    if (watchRec) {
      if (watchRec.replays > 0) {
        score += 4;
      } else if (watchRec.completionPct > 80) {
        score -= 22;
      } else if (watchRec.completionPct < 20 && watchRec.durationSec > 0) {
        score -= 8;
      }
    }

    // 8. Liked / Saved subtle boost
    if (liked.has(item.videoId)) score += 3;
    if (saved.has(item.videoId)) score += 4;

    // 9. Regional & cultural relevance
    if (item.category === "Nigeria" || item.category === "Africa") {
      score += 5;
      if (!reasons.length) reasons.push("Popular in Nigeria & Africa");
    }

    // 10. Diversity variance (±3)
    const hash = (item.videoId.charCodeAt(0) || 0) * 17 + (item.videoId.charCodeAt(1) || 0);
    score += (hash % 7) - 3;

    candidates.push({
      item,
      score: Math.round(score),
      explanation: reasons[0] || "Recommended for you",
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  // Category & Creator Diversity Smoothing: max 2 consecutive from same category or creator
  const diversified: ScoredDiscoverVideo[] = [];
  const remaining = [...candidates];

  while (remaining.length > 0) {
    let nextIdx = 0;
    if (diversified.length >= 2) {
      const last = diversified[diversified.length - 1].item;
      const prev = diversified[diversified.length - 2].item;
      if (last.category === prev.category) {
        const diffIdx = remaining.findIndex((c) => c.item.category !== last.category);
        if (diffIdx !== -1) nextIdx = diffIdx;
      }
    }
    if (diversified.length >= 1 && nextIdx === 0) {
      const lastCreator = diversified[diversified.length - 1].item.creator.id;
      if (remaining[0].item.creator.id === lastCreator) {
        const diffCreator = remaining.findIndex((c) => c.item.creator.id !== lastCreator);
        if (diffCreator !== -1) nextIdx = diffCreator;
      }
    }
    const [picked] = remaining.splice(nextIdx, 1);
    diversified.push(picked);
  }

  return diversified;
}
