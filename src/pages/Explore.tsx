import { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  Search,
  X,
  TrendingUp,
  UserPlus,
  Check,
  Sparkles,
  Lock,
  Clock,
  Compass,
  AlertCircle,
  RefreshCw,
  Info,
  Building2,
  Megaphone,
  ChevronRight,
  Radio,
  Image as ImageIcon,
  Film,
  Hash,
  Users,
  Fingerprint,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { Avatar } from "@/components/Avatar";
import { PostCard, type PostRow } from "@/components/PostCard";
import { TrendDashboard } from "@/components/insights/TrendDashboard";
import { motion, AnimatePresence } from "framer-motion";
import { followUser, unfollowUser, getFollowedUserIds } from "@/lib/follow";
import { getBlockedUserIds, getMutedUserIds } from "@/lib/safety/safetyService";
import { toast } from "sonner";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { SpaceService } from "@/lib/space/spaceService";
import type { LiveBroadcastSession } from "@/lib/space/types";
import {
  INSTITUTION_NEWS_CATEGORIES,
  parseInstitutionalNewsPost,
  type InstitutionNewsCategoryId,
} from "@/lib/institutionalNews";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";
import { FyopPanel } from "@/components/explore/FyopPanel";

type SearchTab = "top" | "people" | "posts" | "photos" | "videos" | "tags";
type ExploreViewTab = "discover" | "fyop" | "news";
type CreatorFilter = "all" | "popular" | "active" | "verified";

type SuggestedAccount = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  is_private?: boolean;
  followersCount?: number;
  postsCount?: number;
  verified?: boolean;
  why: string;
};

type LiveHashtag = {
  tag: string;
  count: number;
};

function extractRealHashtags(posts: PostRow[]): LiveHashtag[] {
  const counts = new Map<string, { display: string; count: number }>();
  const regex = /#([a-zA-Z0-9_]{2,32})/g;
  for (const post of posts) {
    if (!post.content || post.content.startsWith("[FLICK_ANON|")) continue;
    const seenInPost = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = regex.exec(post.content)) !== null) {
      const lower = match[1].toLowerCase();
      if (seenInPost.has(lower)) continue;
      seenInPost.add(lower);
      const existing = counts.get(lower);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(lower, { display: `#${match[1]}`, count: 1 });
      }
    }
    regex.lastIndex = 0;
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 9)
    .map((entry) => ({ tag: entry.display, count: entry.count }));
}

