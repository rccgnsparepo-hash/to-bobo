import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { StoriesBar, type StoryGroup } from "@/components/StoriesBar";
import { StoryViewer } from "@/components/StoryViewer";
import { TopFlickersBar } from "@/components/home/TopFlickersBar";
import { HomeShortcutBar } from "@/components/home/HomeShortcutBar";
import { rankForYouPosts } from "@/lib/feed/feedRanking";
import { Composer } from "@/components/Composer";
import { PostCard, type PostRow } from "@/components/PostCard";
import { Avatar } from "@/components/Avatar";
import { motion, AnimatePresence } from "framer-motion";
import { saveFeedOffline, getOfflineFeed } from "@/lib/offlineManager";
import { FeedSkeleton } from "@/components/ui/flick-skeletons";
import {
  Search,
  Heart,
  TrendingUp,
  UserPlus,
  Check,
  X,
  Sparkles,
  Filter,
  Flame,
  Zap,
  ExternalLink,
  Radio,
  Eye,
  MessageCircle,
  Camera,
  Compass,
  Building2,
  SlidersHorizontal,
  BellPlus,
} from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { getFollowedUserIds, followUser, unfollowUser, FOLLOWING_EVENT } from "@/lib/follow";
import { toast } from "sonner";
import { LiveWatchView } from "@/components/space/LiveWatchView";
import type { LiveBroadcastSession } from "@/lib/space/types";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";
import type { InstitutionNewsCategoryId } from "@/lib/institutionalNews";
import { useUiTheme } from "@/lib/themeMode";

const CHIPS = ["Following", "For You", "Trending", "Recent", "News"] as const;

type NewsItem = { id: string; title: string; url: string; source: string; image: string | null; ts: number };

