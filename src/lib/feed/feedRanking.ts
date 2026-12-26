import type { PostRow } from "@/components/PostCard";

export interface FeedRankingOptions {
  likeCounts: Record<string, number>;
  followingIds: string[];
  currentUserId?: string;
  followedCategories: string[];
  getNewsCategory?: (content: string) => string | null;
}

/**
 * Ranks "For You" posts by blending engagement velocity, recency decay,
 * followed-author affinity, rich media presence, and news topic preference,
 * followed by light author-diversity spreading so one creator never monopolizes
 * consecutive slots in the top of the feed.
 */
export function rankForYouPosts(posts: PostRow[], opts: FeedRankingOptions): PostRow[] {
  const { likeCounts, followingIds, currentUserId, followedCategories, getNewsCategory } = opts;
  const followSet = new Set(followingIds);
  const categorySet = new Set(followedCategories);
  const now = Date.now();

  const scored = posts.map((post) => {
    const likes = likeCounts[post.id] ?? 0;
    const ageHours = Math.max(0.15, (now - new Date(post.created_at).getTime()) / 3_600_000);
    const hasMedia = Boolean(post.media_url || post.image_url);
    const authorId = post.author?.id ?? "";
    const isFollowed = Boolean(authorId && (followSet.has(authorId) || authorId === currentUserId));
    const newsCat = getNewsCategory ? getNewsCategory(post.content) : null;
    const matchesTopic = Boolean(newsCat && categorySet.has(newsCat));

    const affinityBoost = isFollowed ? 1.45 : matchesTopic ? 1.25 : 1;
    const mediaBoost = hasMedia ? 1.18 : 1;
    const freshnessScore = (likes * 2.1 + 3.2) / Math.pow(ageHours + 2.2, 0.88);
    return { post, score: freshnessScore * affinityBoost * mediaBoost };
  });

  scored.sort((a, b) => b.score - a.score);

  // Diversity pass: prevent more than 2 consecutive posts from the same author when alternatives exist.
  const result: PostRow[] = [];
  const remaining = [...scored];
  while (remaining.length > 0) {
    const lastAuthor = result.length > 0 ? result[result.length - 1].author?.id : null;
    const prevAuthor = result.length > 1 ? result[result.length - 2].author?.id : null;
    const avoidAuthor = lastAuthor && lastAuthor === prevAuthor ? lastAuthor : null;

    let pickIdx = 0;
    if (avoidAuthor) {
      const altIdx = remaining.findIndex((item) => item.post.author?.id !== avoidAuthor);
      if (altIdx !== -1 && altIdx <= 6) {
        pickIdx = altIdx;
      }
    }
    const [picked] = remaining.splice(pickIdx, 1);
    result.push(picked.post);
  }

  return result;
}