export default function ExplorePage() {
  const { user, session } = useAuth();
  const {
    institutionProfile,
    isFollowingCategory,
    toggleFollowCategory,
  } = useInstitutionalNews();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get("q") || "";
  const [query, setQuery] = useState(initialQuery);
  const [activeTab, setActiveTab] = useState<SearchTab>("top");
  const [viewTab, setViewTab] = useState<ExploreViewTab>(() => {
    const t = searchParams.get("tab");
    if (t === "news") return "news";
    if (t === "fyop") return "fyop";
    return "discover";
  });
  const [newsCategory, setNewsCategory] = useState<"all" | InstitutionNewsCategoryId>(() => {
    const raw = searchParams.get("cat");
    return INSTITUTION_NEWS_CATEGORIES.some((c) => c.id === raw)
      ? (raw as InstitutionNewsCategoryId)
      : "all";
  });
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("flick:recent_searches") || "[]");
    } catch {
      return [];
    }
  });

  const [loading, setLoading] = useState(false);
  const [newsLoading, setNewsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Results
  const [peopleResults, setPeopleResults] = useState<SuggestedAccount[]>([]);
  const [postResults, setPostResults] = useState<PostRow[]>([]);
  const [discoverPosts, setDiscoverPosts] = useState<PostRow[]>(() => {
    try {
      const raw = localStorage.getItem("flick:explore_discover_v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { posts?: PostRow[] };
      return Array.isArray(parsed.posts) ? parsed.posts : [];
    } catch {
      return [];
    }
  });
  const [newsPosts, setNewsPosts] = useState<PostRow[]>([]);
  const [suggestedAccounts, setSuggestedAccounts] = useState<SuggestedAccount[]>(() => {
    try {
      const raw = localStorage.getItem("flick:explore_discover_v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { accounts?: SuggestedAccount[] };
      return Array.isArray(parsed.accounts) ? parsed.accounts : [];
    } catch {
      return [];
    }
  });
  const [creatorFilter, setCreatorFilter] = useState<CreatorFilter>("all");
  const [showAllCreators, setShowAllCreators] = useState(false);
  const [searchRetryKey, setSearchRetryKey] = useState(0);
  const [liveNow, setLiveNow] = useState<LiveBroadcastSession[]>(() =>
    SpaceService.getLiveSessions().filter((s) => s.status === "live" || s.status === "starting")
  );

  // Safety filters
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [mutedIds, setMutedIds] = useState<string[]>([]);
  const [followingIds, setFollowingIds] = useState<string[]>([]);

  // Pagination size
  const PAGE_SIZE = 40;

  // Load safety filters
  useEffect(() => {
    if (!user) return;
    Promise.all([
      getBlockedUserIds(user.id),
      getMutedUserIds(user.id),
      getFollowedUserIds(user.id),
    ]).then(([blocks, mutes, follows]) => {
      setBlockedIds(blocks);
      setMutedIds(mutes);
      setFollowingIds(follows);
    });
  }, [user]);

  // Load discover posts & suggested accounts on mount (silent refresh when cached)
  const loadDiscover = async () => {
    const hasCached = discoverPosts.length > 0;
    if (!hasCached) setLoading(true);
    setError(null);
    try {
      // 1. Discover posts (fetch wider window so hashtag discovery & active counts are real)
      const { data: posts, error: pErr } = await supabase
        .from("posts")
        .select(
          "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
        )
        .order("created_at", { ascending: false })
        .limit(80);

      if (pErr) throw pErr;
      const rows = ((posts || []) as unknown as PostRow[]).filter(
        (p) => !p.content?.startsWith("[FLICK_ANON|")
      );
      setDiscoverPosts(rows);

      // Count recent posts per author for real discovery ranking
      const postCountMap = new Map<string, number>();
      for (const r of rows) {
        if (r.author?.id) {
          postCountMap.set(r.author.id, (postCountMap.get(r.author.id) || 0) + 1);
        }
      }

      // 2. Real creators + follower counts from user_settings.theme.following
      const [{ data: profiles }, { data: settingsRows }] = await Promise.all([
        supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url, bio")
          .limit(PAGE_SIZE),
        supabase.from("user_settings").select("user_id, theme").limit(500),
      ]);

      const followerMap = new Map<string, number>();
      for (const row of (settingsRows || []) as { user_id: string; theme: unknown }[]) {
        const themeObj = (row.theme as Record<string, unknown>) || {};
        const list = Array.isArray(themeObj.following) ? (themeObj.following as string[]) : [];
        for (const targetId of list) {
          if (targetId && targetId !== row.user_id) {
            followerMap.set(targetId, (followerMap.get(targetId) || 0) + 1);
          }
        }
      }

      const mapped: SuggestedAccount[] = (profiles || [])
        .filter((p) => p.id !== user?.id)
        .map((p) => {
          const postsCount = postCountMap.get(p.id) || 0;
          const followersCount = followerMap.get(p.id) || 0;
          const verified = isUserVerified(p.id);
          let why = "Creator on Flick";
          if (verified) why = "Verified creator";
          else if (postsCount >= 3) why = `Active · ${postsCount} recent flicks`;
          else if (followersCount > 0) why = `${followersCount} ${followersCount === 1 ? "flicker" : "flickers"}`;
          else if (p.bio) why = p.bio.slice(0, 48);
          return {
            ...p,
            followersCount,
            postsCount,
            verified,
            why,
          };
        })
        .sort((a, b) => (b.postsCount || 0) * 2 + (b.followersCount || 0) - ((a.postsCount || 0) * 2 + (a.followersCount || 0)));

      setSuggestedAccounts(mapped);
      try {
        localStorage.setItem(
          "flick:explore_discover_v1",
          JSON.stringify({ posts: rows.slice(0, 40), accounts: mapped.slice(0, 24), savedAt: Date.now() })
        );
      } catch {}
    } catch {
      if (!hasCached) setError("Unable to load explore content. Please check your connection.");
    } finally {
      setLoading(false);
    }
  };

  const loadInstitutionalNews = async () => {
    setNewsLoading(true);
    try {
      const { data: posts } = await supabase
        .from("posts")
        .select(
          "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
        )
        .ilike("content", "[FLICK_NEWS|%")
        .order("created_at", { ascending: false })
        .limit(60);

      setNewsPosts((posts || []) as unknown as PostRow[]);
    } catch {
      /* retain existing list on transient offline */
    } finally {
      setNewsLoading(false);
    }
  };

  useEffect(() => {
    loadDiscover();
    loadInstitutionalNews();
    const onRefresh = () => {
      void loadDiscover();
      void loadInstitutionalNews();
    };
    const unsubLive = SpaceService.subscribeToLiveSessions((sessions) => {
      setLiveNow(sessions.filter((s) => s.status === "live" || s.status === "starting"));
    });
    window.addEventListener("flick:feed-refresh", onRefresh);
    window.addEventListener("flick:auth-ready", onRefresh);
    return () => {
      unsubLive();
      window.removeEventListener("flick:feed-refresh", onRefresh);
      window.removeEventListener("flick:auth-ready", onRefresh);
    };
  }, [session?.access_token, user?.id]);

  useEffect(() => {
    const paramQ = searchParams.get("q");
    if (paramQ !== null && paramQ !== query) {
      setQuery(paramQ);
    }
    const paramTab = searchParams.get("tab");
    if (paramTab === "news") {
      setViewTab("news");
    } else if (paramTab === "fyop") {
      setViewTab("fyop");
    } else if (paramTab === "discover") {
      setViewTab("discover");
    }
    const paramCat = searchParams.get("cat");
    if (paramCat && INSTITUTION_NEWS_CATEGORIES.some((c) => c.id === paramCat)) {
      setNewsCategory(paramCat as InstitutionNewsCategoryId);
    } else if (paramCat === "all") {
      setNewsCategory("all");
    }
  }, [searchParams]);

  // Debounced search (250ms)
  useEffect(() => {
    if (!query.trim()) {
      setPeopleResults([]);
      setPostResults([]);
      return;
    }

    setLoading(true);
    setError(null);
    const t = setTimeout(async () => {
      try {
        const cleanQuery = query.trim().replace(/^[@#]/, "");

        // Save recent search
        setRecentSearches((prev) => {
          const updated = [query.trim(), ...prev.filter((q) => q.toLowerCase() !== query.trim().toLowerCase())].slice(0, 10);
          localStorage.setItem("flick:recent_searches", JSON.stringify(updated));
          return updated;
        });

        // Search profiles
        const { data: profs, error: profErr } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url, bio")
          .or(`handle.ilike.%${cleanQuery}%,display_name.ilike.%${cleanQuery}%`)
          .limit(PAGE_SIZE);

        if (profErr) throw profErr;

        // Search posts
        const { data: pst, error: pstErr } = await supabase
          .from("posts")
          .select(
            "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
          )
          .ilike("content", `%${cleanQuery}%`)
          .order("created_at", { ascending: false })
          .limit(PAGE_SIZE);

        if (pstErr) throw pstErr;

        setPeopleResults((profs || []).map((p) => ({
          ...p,
          why: "Matches your search query",
        })));
        setPostResults((pst || []) as unknown as PostRow[]);
      } catch {
        setError("Error performing search. Tap retry to try again.");
      } finally {
        setLoading(false);
      }
    }, 250);

    return () => clearTimeout(t);
  }, [query, searchRetryKey]);

  // Filter out blocked and muted accounts
  const filteredPeople = useMemo(() => {
    const hidden = new Set([...blockedIds, ...mutedIds]);
    return peopleResults.filter((p) => !hidden.has(p.id));
  }, [peopleResults, blockedIds, mutedIds]);

  const filteredPosts = useMemo(() => {
    const hidden = new Set([...blockedIds, ...mutedIds]);
    return postResults.filter((p) => p.author && !hidden.has(p.author.id));
  }, [postResults, blockedIds, mutedIds]);

  const filteredDiscover = useMemo(() => {
    const hidden = new Set([...blockedIds, ...mutedIds]);
    return discoverPosts.filter((p) => p.author && !hidden.has(p.author.id));
  }, [discoverPosts, blockedIds, mutedIds]);

  const realTrendingTags = useMemo(
    () => extractRealHashtags(filteredDiscover),
    [filteredDiscover]
  );

  const filteredPhotoResults = useMemo(
    () =>
      filteredPosts.filter(
        (p) => Boolean(p.image_url) || (Boolean(p.media_url) && p.media_type !== "video")
      ),
    [filteredPosts]
  );

  const filteredVideoResults = useMemo(
    () => filteredPosts.filter((p) => Boolean(p.media_url) && p.media_type === "video"),
    [filteredPosts]
  );

  const filteredCreators = useMemo(() => {
    const hidden = new Set([...blockedIds, ...mutedIds]);
    let list = suggestedAccounts.filter((acc) => !hidden.has(acc.id));
    if (creatorFilter === "popular") {
      list = [...list].sort((a, b) => (b.followersCount || 0) - (a.followersCount || 0));
    } else if (creatorFilter === "active") {
      list = [...list].sort((a, b) => (b.postsCount || 0) - (a.postsCount || 0));
    } else if (creatorFilter === "verified") {
      list = list.filter((a) => a.verified);
    }
    return list;
  }, [suggestedAccounts, blockedIds, mutedIds, creatorFilter]);

  const parsedInstitutionalNews = useMemo(() => {
    const hidden = new Set([...blockedIds, ...mutedIds]);
    return newsPosts
      .filter((p) => p.author && !hidden.has(p.author.id))
      .map((post) => ({
        post,
        meta: parseInstitutionalNewsPost(post.content),
      }))
      .filter((item): item is { post: PostRow; meta: NonNullable<ReturnType<typeof parseInstitutionalNewsPost>> } =>
        Boolean(item.meta)
      );
  }, [newsPosts, blockedIds, mutedIds]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: parsedInstitutionalNews.length };
    for (const item of parsedInstitutionalNews) {
      counts[item.meta.category] = (counts[item.meta.category] || 0) + 1;
    }
    return counts;
  }, [parsedInstitutionalNews]);

  const filteredInstitutionalNews = useMemo(() => {
    if (newsCategory === "all") return parsedInstitutionalNews;
    return parsedInstitutionalNews.filter((item) => item.meta.category === newsCategory);
  }, [parsedInstitutionalNews, newsCategory]);

  const selectViewTab = (next: ExploreViewTab) => {
    setViewTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    if (next === "discover") nextParams.delete("cat");
    setSearchParams(nextParams, { replace: true });
  };

  const selectNewsCategory = (cat: "all" | InstitutionNewsCategoryId) => {
    setNewsCategory(cat);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", "news");
    if (cat === "all") nextParams.delete("cat");
    else nextParams.set("cat", cat);
    setSearchParams(nextParams, { replace: true });
  };

  const openPublishInstitutionNews = () => {
    window.dispatchEvent(
      new CustomEvent("flick:open-post-modal", { detail: { mode: "institution" } })
    );
  };

  const clearRecentSearches = () => {
    setRecentSearches([]);
    localStorage.removeItem("flick:recent_searches");
    toast.info("Recent searches cleared");
  };

  const handleFollow = async (targetId: string, handle: string) => {
    if (!user) {
      toast.error("Please sign in to follow flickers");
      return;
    }
    const isFollowing = followingIds.includes(targetId);
    if (isFollowing) {
      const next = await unfollowUser(user.id, targetId);
      setFollowingIds(next);
      toast.info(`Unfollowed @${handle}`);
    } else {
      const next = await followUser(user.id, targetId);
      setFollowingIds(next);
      toast.success(`Following @${handle}`);
    }
  };

  const isSearching = query.trim().length > 0;

  return (
    <div className="w-full max-w-6xl mx-auto min-h-screen pb-28 px-4 sm:px-6">
      {/* Sticky Search Header with 250ms debounce */}
      <div className="sticky top-0 z-30 bg-background/90 backdrop-blur-xl pt-3 pb-2 border-b border-border/80">
        <div className="relative flex items-center">
          <Search className="absolute left-4 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people, tags, drops or posts…"
            className="w-full bg-secondary/80 hover:bg-secondary focus:bg-background border border-border focus:border-snap rounded-full pl-11 pr-10 py-2.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-snap transition placeholder:text-muted-foreground"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              className="absolute right-3 p-1 rounded-full text-muted-foreground hover:text-foreground"
              aria-label="Clear search input"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Search Tabs: Top, People, Posts, Photos, Videos, Tags OR Explore View Switcher */}
        {isSearching ? (
          <div className="flex items-center gap-1.5 mt-2.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: "top", label: "Top" },
                { id: "people", label: "People", count: filteredPeople.length },
                { id: "posts", label: "Posts", count: filteredPosts.length },
                { id: "photos", label: "Photos", count: filteredPhotoResults.length },
                { id: "videos", label: "Videos", count: filteredVideoResults.length },
                { id: "tags", label: "Tags" },
              ] as { id: SearchTab; label: string; count?: number }[]
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition flex items-center gap-1.5 ${
                  activeTab === tab.id
                    ? "bg-snap text-snap-foreground shadow-sm"
                    : "bg-secondary/60 hover:bg-secondary text-muted-foreground hover:text-foreground border border-border/60"
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 && (
                  <span className="text-[10px] font-mono opacity-80">{tab.count}</span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 mt-2.5">
            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-secondary/60 border border-border/70">
              <button
                type="button"
                onClick={() => selectViewTab("discover")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  viewTab === "discover"
                    ? "bg-card text-foreground shadow-sm border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-snap" />
                <span>Discover</span>
              </button>
              <button
                type="button"
                onClick={() => selectViewTab("fyop")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  viewTab === "fyop"
                    ? "bg-card text-foreground shadow-sm border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Fingerprint className="w-3.5 h-3.5 text-snap" />
                <span>FYOP</span>
              </button>
              <button
                type="button"
                onClick={() => selectViewTab("news")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition ${
                  viewTab === "news"
                    ? "bg-card text-foreground shadow-sm border border-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-snap" />
                <span>News Wire</span>
                {parsedInstitutionalNews.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-snap">
                    {parsedInstitutionalNews.length}
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={openPublishInstitutionNews}
              className="px-3 py-1.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold flex items-center gap-1.5 hover:opacity-90 transition shrink-0"
            >
              <Megaphone className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Publish News</span>
              <span className="sm:hidden">Post News</span>
            </button>
          </div>
        )}
      </div>

      {/* Error State with Retry */}
      {error && (
        <div className="my-6 p-4 rounded-2xl bg-destructive/15 border border-destructive/30 flex items-center justify-between gap-3 text-xs text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => (isSearching ? setSearchRetryKey((k) => k + 1) : void loadDiscover())}
            className="px-3 py-1 rounded-full bg-destructive text-white font-bold text-[11px] flex items-center gap-1 shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Loading Skeletons */}
      {loading && (
        <div className="py-6 space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="p-4 rounded-3xl bg-secondary/40 border border-border animate-pulse space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-muted/60" />
                <div className="space-y-1.5 flex-1">
                  <div className="h-3 bg-muted/60 rounded w-1/4" />
                  <div className="h-2.5 bg-muted/40 rounded w-1/6" />
                </div>
              </div>
              <div className="h-4 bg-muted/50 rounded w-3/4" />
            </div>
          ))}
        </div>
      )}

      {/* ACTIVE SEARCH RESULTS */}
      {!loading && isSearching && (
        <div className="pt-4 space-y-6">
          {/* People Section */}
          {(activeTab === "top" || activeTab === "people") && filteredPeople.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground">
                People
              </h3>
              <div className="space-y-2">
                {filteredPeople.map((p) => {
                  const isFollowing = followingIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className="p-3.5 rounded-2xl bg-card border border-border/80 flex items-center justify-between gap-3 hover:bg-secondary/40 transition"
                    >
                      <Link to={`/u/${p.handle}`} className="flex items-center gap-3 min-w-0 flex-1">
                        <Avatar url={p.avatar_url} name={p.display_name} size={42} />
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-sm text-foreground truncate flex items-center gap-1.5">
                            <span>{p.display_name}</span>
                            {isUserVerified(p.id) && <FlickVerifiedBadge size={14} />}
                            {p.is_private && <Lock className="w-3.5 h-3.5 text-muted-foreground" />}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                          {p.bio && !p.is_private && (
                            <p className="text-xs text-foreground/80 line-clamp-1 mt-0.5">{p.bio}</p>
                          )}
                        </div>
                      </Link>

                      {user?.id !== p.id && (
                        <button
                          onClick={() => handleFollow(p.id, p.handle)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition shrink-0 ${
                            isFollowing
                              ? "bg-secondary text-muted-foreground hover:bg-secondary/80 border border-border"
                              : "bg-snap text-snap-foreground hover:opacity-90 shadow-sm"
                          }`}
                        >
                          {isFollowing ? "Following" : "+ Follow"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Posts Section */}
          {(activeTab === "top" || activeTab === "posts") && filteredPosts.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground">
                Posts
              </h3>
              <div className="space-y-4">
                {filteredPosts.map((post) => (
                  <PostCard key={post.id} post={post} />
                ))}
              </div>
            </section>
          )}

          {/* Photos Section */}
          {activeTab === "photos" && filteredPhotoResults.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-snap" />
                <span>Photos</span>
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {filteredPhotoResults.map((post) => {
                  const src = post.media_url || post.image_url;
                  if (!src) return null;
                  return (
                    <Link
                      key={post.id}
                      to={`/post/${post.id}`}
                      className="group relative aspect-square rounded-2xl overflow-hidden bg-secondary border border-border"
                    >
                      <img
                        src={src}
                        alt={post.content?.slice(0, 60) || "Photo"}
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                        loading="lazy"
                      />
                      <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 via-black/30 to-transparent">
                        <p className="text-[11px] text-white font-medium truncate">
                          @{post.author?.handle}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Videos Section */}
          {activeTab === "videos" && filteredVideoResults.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Film className="w-4 h-4 text-snap" />
                <span>Videos</span>
              </h3>
              <div className="space-y-4">
                {filteredVideoResults.map((post) => (
                  <PostCard key={post.id} post={post} />
                ))}
              </div>
            </section>
          )}

          {/* Tags Section */}
          {(activeTab === "top" || activeTab === "tags") && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Hash className="w-4 h-4 text-snap" />
                <span>Matching Tags</span>
              </h3>
              {realTrendingTags.filter((t) =>
                t.tag.toLowerCase().includes(query.toLowerCase().replace("#", ""))
              ).length > 0 ? (
                <div className="grid sm:grid-cols-2 gap-2">
                  {realTrendingTags
                    .filter((t) =>
                      t.tag.toLowerCase().includes(query.toLowerCase().replace("#", ""))
                    )
                    .map((t) => (
                      <button
                        key={t.tag}
                        onClick={() => setQuery(t.tag)}
                        className="p-3 rounded-2xl bg-secondary/50 hover:bg-secondary border border-border text-left transition flex items-center justify-between"
                      >
                        <div className="font-bold text-sm text-foreground">{t.tag}</div>
                        <span className="text-[11px] text-snap font-mono font-bold">
                          {t.count} {t.count === 1 ? "post" : "posts"}
                        </span>
                      </button>
                    ))}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const clean = query.trim().replace(/^#/, "");
                    if (clean) setQuery(`#${clean}`);
                  }}
                  className="p-3 rounded-2xl bg-secondary/40 hover:bg-secondary border border-border text-xs text-muted-foreground hover:text-foreground transition inline-flex items-center gap-2"
                >
                  <Hash className="w-3.5 h-3.5 text-snap" />
                  <span>Search hashtag #{query.trim().replace(/^[@#]/, "")}</span>
                </button>
              )}
            </section>
          )}

          {/* Empty State for Search */}
          {((activeTab === "top" && filteredPeople.length === 0 && filteredPosts.length === 0) ||
            (activeTab === "people" && filteredPeople.length === 0) ||
            (activeTab === "posts" && filteredPosts.length === 0) ||
            (activeTab === "photos" && filteredPhotoResults.length === 0) ||
            (activeTab === "videos" && filteredVideoResults.length === 0)) && (
            <div className="text-center py-14 space-y-2 rounded-3xl bg-card/50 border border-border">
              <div className="w-11 h-11 rounded-full bg-secondary grid place-items-center mx-auto text-muted-foreground">
                <Search className="w-5 h-5" />
              </div>
              <h4 className="font-bold text-foreground text-sm">No results for "{query}"</h4>
              <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                Try a different keyword, @handle, or switch search tabs.
              </p>
            </div>
          )}
        </div>
      )}

      {/* FYOP PATTERN & METADATA FINDER */}
      {!loading && !isSearching && viewTab === "fyop" && (
        <FyopPanel posts={discoverPosts} initialQuery={query} />
      )}

      {/* INSTITUTIONAL NEWS CATEGORIES HUB */}
      {!loading && !isSearching && viewTab === "news" && (
        <div className="pt-4 space-y-6">
          {/* Institution Desk Header Card */}
          <div className="p-4 sm:p-5 rounded-2xl bg-card border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-snap" />
                <h2 className="font-display text-lg font-bold text-foreground">
                  Institutional News Wire
                </h2>
              </div>
              <p className="text-xs text-muted-foreground max-w-xl">
                {institutionProfile?.enabled
                  ? `Publishing as ${institutionProfile.institutionName} (${institutionProfile.institutionType}). Select any category below or broadcast a new bulletin.`
                  : "Browse verified bulletins by category, or set up your Institution Desk profile to publish official notices and campus updates."}
              </p>
            </div>
            <button
              type="button"
              onClick={openPublishInstitutionNews}
              className="px-4 py-2.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold flex items-center justify-center gap-2 hover:opacity-90 transition shrink-0"
            >
              <Megaphone className="w-4 h-4" />
              <span>
                {institutionProfile?.enabled ? "Broadcast Bulletin" : "Post as Institution"}
              </span>
            </button>
          </div>

          {/* 8 Category Filter Strip */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => selectNewsCategory("all")}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition shrink-0 flex items-center gap-2 ${
                newsCategory === "all"
                  ? "bg-snap text-snap-foreground border-snap"
                  : "bg-secondary/50 text-foreground/85 border-border hover:bg-secondary"
              }`}
            >
              <span>All Categories</span>
              <span className="font-mono text-[10px] tabular-nums opacity-80">
                {categoryCounts.all || 0}
              </span>
            </button>

            {INSTITUTION_NEWS_CATEGORIES.map((cat) => {
              const active = newsCategory === cat.id;
              const count = categoryCounts[cat.id] || 0;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => selectNewsCategory(cat.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition shrink-0 flex items-center gap-2 ${
                    active
                      ? "bg-card text-foreground border-snap shadow-sm"
                      : "bg-secondary/40 text-muted-foreground border-border/80 hover:text-foreground hover:bg-secondary/70"
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: cat.accentHex }}
                  />
                  <span>{cat.label}</span>
                  {count > 0 && (
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Category Quick Directory (shown when viewing All) */}
          {newsCategory === "all" && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {INSTITUTION_NEWS_CATEGORIES.map((cat) => {
                const followed = isFollowingCategory(cat.id);
                return (
                  <div
                    key={cat.id}
                    className="p-3.5 rounded-2xl bg-card/70 hover:bg-secondary/60 border border-border/80 transition flex flex-col justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => selectNewsCategory(cat.id)}
                      className="text-left space-y-1.5 group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: cat.accentHex }}
                          />
                          <span className="text-xs font-bold text-foreground truncate group-hover:text-snap transition">
                            {cat.label}
                          </span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-muted-foreground group-hover:text-foreground shrink-0" />
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-2 leading-relaxed">
                        {cat.description}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleFollowCategory(cat.id)}
                      className={`w-full py-1.5 px-2.5 rounded-lg text-[11px] font-bold transition flex items-center justify-center gap-1 ${
                        followed
                          ? "bg-secondary text-foreground border border-border"
                          : "bg-snap/15 text-snap border border-snap/30 hover:bg-snap/25"
                      }`}
                    >
                      {followed ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Following Category</span>
                        </>
                      ) : (
                        <span>+ Follow Category</span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Institutional News Feed */}
          {newsLoading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              Loading institutional bulletins...
            </div>
          ) : filteredInstitutionalNews.length === 0 ? (
            <div className="p-8 rounded-2xl bg-card border border-border text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-snap/15 text-snap grid place-items-center mx-auto">
                <Building2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-bold text-sm text-foreground">
                  No bulletins in{" "}
                  {newsCategory === "all"
                    ? "any category"
                    : INSTITUTION_NEWS_CATEGORIES.find((c) => c.id === newsCategory)?.label}{" "}
                  yet
                </h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  Switch your composer to Institution News to publish the first categorized notice, schedule, or breaking alert.
                </p>
              </div>
              <button
                type="button"
                onClick={openPublishInstitutionNews}
                className="px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition"
              >
                <Megaphone className="w-3.5 h-3.5" />
                <span>Publish First Bulletin</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredInstitutionalNews.map(({ post }) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* EMPTY STATE (DEFAULT EXPLORE VIEW) */}
      {!loading && !isSearching && viewTab === "discover" && (
        <div className="pt-4 space-y-8">
          {/* Recent Searches (On-device with Clear) */}
          {recentSearches.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-muted-foreground" />
                  <span>Recent searches</span>
                </h3>
                <button
                  onClick={clearRecentSearches}
                  className="text-xs font-semibold text-snap hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((s) => (
                  <button
                    key={s}
                    onClick={() => setQuery(s)}
                    className="px-3.5 py-1.5 rounded-full bg-secondary/70 hover:bg-secondary text-xs text-foreground/90 font-medium border border-border transition flex items-center gap-1.5"
                  >
                    <span>{s}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Live Now on Flick Space Strip */}
          {liveNow.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Radio className="w-4 h-4 text-rose-500 animate-pulse" />
                  <span>Live now on Space</span>
                </h3>
                <Link
                  to="/space?tab=live"
                  className="text-xs font-semibold text-snap hover:underline flex items-center gap-1"
                >
                  <span>View all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {liveNow.slice(0, 8).map((s) => (
                  <Link
                    key={s.id}
                    to={`/space?tab=live&session=${encodeURIComponent(s.id)}`}
                    className="min-w-[230px] max-w-[260px] shrink-0 p-3.5 rounded-2xl bg-card border border-rose-500/35 hover:border-rose-500 transition space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase text-rose-500">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                        Live · {s.category}
                      </span>
                      <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {s.viewerCount || 1}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-foreground truncate">{s.title}</p>
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar url={s.hostAvatar} name={s.hostName} size={24} />
                      <span className="text-xs text-muted-foreground truncate">
                        {s.hostName}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Trend Activity Dashboard */}
          <TrendDashboard
            compact
            defaultWindow="24h"
            onSelectTag={(tag) => setQuery(tag)}
          />

          {/* Real Hashtags from recent posts */}
          {realTrendingTags.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-snap" />
                <span>Trending hashtags</span>
              </h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {realTrendingTags.map((t) => (
                  <button
                    key={t.tag}
                    onClick={() => setQuery(t.tag)}
                    className="p-3.5 rounded-2xl bg-card hover:bg-secondary/70 border border-border text-left transition flex items-center justify-between group"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-foreground group-hover:text-snap transition truncate">
                        {t.tag}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {t.count} {t.count === 1 ? "recent post" : "recent posts"}
                      </div>
                    </div>
                    <Hash className="w-4 h-4 text-snap/80 shrink-0" />
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Creator Discovery with real filters & stats */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-snap" />
                <span>Discover creators</span>
              </h3>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "popular", label: "Most Followed" },
                    { id: "active", label: "Most Active" },
                    { id: "verified", label: "Verified" },
                  ] as { id: CreatorFilter; label: string }[]
                ).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setCreatorFilter(chip.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 transition border ${
                      creatorFilter === chip.id
                        ? "bg-snap text-snap-foreground border-snap"
                        : "bg-secondary/50 text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredCreators.length === 0 ? (
              <div className="p-6 rounded-2xl bg-card border border-border text-center text-xs text-muted-foreground">
                No creators match this filter yet.
              </div>
            ) : (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  {(showAllCreators ? filteredCreators : filteredCreators.slice(0, 6)).map((acc) => {
                    const isFollowing = followingIds.includes(acc.id);
                    return (
                      <div
                        key={acc.id}
                        className="p-4 rounded-2xl bg-card border border-border flex flex-col justify-between space-y-3 hover:border-snap/40 transition"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <Link to={`/u/${acc.handle}`} className="flex items-center gap-2.5 min-w-0">
                            <Avatar url={acc.avatar_url} name={acc.display_name} size={42} />
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-foreground truncate flex items-center gap-1">
                                <span className="truncate">{acc.display_name}</span>
                                {acc.verified && <FlickVerifiedBadge size={14} />}
                              </div>
                              <div className="text-xs text-muted-foreground truncate">@{acc.handle}</div>
                            </div>
                          </Link>

                          {user?.id !== acc.id && (
                            <button
                              onClick={() => handleFollow(acc.id, acc.handle)}
                              className={`px-3 py-1.5 rounded-full text-xs font-bold transition shrink-0 ${
                                isFollowing
                                  ? "bg-secondary text-muted-foreground hover:bg-secondary/80 border border-border"
                                  : "bg-snap text-snap-foreground hover:opacity-90 shadow-sm"
                              }`}
                            >
                              {isFollowing ? "Following" : "+ Follow"}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground bg-secondary/40 rounded-xl px-2.5 py-1.5 border border-border/50">
                          <span className="flex items-center gap-1.5 truncate">
                            <Info className="w-3 h-3 text-snap shrink-0" />
                            <span className="truncate">{acc.why}</span>
                          </span>
                          <span className="font-mono tabular-nums shrink-0 text-foreground/75">
                            {acc.followersCount || 0} · {acc.postsCount || 0} posts
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {filteredCreators.length > 6 && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAllCreators((s) => !s)}
                      className="px-4 py-2 rounded-full bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold text-foreground transition"
                    >
                      {showAllCreators
                        ? "Show fewer creators"
                        : `See all ${filteredCreators.length} creators`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Discover Posts (Embodying Discover Feed) */}
          <section className="space-y-3 pt-2">
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-snap" />
              <span>Discover flicks</span>
            </h3>
            <div className="space-y-4">
              {filteredDiscover.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