export default function HomePage() {
  const { user, session } = useAuth();
  const { isStudio } = useUiTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetPostId = searchParams.get("post") || searchParams.get("p");
  const targetStoryId = searchParams.get("story");
  const tabParam = searchParams.get("tab");
  const catParam = searchParams.get("cat");
  const {
    categories: newsCategories,
    followedCategories,
    isFollowingCategory,
    toggleFollowCategory,
    homeCategoryFilter,
    setHomeCategoryFilter,
    parseNewsPost,
    isDesignatedInstitution,
  } = useInstitutionalNews();

  const [posts, setPosts] = useState<PostRow[]>(() => {
    const cached = getOfflineFeed();
    return (cached?.posts as PostRow[]) || [];
  });
  const [loadingFeed, setLoadingFeed] = useState(() => {
    const cached = getOfflineFeed();
    return !(cached?.posts && cached.posts.length > 0);
  });
  const [feedError, setFeedError] = useState<string | null>(null);
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem("flick:home_likes_v1");
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });
  const [viewer, setViewer] = useState<{ groups: StoryGroup[]; index: number; segmentId?: string } | null>(null);
  const [watchingLiveSession, setWatchingLiveSession] = useState<LiveBroadcastSession | null>(null);
  const [showNewsTopicPicker, setShowNewsTopicPicker] = useState(false);
  const [chip, setChip] = useState<typeof CHIPS[number]>(() => {
    if (tabParam?.toLowerCase() === "following") return "Following";
    if (tabParam?.toLowerCase() === "news") return "News";
    return "For You";
  });
  const [tabDirection, setTabDirection] = useState<1 | -1>(1);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const selectChip = (next: typeof CHIPS[number]) => {
    const prevIdx = CHIPS.indexOf(chip);
    const nextIdx = CHIPS.indexOf(next);
    if (nextIdx !== prevIdx) {
      setTabDirection(nextIdx > prevIdx ? 1 : -1);
    }
    setChip(next);
    if (next === "News") {
      if (homeCategoryFilter === "none") {
        setHomeCategoryFilter(followedCategories.length > 0 ? "followed" : "all_news");
      }
    } else if (homeCategoryFilter !== "none") {
      setHomeCategoryFilter("none");
    }
  };

  useEffect(() => {
    if (tabParam?.toLowerCase() === "following") {
      setChip("Following");
      setHomeCategoryFilter("none");
    } else if (tabParam?.toLowerCase() === "news") {
      setChip("News");
      if (catParam && newsCategories.some((c) => c.id === catParam)) {
        setHomeCategoryFilter(catParam as InstitutionNewsCategoryId);
      } else {
        setHomeCategoryFilter("all_news");
      }
    }
  }, [tabParam, catParam, newsCategories, setHomeCategoryFilter]);

  // Deep-link from DM Story Reply cards: /?story=<storyId>
  useEffect(() => {
    if (!targetStoryId) return;
    let alive = true;
    const openDeepLinkedStory = async () => {
      try {
        const { data } = await supabase
          .from("stories")
          .select("id, author_id, image_url, media_type, caption, created_at, expires_at, author:profiles!stories_author_id_fkey (id, handle, display_name, avatar_url)")
          .eq("id", targetStoryId)
          .maybeSingle();
        if (!alive || !data) {
          if (alive) toast.info("That story is no longer available");
          return;
        }
        const row = data as unknown as {
          id: string;
          author_id: string;
          image_url: string;
          media_type: string | null;
          caption: string | null;
          created_at: string;
          expires_at: string;
          author: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
        };
        if (new Date(row.expires_at).getTime() <= Date.now()) {
          toast.info("This story has expired");
          return;
        }
        const author = row.author || {
          id: row.author_id,
          handle: "user",
          display_name: "Flick User",
          avatar_url: null,
        };
        const nowIso = new Date().toISOString();
        const { data: siblings } = await supabase
          .from("stories")
          .select("id, author_id, image_url, media_type, caption, created_at, expires_at")
          .eq("author_id", row.author_id)
          .gt("expires_at", nowIso)
          .order("created_at", { ascending: true });

        if (!alive) return;
        const segments =
          siblings && siblings.length > 0
            ? (siblings as Array<{
                id: string;
                author_id: string;
                image_url: string;
                media_type: string | null;
                caption: string | null;
                created_at: string;
                expires_at: string;
              }>).map((s) => ({
                id: s.id,
                author_id: s.author_id,
                image_url: s.image_url,
                media_type: (s.media_type === "video" ? "video" : "image") as "video" | "image",
                caption: s.caption,
                created_at: s.created_at,
                expires_at: s.expires_at,
              }))
            : [
                {
                  id: row.id,
                  author_id: row.author_id,
                  image_url: row.image_url,
                  media_type: (row.media_type === "video" ? "video" : "image") as "video" | "image",
                  caption: row.caption,
                  created_at: row.created_at,
                  expires_at: row.expires_at,
                },
              ];

        setViewer({
          groups: [{ author, segments }],
          index: 0,
          segmentId: row.id,
        });
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.delete("story");
          return next;
        }, { replace: true });
      } catch {
        /* ignore */
      }
    };
    void openDeepLinkedStory();
    return () => {
      alive = false;
    };
  }, [targetStoryId, setSearchParams]);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const onStudioSearch = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      setQuery(typeof detail === "string" ? detail : "");
    };
    window.addEventListener("flick:studio-search", onStudioSearch);
    return () => window.removeEventListener("flick:studio-search", onStudioSearch);
  }, []);
  const [people, setPeople] = useState<{ id: string; handle: string; display_name: string; avatar_url: string | null }[]>([]);
  const [suggested, setSuggested] = useState<{ id: string; handle: string; display_name: string; avatar_url: string | null; bio: string | null }[]>([]);
  const [news, setNews] = useState<NewsItem[]>([]);
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [spotlightPost, setSpotlightPost] = useState<PostRow | null>(null);
  const [visibleCount, setVisibleCount] = useState(20);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const scrollAttemptedRef = useRef<string | null>(null);
  const reloadTimerRef = useRef<number | null>(null);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const oldestCursorRef = useRef<string | null>(null);
  const PAGE_SIZE = 30;

  // Load followed users
  useEffect(() => {
    if (!user) return;
    let alive = true;
    getFollowedUserIds(user.id).then((ids) => {
      if (alive) setFollowingIds(ids);
    });

    const onFollowUpdate = (e: Event) => {
      const custom = e as CustomEvent<{ userId: string; following: string[] }>;
      if (custom.detail?.following) {
        setFollowingIds(custom.detail.following);
      }
    };
    window.addEventListener(FOLLOWING_EVENT, onFollowUpdate);
    return () => {
      alive = false;
      window.removeEventListener(FOLLOWING_EVENT, onFollowUpdate);
    };
  }, [user?.id]);

  // Helper to merge like counts for a list of post IDs
  const fetchLikesForIds = async (postIds: string[], replace = false) => {
    if (postIds.length === 0) {
      if (replace) setLikeCounts({});
      return;
    }
    const { data: likes } = await supabase
      .from("likes")
      .select("post_id")
      .in("post_id", postIds);
    const counts: Record<string, number> = {};
    (likes ?? []).forEach((l: { post_id: string }) => {
      counts[l.post_id] = (counts[l.post_id] ?? 0) + 1;
    });
    if (replace) {
      setLikeCounts(counts);
      try {
        localStorage.setItem("flick:home_likes_v1", JSON.stringify(counts));
      } catch {}
    } else {
      setLikeCounts((prev) => {
        const merged = { ...prev, ...counts };
        try {
          localStorage.setItem("flick:home_likes_v1", JSON.stringify(merged));
        } catch {}
        return merged;
      });
    }
  };

  // Load newest feed posts (merging cleanly with any older posts already scrolled)
  const load = async () => {
    try {
      const { data, error } = await supabase
        .from("posts")
        .select("id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)")
        .order("created_at", { ascending: false })
        .limit(PAGE_SIZE);

      let freshRows: PostRow[] = [];
      if (!error && data) {
        // RLS returns 200 [] (not an error) if the JWT isn't attached yet on cold boot.
        if (data.length === 0) {
          const { data: authCheck } = await supabase.auth.getSession();
          const hasLiveJwt = Boolean(authCheck?.session?.access_token);
          if (!hasLiveJwt) {
            setFeedError("Reconnect your account to load flicks.");
            const cached = getOfflineFeed();
            if (cached?.posts?.length) {
              const cachedRows = (cached.posts as PostRow[]).filter(
                (p) => !p.content?.startsWith("[FLICK_ANON|")
              );
              setPosts(cachedRows);
              await fetchLikesForIds(cachedRows.map((p) => p.id), true);
            }
            return;
          }
        }
        setFeedError(null);
        const rawCount = data.length;
        freshRows = (data as unknown as PostRow[]).filter(
          (p) => !p.content?.startsWith("[FLICK_ANON|")
        );
        if (rawCount < PAGE_SIZE) {
          setHasMore(false);
        }
        if (data.length > 0 && !oldestCursorRef.current) {
          oldestCursorRef.current = data[data.length - 1].created_at;
        }
        setPosts((prev) => {
          const freshIds = new Set(freshRows.map((p) => p.id));
          // Keep older posts already fetched below the first page window
          const oldestFreshTs = data.length > 0 ? data[data.length - 1].created_at : null;
          const preservedOlder = oldestFreshTs
            ? prev.filter((p) => !freshIds.has(p.id) && p.created_at < oldestFreshTs)
            : [];
          const merged = [...freshRows, ...preservedOlder];
          if (merged.length > 0) {
            saveFeedOffline(merged.slice(0, 60));
          }
          return merged;
        });
        await fetchLikesForIds(freshRows.map((p) => p.id), false);
      } else {
        if (error) {
          setFeedError(error.message || "Could not load flicks right now.");
        }
        const cached = getOfflineFeed();
        if (cached?.posts?.length) {
          const cachedRows = (cached.posts as PostRow[]).filter(
            (p) => !p.content?.startsWith("[FLICK_ANON|")
          );
          setPosts(cachedRows);
          await fetchLikesForIds(cachedRows.map((p) => p.id), true);
        }
      }
    } catch (err) {
      setFeedError((err as Error)?.message || "Could not reach Flick servers right now.");
      const cached = getOfflineFeed();
      if (cached?.posts?.length) setPosts(cached.posts as PostRow[]);
    } finally {
      setLoadingFeed(false);
    }
  };

  // Load older posts using cursor pagination so scrolling never stops early
  const loadOlder = async () => {
    if (loadingMoreRef.current || !hasMore) return;
    const cursor = oldestCursorRef.current ?? (posts.length > 0 ? posts[posts.length - 1].created_at : null);
    if (!cursor) {
      setHasMore(false);
      return;
    }

    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const { data, error } = await supabase
        .from("posts")
        .select("id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)")
        .lt("created_at", cursor)
        .order("created_at", { ascending: false })
        .limit(PAGE_SIZE);

      if (error || !data || data.length === 0) {
        setHasMore(false);
        return;
      }

      oldestCursorRef.current = data[data.length - 1].created_at;
      if (data.length < PAGE_SIZE) {
        setHasMore(false);
      }

      const olderRows = (data as unknown as PostRow[]).filter(
        (p) => !p.content?.startsWith("[FLICK_ANON|")
      );

      if (olderRows.length > 0) {
        setPosts((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const unique = olderRows.filter((p) => !existingIds.has(p.id));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
        await fetchLikesForIds(olderRows.map((p) => p.id), false);
      }
    } catch {
      // keep current posts intact
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    void load();

    const scheduleLoad = () => {
      if (reloadTimerRef.current) window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = window.setTimeout(() => {
        void load();
      }, 400);
    };

    const onFeedRefresh = () => {
      scheduleLoad();
    };
    const onAuthReady = () => {
      scheduleLoad();
    };
    window.addEventListener("flick:feed-refresh", onFeedRefresh);
    window.addEventListener("flick:auth-ready", onAuthReady);

    const ch = supabase
      .channel("posts-feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, (payload) => {
        const content = (payload.new as { content?: string } | null)?.content;
        if (content?.startsWith("[FLICK_ANON|")) return;
        scheduleLoad();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "likes" }, () => {
        scheduleLoad();
      })
      .subscribe();
    return () => {
      if (reloadTimerRef.current) window.clearTimeout(reloadTimerRef.current);
      window.removeEventListener("flick:feed-refresh", onFeedRefresh);
      window.removeEventListener("flick:auth-ready", onAuthReady);
      supabase.removeChannel(ch);
    };
  }, [session?.access_token, user?.id]);

  // Reset visible slice when user changes feed tab/filter
  useEffect(() => {
    setVisibleCount(20);
  }, [chip, homeCategoryFilter, query]);

  // Handle direct targetPostId (?post=...) query parameter without repeated scroll churn
  useEffect(() => {
    if (!targetPostId) {
      setSpotlightPost(null);
      scrollAttemptedRef.current = null;
      return;
    }

    if (scrollAttemptedRef.current === targetPostId) return;

    const highlight = () => {
      const el = document.getElementById(`post-${targetPostId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-2", "ring-snap");
        window.setTimeout(() => el.classList.remove("ring-2", "ring-snap"), 2500);
      }
    };

    // Check if post already exists in memory
    const existing = posts.find((p) => p.id === targetPostId);
    if (existing) {
      scrollAttemptedRef.current = targetPostId;
      setSpotlightPost(existing);
      const t = window.setTimeout(highlight, 300);
      return () => window.clearTimeout(t);
    }

    // Fetch directly from database
    let alive = true;
    supabase
      .from("posts")
      .select("id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)")
      .eq("id", targetPostId)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive || !data) return;
        const row = data as unknown as PostRow;
        if (row.content?.startsWith("[FLICK_ANON|")) return;
        scrollAttemptedRef.current = targetPostId;
        setSpotlightPost(row);
        setPosts((prev) => (prev.some((p) => p.id === row.id) ? prev : [row, ...prev]));
        window.setTimeout(highlight, 300);
      });

    return () => {
      alive = false;
    };
  }, [targetPostId, posts.length]);

  // Suggested people ("Who to follow")
  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("id, handle, display_name, avatar_url, bio")
      .neq("id", user.id)
      .limit(6)
      .then(({ data }) => setSuggested((data ?? []) as typeof suggested));
  }, [user?.id, session?.access_token]);

  // Today's news
  useEffect(() => {
    fetch("https://hn.algolia.com/api/v1/search?tags=front_page")
      .then((r) => r.json())
      .then((j) => {
        const items: NewsItem[] = (j.hits ?? []).slice(0, 6).map((h: { objectID: string; title: string; url: string | null; created_at_i: number }) => ({
          id: `hn-${h.objectID}`,
          title: h.title,
          url: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID}`,
          source: "Hacker News",
          image: null,
          ts: h.created_at_i * 1000,
        }));
        setNews(items);
      })
      .catch(() => {});
  }, []);

  // User search
  useEffect(() => {
    if (!query.trim()) {
      setPeople([]);
      return;
    }
    const t = setTimeout(async () => {
      const q = query.trim().replace(/^@/, "");
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .or(`handle.ilike.%${q}%,display_name.ilike.%${q}%`)
        .limit(8);
      setPeople((data ?? []) as typeof people);
    }, 220);
    return () => clearTimeout(t);
  }, [query]);

  const searching = query.trim().length > 0;

  // Filter posts based on search query
  const queryFiltered = useMemo(() => {
    if (!searching) return posts;
    const q = query.trim().replace(/^@/, "").toLowerCase();
    return posts.filter(
      (p) =>
        p.author?.handle?.toLowerCase().includes(q) ||
        p.author?.display_name?.toLowerCase().includes(q) ||
        p.content?.toLowerCase().includes(q)
    );
  }, [posts, query, searching]);

  // Pre-parse institutional news metadata per post
  const newsMetaByPostId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof parseNewsPost>>();
    for (const p of posts) {
      map.set(p.id, parseNewsPost(p.content));
    }
    return map;
  }, [posts, parseNewsPost]);

  const newsCountsByCategory = useMemo(() => {
    const counts: Record<string, number> = { all_news: 0, followed: 0 };
    for (const p of posts) {
      const meta = newsMetaByPostId.get(p.id);
      if (!meta) continue;
      counts.all_news += 1;
      counts[meta.category] = (counts[meta.category] || 0) + 1;
      if (followedCategories.includes(meta.category)) {
        counts.followed += 1;
      }
    }
    return counts;
  }, [posts, newsMetaByPostId, followedCategories]);

  // Follow & News-category filtered posts
  const followFiltered = useMemo(() => {
    if (searching) return queryFiltered;

    let base = queryFiltered;
    if (chip === "Following") {
      // Include followed accounts, own posts, and institutional news matching followed categories
      base = queryFiltered.filter((p) => {
        const isAuthorFollowed =
          (user && p.author?.id === user.id) ||
          (p.author?.id && followingIds.includes(p.author.id));
        const meta = newsMetaByPostId.get(p.id);
        const isCategoryFollowed = Boolean(meta && followedCategories.includes(meta.category));
        return isAuthorFollowed || isCategoryFollowed;
      });
    }

    const activeFilter =
      chip === "News" && homeCategoryFilter === "none" ? "all_news" : homeCategoryFilter;

    if (activeFilter === "all_news") {
      return base.filter((p) => Boolean(newsMetaByPostId.get(p.id)));
    }
    if (activeFilter === "followed") {
      return base.filter((p) => {
        const meta = newsMetaByPostId.get(p.id);
        return Boolean(meta && followedCategories.includes(meta.category));
      });
    }
    if (activeFilter !== "none") {
      return base.filter((p) => newsMetaByPostId.get(p.id)?.category === activeFilter);
    }

    return base;
  }, [
    queryFiltered,
    chip,
    followingIds,
    user,
    searching,
    homeCategoryFilter,
    newsMetaByPostId,
    followedCategories,
  ]);

  // Sorting algorithm based on active chip:
  // - "Following" / "Recent" / "News": reverse chronological (newest first)
  // - "Trending": engagement velocity weighted by recency decay
  // - "For You": discovery algorithm blending engagement score + freshness
  const ordered = useMemo(() => {
    if (chip === "Recent" || chip === "Following" || chip === "News") {
      return [...followFiltered].sort(
        (a, b) => +new Date(b.created_at) - +new Date(a.created_at)
      );
    }
    if (chip === "Trending") {
      return [...followFiltered].sort((a, b) => {
        const likesA = likeCounts[a.id] ?? 0;
        const likesB = likeCounts[b.id] ?? 0;
        const now = Date.now();
        const ageHoursA = Math.max(0.1, (now - new Date(a.created_at).getTime()) / 3600000);
        const ageHoursB = Math.max(0.1, (now - new Date(b.created_at).getTime()) / 3600000);
        const scoreA = (likesA + 1) / Math.pow(ageHoursA + 1, 1.2);
        const scoreB = (likesB + 1) / Math.pow(ageHoursB + 1, 1.2);
        return scoreB - scoreA;
      });
    }
    // "For You" personalized discovery algorithm with diversity damping
    return rankForYouPosts(followFiltered, {
      likeCounts,
      followingIds,
      currentUserId: user?.id,
      followedCategories,
      getNewsCategory: (content) => parseNewsPost(content)?.category ?? null,
    });
  }, [followFiltered, chip, likeCounts, followingIds, user?.id, followedCategories, parseNewsPost]);

  // Automatically expand visible slice and fetch older posts when scrolling near bottom
  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel) return;

    const root = document.querySelector<HTMLElement>("[data-app-viewport]");
    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.some((entry) => entry.isIntersecting);
        if (!hit) return;

        if (ordered.length > visibleCount) {
          setVisibleCount((c) => c + 20);
        } else if (hasMore && !loadingMoreRef.current && !searching) {
          void loadOlder();
        }
      },
      {
        root: root || null,
        rootMargin: "600px 0px",
        threshold: 0,
      }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered.length, visibleCount, hasMore, searching, chip, homeCategoryFilter, query]);

  // Featured media flicks (top liked flicks with media)
  // FIX: Featured does NOT subtract from main feed! Main feed always renders all matching flicks in order.
  const featured = useMemo(() => {
    return posts
      .filter((p) => p.media_url || p.image_url)
      .sort((a, b) => (likeCounts[b.id] ?? 0) - (likeCounts[a.id] ?? 0))
      .slice(0, 8);
  }, [posts, likeCounts]);
  const popularMedia = featured;

  const toggleFollowUser = async (targetId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!user) {
      toast.error("Please sign in to follow flickers");
      return;
    }
    const isCurrentlyFollowing = followingIds.includes(targetId);
    if (isCurrentlyFollowing) {
      const next = await unfollowUser(user.id, targetId);
      setFollowingIds(next);
      toast.info("Unfollowed");
    } else {
      const next = await followUser(user.id, targetId);
      setFollowingIds(next);
      toast.success("Following flicker! Their flicks appear in your Following tab ⚡️");
    }
  };

  return (
    <>
      {/* Target post spotlight alert banner (when navigating from profile/saved with ?post=...) */}
      <AnimatePresence>
        {targetPostId && spotlightPost && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="mx-4 sm:mx-6 mt-3 p-3 rounded-2xl bg-snap/15 border border-snap/40 flex items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-4 h-4 text-snap shrink-0" />
              <div className="truncate">
                <span className="font-bold text-foreground">Focused flick</span> by{" "}
                <span className="text-snap font-semibold">@{spotlightPost.author?.handle}</span>
              </div>
            </div>
            <button
              onClick={() => {
                setSearchParams({});
                setSpotlightPost(null);
              }}
              className="px-2.5 py-1 rounded-full bg-secondary hover:bg-secondary/80 font-semibold text-[11px] text-muted-foreground hover:text-foreground shrink-0"
            >
              Clear filter
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Stories Bar at top */}
      {!searching && (
        <StoriesBar
          onView={(groups, index) => setViewer({ groups, index })}
          onWatchLive={(live) => setWatchingLiveSession(live)}
        />
      )}

      {/* Top Flickers Hall of Fame */}
      {!searching && <TopFlickersBar />}

      {/* Customizable Hub Shortcut Bar */}
      {!searching && <HomeShortcutBar />}

      {/* Composer */}
      {!searching && <Composer onPosted={load} />}

      {/* Search Bar Capsule with Filter Button (always shown on mobile/tablet; hidden on desktop xl+ in Studio since top bar has search) */}
      <div className={`px-4 sm:px-6 pt-2 pb-1 relative ${isStudio ? "xl:hidden" : ""}`}>
        <div className="flex items-center gap-2 bg-secondary/60 backdrop-blur-xl border border-border/70 rounded-full px-4 py-2 focus-within:border-snap/60 focus-within:ring-1 focus-within:ring-snap/30 shadow-inner">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search creators, drops, tags, or flicks…"
            className="bg-transparent flex-1 text-sm focus:outline-none placeholder:text-muted-foreground text-foreground min-w-0"
          />
          {query && (
            <button onClick={() => setQuery("")} className="p-1 text-muted-foreground hover:text-foreground">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <div className="h-4 w-px bg-border/60 mx-1" />
          <button
            type="button"
            onClick={() => setChip((prev) => (prev === "Trending" ? "For You" : "Trending"))}
            className="p-1 text-muted-foreground hover:text-snap transition"
            title="Toggle Filter"
          >
            <Filter className="w-4 h-4" />
          </button>
        </div>

        {searching && people.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            className="absolute left-4 right-4 sm:left-6 sm:right-6 mt-2 card-glass rounded-2xl overflow-hidden z-20 shadow-2xl border border-border/80"
          >
            {people.map((p) => (
              <button
                key={p.id}
                onClick={() => setQuery("@" + p.handle)}
                className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-secondary/60 text-left transition"
              >
                <Avatar url={p.avatar_url} name={p.display_name} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate text-foreground">{p.display_name}</div>
                  <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                </div>
              </button>
            ))}
          </motion.div>
        )}
      </div>

      {/* Home Feed Tabs & News Topic Toggle */}
      <div className="px-4 sm:px-6 pt-2.5 pb-1.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-2 overflow-x-auto no-scrollbar py-0.5">
            {CHIPS.map((c) => {
              const isActive = chip === c;
              return (
                <motion.button
                  key={c}
                  whileTap={{ scale: 0.94 }}
                  onClick={() => selectChip(c)}
                  className={`relative px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 cursor-pointer ${
                    isActive
                      ? "text-snap-foreground"
                      : "bg-secondary/60 hover:bg-secondary text-muted-foreground hover:text-foreground border border-border/70"
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="home-feed-tab-pill"
                      transition={{ type: "spring", stiffness: 440, damping: 32, mass: 0.78 }}
                      className="absolute inset-0 rounded-xl bg-snap nb-chip-active"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-1.5">
                    {c === "Trending" && <Flame className="w-3.5 h-3.5" />}
                    {c === "For You" && <Sparkles className="w-3.5 h-3.5" />}
                    {c === "Following" && <UserPlus className="w-3.5 h-3.5" />}
                    {c === "Recent" && <Compass className="w-3.5 h-3.5" />}
                    {c === "News" && <Building2 className="w-3.5 h-3.5" />}
                    <span>{c}</span>
                  </span>
                </motion.button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setShowNewsTopicPicker((prev) => !prev)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1.5 transition ${
              showNewsTopicPicker || homeCategoryFilter !== "none"
                ? "bg-card border-snap/60 text-snap"
                : "bg-secondary/50 border-border text-muted-foreground hover:text-foreground"
            }`}
            title="Follow & Filter News Categories"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Topics</span>
            {followedCategories.length > 0 && (
              <span className="font-mono text-[10px] tabular-nums">
                ({followedCategories.length})
              </span>
            )}
          </button>
        </div>

        {/* Institutional News Category Filter Strip (visible on News tab or when topic filtering/picker is active) */}
        {(chip === "News" || homeCategoryFilter !== "none" || showNewsTopicPicker) && (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {chip !== "News" && (
                <button
                  type="button"
                  onClick={() => setHomeCategoryFilter("none")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 transition ${
                    homeCategoryFilter === "none"
                      ? "bg-foreground text-background border-foreground"
                      : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  All Posts
                </button>
              )}
              <button
                type="button"
                onClick={() => setHomeCategoryFilter("followed")}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1.5 transition ${
                  homeCategoryFilter === "followed"
                    ? "bg-snap text-snap-foreground border-snap"
                    : "bg-secondary/50 text-foreground/85 border-border hover:bg-secondary"
                }`}
              >
                <span>My Followed Topics</span>
                <span className="font-mono text-[10px] tabular-nums opacity-80">
                  {newsCountsByCategory.followed || 0}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setHomeCategoryFilter("all_news")}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1.5 transition ${
                  homeCategoryFilter === "all_news"
                    ? "bg-card text-foreground border-snap"
                    : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                <span>All News</span>
                <span className="font-mono text-[10px] tabular-nums opacity-80">
                  {newsCountsByCategory.all_news || 0}
                </span>
              </button>
              {newsCategories.map((cat) => {
                const active = homeCategoryFilter === cat.id;
                const count = newsCountsByCategory[cat.id] || 0;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setHomeCategoryFilter(active ? "all_news" : cat.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 flex items-center gap-1.5 transition ${
                      active
                        ? "bg-card text-foreground border-snap"
                        : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    <span>{cat.label}</span>
                    {count > 0 && (
                      <span className="font-mono text-[10px] tabular-nums opacity-75">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Expandable Follow & Customize Institutional Categories Tray */}
            {showNewsTopicPicker && (
              <div className="p-3.5 rounded-2xl bg-card border border-border space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-foreground">
                      Follow Institutional News Categories
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Followed categories automatically appear in your Following &amp; My Topics feed.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("flick:open-post-modal", {
                            detail: { mode: "institution" },
                          })
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-snap text-snap-foreground text-[11px] font-bold whitespace-nowrap"
                    >
                      {isDesignatedInstitution ? "Post News" : "Institution Desk"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewsTopicPicker(false)}
                      className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary"
                      aria-label="Close topic picker"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-2">
                  {newsCategories.map((cat) => {
                    const followed = isFollowingCategory(cat.id);
                    const count = newsCountsByCategory[cat.id] || 0;
                    return (
                      <div
                        key={cat.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-secondary/40 border border-border/70"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setChip("News");
                            setHomeCategoryFilter(cat.id);
                          }}
                          className="min-w-0 text-left flex-1 group"
                        >
                          <div className="flex items-center gap-2 text-xs font-bold text-foreground group-hover:text-snap transition truncate">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: cat.accentHex }}
                            />
                            <span className="truncate">{cat.label}</span>
                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                              · {count}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {cat.description}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => void toggleFollowCategory(cat.id)}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 transition flex items-center gap-1 ${
                            followed
                              ? "bg-secondary text-foreground border border-border hover:bg-secondary/80"
                              : "bg-snap text-snap-foreground hover:opacity-90"
                          }`}
                        >
                          {followed ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Following</span>
                            </>
                          ) : (
                            <>
                              <BellPlus className="w-3 h-3" />
                              <span>Follow</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Today's News */}
      {!searching && news.length > 0 && chip === "Trending" && (
        <section className="px-5 pt-5 xl:hidden">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-display text-lg flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-snap" /> Today's News
            </h2>
            <Link to="/news" className="text-xs text-snap font-semibold">
              See all →
            </Link>
          </div>
          <div className="space-y-3">
            {news.slice(0, 3).map((n, i) => (
              <motion.button
                key={n.id}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                onClick={() => window.location.assign(`/news/read?u=${encodeURIComponent(n.url)}&t=${encodeURIComponent(n.title)}`)}
                className="block w-full text-left card-glass rounded-2xl p-3 hover:bg-secondary/40 transition"
              >
                <div className="font-semibold leading-tight text-[15px] line-clamp-2">{n.title}</div>
                <div className="text-[11px] text-muted-foreground mt-1.5">
                  {formatDistanceToNowStrict(new Date(n.ts))} ago · {n.source}
                </div>
              </motion.button>
            ))}
          </div>
        </section>
      )}

      {/* Featured Carousel (Classic theme) */}
      {!searching && featured.length > 0 && (chip === "For You" || chip === "Trending") && (
        <section className="px-5 pt-4">
          <div className="flex items-baseline justify-between mb-3">
            <h2 className="font-display text-lg flex items-center gap-1.5">
              <span>Featured flicks</span>
              <span className="text-[10px] font-bold uppercase tracking-wider text-snap bg-snap/15 px-2 py-0.5 rounded-full">
                Tap to view
              </span>
            </h2>
            <span className="text-xs text-snap font-semibold">Top liked</span>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar -mx-5 px-5 pb-3">
            {featured.map((p, i) => {
              const src = p.media_url ?? p.image_url!;
              return (
                <motion.article
                  key={`feat-${p.id}`}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.05 }}
                  whileHover={{ y: -4, scale: 1.02 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    setSearchParams({ post: p.id });
                    const el = document.getElementById(`post-${p.id}`);
                    if (el) {
                      el.scrollIntoView({ behavior: "smooth", block: "center" });
                      el.classList.add("ring-2", "ring-snap");
                      setTimeout(() => el.classList.remove("ring-2", "ring-snap"), 2000);
                    }
                  }}
                  className="card-glass rounded-3xl overflow-hidden shrink-0 w-[244px] shadow-xl cursor-pointer group border border-border/80 hover:border-snap/50 transition-all"
                >
                  <div className="relative h-[218px] bg-secondary">
                    {p.media_type === "video" && src ? (
                      <video
                        src={src}
                        muted
                        loop
                        preload="metadata"
                        playsInline
                        onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})}
                        onMouseLeave={(e) => e.currentTarget.pause()}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = "none";
                        }}
                      />
                    ) : src ? (
                      <img
                        src={src}
                        alt=""
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        loading="lazy"
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="w-full h-full bg-secondary/80 flex items-center justify-center text-muted-foreground text-xs font-bold">
                        flick
                      </div>
                    )}
                    <span className="absolute top-2 left-2 bg-background/80 backdrop-blur text-[10px] px-2 py-1 rounded-full font-medium shadow-sm">
                      {formatDistanceToNowStrict(new Date(p.created_at))}
                    </span>
                    <span className="absolute top-2 right-2 bg-background/80 backdrop-blur text-[10px] px-2 py-1 rounded-full flex items-center gap-1 font-bold text-snap shadow-sm">
                      <Heart className="w-3 h-3 fill-snap" /> {likeCounts[p.id] ?? 0}
                    </span>
                  </div>
                  <div className="p-3 flex items-center gap-2">
                    <Avatar url={p.author?.avatar_url} name={p.author?.display_name} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate group-hover:text-snap transition">
                        @{p.author?.handle}
                      </div>
                      <div className="text-[10px] text-muted-foreground truncate">{p.content || "Flick moment"}</div>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </section>
      )}

      {/* Suggested Flickers ("Who to follow") with interactive Follow toggle */}
      {!searching && suggested.length > 0 && chip === "Following" && ordered.length === 0 && (
        <section className="px-5 pt-4">
          <div className="card-glass rounded-3xl p-6 text-center space-y-3 border border-border">
            <UserPlus className="w-10 h-10 text-snap mx-auto" />
            <h3 className="font-display text-xl">Your Following feed is quiet</h3>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Follow creators below to see their flicks and stories right here in your personal feed.
            </p>
            <div className="pt-2 grid sm:grid-cols-2 gap-2 text-left">
              {suggested.slice(0, 4).map((s) => {
                const isFollowing = followingIds.includes(s.id);
                return (
                  <div key={s.id} className="flex items-center gap-3 p-3 bg-secondary/60 rounded-2xl">
                    <Link to={`/u/${s.handle}`}>
                      <Avatar url={s.avatar_url} name={s.display_name} size={40} />
                    </Link>
                    <div className="flex-1 min-w-0">
                      <Link to={`/u/${s.handle}`} className="block font-semibold text-xs truncate">
                        {s.display_name}
                      </Link>
                      <div className="text-[10px] text-muted-foreground truncate">@{s.handle}</div>
                    </div>
                    <button
                      onClick={(e) => toggleFollowUser(s.id, e)}
                      className={`text-xs font-bold px-3 py-1.5 rounded-full transition ${
                        isFollowing
                          ? "bg-secondary text-muted-foreground hover:bg-secondary/80"
                          : "bg-snap text-snap-foreground hover:opacity-90"
                      }`}
                    >
                      {isFollowing ? "Following" : "+ Follow"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Feed (supports gentle horizontal swipe between feed tabs with spring + fade physics) */}
      <section
        onTouchStart={(e) => {
          if (searching) return;
          const t = e.touches[0];
          swipeStartRef.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          if (searching || !swipeStartRef.current) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - swipeStartRef.current.x;
          const dy = t.clientY - swipeStartRef.current.y;
          swipeStartRef.current = null;
          if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.55) return;
          const curIdx = CHIPS.indexOf(chip);
          if (dx < 0 && curIdx < CHIPS.length - 1) {
            selectChip(CHIPS[curIdx + 1]);
          } else if (dx > 0 && curIdx > 0) {
            selectChip(CHIPS[curIdx - 1]);
          }
        }}
        className={`${isStudio ? "px-4 sm:px-6 xl:px-0 pt-3 pb-28 xl:pb-24" : "px-2 xl:px-0 pt-4 pb-28 xl:pb-20"}`}
      >
        <div className={`flex items-baseline justify-between mb-3 ${isStudio ? "px-0" : "px-3 xl:px-1"}`}>
          <h2 className="font-display text-lg text-foreground">
            {searching
              ? `Results for "${query}"`
              : homeCategoryFilter === "followed"
              ? "Followed News Topics"
              : homeCategoryFilter === "all_news"
              ? "Institutional News"
              : homeCategoryFilter !== "none"
              ? newsCategories.find((c) => c.id === homeCategoryFilter)?.label || "News"
              : chip === "Following"
              ? "Following"
              : chip === "Recent"
              ? "Recent"
              : chip === "Trending"
              ? "Trending"
              : chip === "News"
              ? "Institutional News"
              : "For You"}
          </h2>
          <span className="text-xs font-mono tabular-nums text-muted-foreground">
            {ordered.length} {chip === "News" || homeCategoryFilter !== "none" ? "update" : "flick"}
            {ordered.length === 1 ? "" : "s"}
          </span>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${chip}-${homeCategoryFilter}-${searching ? "s" : "f"}`}
            initial={{ opacity: 0, x: tabDirection * 22 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: tabDirection * -14 }}
            transition={{ type: "spring", stiffness: 390, damping: 32, mass: 0.78 }}
          >
            {loadingFeed && ordered.length === 0 && (
              <FeedSkeleton count={3} />
            )}

            {!loadingFeed && ordered.length === 0 && (
              <div className="text-center py-16 px-4 space-y-3">
                <p className="text-sm text-muted-foreground">
                  {feedError
                    ? feedError
                    : searching
                      ? "Nothing here yet."
                      : homeCategoryFilter === "followed" && followedCategories.length === 0
                        ? "You are not following any institutional news categories yet."
                        : chip === "News" || homeCategoryFilter !== "none"
                          ? "No institutional news bulletins match this category filter yet."
                          : chip === "Following"
                            ? "Follow flickers or news topics above to see their posts."
                            : "No flicks yet. Be the first."}
                </p>
                {feedError && (
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setLoadingFeed(true);
                        void load();
                      }}
                      className="px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:opacity-90 transition cursor-pointer"
                    >
                      Retry
                    </button>
                    <Link
                      to="/auth?reason=expired"
                      className="px-4 py-2 rounded-xl bg-secondary border border-border text-xs font-bold text-foreground hover:bg-secondary/80 transition"
                    >
                      Sign in again
                    </Link>
                  </div>
                )}
                {(chip === "News" || homeCategoryFilter !== "none") && (
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setShowNewsTopicPicker(true)}
                      className="px-4 py-2 rounded-xl bg-secondary border border-border text-xs font-bold text-foreground hover:bg-secondary/80 transition"
                    >
                      Choose Categories to Follow
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("flick:open-post-modal", {
                            detail: { mode: "institution" },
                          })
                        )
                      }
                      className="px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:opacity-90 transition"
                    >
                      Publish Institution Bulletin
                    </button>
                  </div>
                )}
              </div>
            )}

            <div
              className={
                isStudio
                  ? "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start"
                  : "lg:grid lg:grid-cols-2 2xl:grid-cols-3 lg:gap-5 lg:items-start space-y-4 lg:space-y-0"
              }
            >
              {ordered.slice(0, visibleCount).map((p) => (
                <div
                  key={p.id}
                  id={`post-${p.id}`}
                  className={`feed-item-cv ${targetPostId === p.id ? "ring-2 ring-snap rounded-3xl" : ""}`}
                >
                  <PostCard post={p} />
                </div>
              ))}
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Seamless Infinite Scroll Sentinel & Status Footer */}
        <div ref={loadMoreSentinelRef} className="pt-6 pb-4">
          {loadingMore && (
            <FeedSkeleton count={2} />
          )}

          {!loadingMore && ordered.length > visibleCount && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 20)}
                className="px-6 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold text-foreground transition"
              >
                Load more ({ordered.length - visibleCount} more ready)
              </button>
            </div>
          )}

          {!loadingMore && ordered.length <= visibleCount && hasMore && ordered.length > 0 && !searching && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => void loadOlder()}
                className="px-6 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold text-foreground transition"
              >
                Load older posts
              </button>
            </div>
          )}

          {!loadingMore && !hasMore && ordered.length > 0 && (
            <p className="text-center text-xs text-muted-foreground py-4">
              You&apos;re all caught up
            </p>
          )}
        </div>
      </section>

      <StoryViewer
        groups={viewer?.groups ?? null}
        startIndex={viewer?.index ?? 0}
        startSegmentId={viewer?.segmentId}
        onClose={() => setViewer(null)}
      />

      {watchingLiveSession && (
        <LiveWatchView
          session={watchingLiveSession}
          onClose={() => setWatchingLiveSession(null)}
        />
      )}
    </>
  );
}
