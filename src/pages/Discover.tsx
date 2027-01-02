import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Bookmark,
  Clapperboard,
  Clock,
  Compass,
  EyeOff,
  Flame,
  Loader2,
  Newspaper,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  ALL_DISCOVER_CATEGORIES,
  type DiscoverCreator,
  type DiscoverVideoItem,
  type ScoredDiscoverVideo,
} from "@/lib/discover/types";
import {
  fetchDiscoverCreators,
  fetchDiscoverTrending,
  fetchPersonalizedDiscoverFeed,
  searchDiscover,
  useDiscoverSignals,
} from "@/lib/discover/discoverClient";
import {
  recordSearchInterest,
  resetDiscoverRecommendations,
  toggleFollowCategory,
  toggleHideCategory,
} from "@/lib/discover/recommendationEngine";
import { DiscoverSearchBar } from "@/components/discover/DiscoverSearchBar";
import { DiscoverCategoryPills } from "@/components/discover/DiscoverCategoryPills";
import { DiscoverHeroFeatured } from "@/components/discover/DiscoverHeroFeatured";
import { DiscoverCreatorBar } from "@/components/discover/DiscoverCreatorBar";
import { DiscoverVideoCard } from "@/components/discover/DiscoverVideoCard";
import { ImmersiveVerticalFeed } from "@/components/discover/ImmersiveVerticalFeed";
import { CreatorDirectoryView } from "@/components/discover/CreatorDirectoryView";
import { DiscoverVideoModal } from "@/components/discover/DiscoverVideoModal";
import { DiscoverShareModal } from "@/components/discover/DiscoverShareModal";
import { DiscoverReportModal } from "@/components/discover/DiscoverReportModal";
import { DiscoverAdminPanel } from "@/components/discover/DiscoverAdminPanel";
import NewsWirePage from "@/pages/NewsWire";

type DiscoverTab = "for-you" | "trending" | "clips" | "creators" | "watchlist" | "news" | "admin";

const TABS: Array<{ id: DiscoverTab; label: string; icon: typeof Sparkles }> = [
  { id: "for-you", label: "For You", icon: Sparkles },
  { id: "trending", label: "Trending", icon: Flame },
  { id: "clips", label: "Clips", icon: Clapperboard },
  { id: "creators", label: "Creators", icon: Users },
  { id: "watchlist", label: "Watchlist", icon: Bookmark },
  { id: "news", label: "News Wire", icon: Newspaper },
  { id: "admin", label: "Manage", icon: ShieldCheck },
];

export default function DiscoverPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const signals = useDiscoverSignals();

  const initialTab = (searchParams.get("tab") as DiscoverTab) || "for-you";
  const [activeTab, setActiveTab] = useState<DiscoverTab>(
    TABS.some((t) => t.id === initialTab) ? initialTab : "for-you",
  );
  const [selectedCategory, setSelectedCategory] = useState<string>(
    searchParams.get("category") || "For You",
  );

  // Feeds
  const [feedItems, setFeedItems] = useState<ScoredDiscoverVideo[]>([]);
  const [feedPage, setFeedPage] = useState(1);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [trendingItems, setTrendingItems] = useState<DiscoverVideoItem[]>([]);
  const [loadingTrending, setLoadingTrending] = useState(false);

  const [creators, setCreators] = useState<DiscoverCreator[]>([]);

  // Search
  const [searchInput, setSearchInput] = useState(searchParams.get("q") || "");
  const [activeSearchQuery, setActiveSearchQuery] = useState(searchParams.get("q") || "");
  const [searchResults, setSearchResults] = useState<DiscoverVideoItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchOrder, setSearchOrder] = useState<"relevance" | "date" | "viewCount">("relevance");
  const [searchDuration, setSearchDuration] = useState<"any" | "short" | "medium" | "long">("any");
  const [searchCategory, setSearchCategory] = useState<string>("All");

  // Modals
  const [playingItem, setPlayingItem] = useState<DiscoverVideoItem | null>(null);
  const [sharingItem, setSharingItem] = useState<DiscoverVideoItem | null>(null);
  const [reportingItem, setReportingItem] = useState<DiscoverVideoItem | null>(null);

  // Switch tabs and sync URL softly
  const handleSelectTab = (tab: DiscoverTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    if (tab === "for-you") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  // Load main feed
  const loadFeed = useCallback(
    async (category: string, page = 1, forceRefresh = false, append = false) => {
      if (append) setLoadingMore(true);
      else setLoadingFeed(true);
      try {
        const res = await fetchPersonalizedDiscoverFeed(category, page, forceRefresh);
        setFeedPage(page);
        setHasMore(res.ranked.length >= 6);
        if (append) {
          setFeedItems((prev) => {
            const seen = new Set(prev.map((x) => x.item.videoId));
            const additions = res.ranked.filter((x) => !seen.has(x.item.videoId));
            if (additions.length === 0) setHasMore(false);
            return [...prev, ...additions];
          });
        } else {
          setFeedItems(res.ranked);
        }
      } finally {
        setLoadingFeed(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    },
    [],
  );

  // Load trending
  const loadTrending = useCallback(async () => {
    setLoadingTrending(true);
    try {
      const items = await fetchDiscoverTrending();
      setTrendingItems(items);
    } finally {
      setLoadingTrending(false);
    }
  }, []);

  // Load creators once
  useEffect(() => {
    void fetchDiscoverCreators().then(setCreators);
    void loadTrending();
  }, [loadTrending]);

  // Reload feed when selectedCategory changes
  useEffect(() => {
    void loadFeed(selectedCategory, 1, false, false);
  }, [selectedCategory, loadFeed]);

  // Run search
  const executeSearch = useCallback(
    async (
      query: string,
      order: "relevance" | "date" | "viewCount" = searchOrder,
      duration: "any" | "short" | "medium" | "long" = searchDuration,
      cat: string = searchCategory,
    ) => {
      const trimmed = query.trim();
      setActiveSearchQuery(trimmed);
      if (!trimmed) {
        setSearchResults([]);
        return;
      }
      recordSearchInterest(trimmed);
      setSearching(true);
      try {
        const items = await searchDiscover(trimmed, cat, { order, duration });
        setSearchResults(items);
      } finally {
        setSearching(false);
      }
    },
    [searchOrder, searchDuration, searchCategory],
  );

  // Handle deep-linked ?watch=<videoId> once feed/trending loads
  useEffect(() => {
    const watchId = searchParams.get("watch");
    if (!watchId || playingItem) return;
    const found =
      feedItems.find((x) => x.item.videoId === watchId)?.item ||
      trendingItems.find((x) => x.videoId === watchId) ||
      signals.savedItems[watchId] ||
      signals.recentItems.find((x) => x.videoId === watchId);
    if (found) setPlayingItem(found);
  }, [searchParams, feedItems, trendingItems, signals.savedItems, signals.recentItems, playingItem]);

  const handleRefreshAll = () => {
    setRefreshing(true);
    if (activeTab === "trending") {
      void loadTrending().finally(() => setRefreshing(false));
    } else if (activeSearchQuery) {
      void executeSearch(activeSearchQuery).finally(() => setRefreshing(false));
    } else {
      void loadFeed(selectedCategory, 1, true, false);
      void loadTrending();
    }
    toast.success("Refreshing Discover feed…");
  };

  const handleRemoveFromFeed = (id: string) => {
    setFeedItems((prev) => prev.filter((x) => x.item.id !== id));
    setTrendingItems((prev) => prev.filter((x) => x.id !== id));
    setSearchResults((prev) => prev.filter((x) => x.id !== id));
  };

  const handleSelectCreator = (creator: DiscoverCreator) => {
    setSearchInput(creator.name);
    void executeSearch(creator.name);
  };

  const savedVideos = useMemo(
    () => Object.values(signals.savedItems || {}),
    [signals.savedItems],
  );

  const heroItem = useMemo(() => {
    if (activeSearchQuery || selectedCategory !== "For You") return null;
    return feedItems[0]?.item || trendingItems[0] || null;
  }, [activeSearchQuery, selectedCategory, feedItems, trendingItems]);

  const gridItems = useMemo(() => {
    if (heroItem) return feedItems.filter((x) => x.item.videoId !== heroItem.videoId);
    return feedItems;
  }, [feedItems, heroItem]);

  const clipsPool = useMemo(() => {
    const map = new Map<string, DiscoverVideoItem>();
    for (const x of feedItems) map.set(x.item.videoId, x.item);
    for (const x of trendingItems) map.set(x.videoId, x);
    return Array.from(map.values());
  }, [feedItems, trendingItems]);

  const relatedPool = useMemo(() => {
    const map = new Map<string, DiscoverVideoItem>();
    for (const x of searchResults) map.set(x.videoId, x);
    for (const x of feedItems) map.set(x.item.videoId, x.item);
    for (const x of trendingItems) map.set(x.videoId, x);
    return Array.from(map.values());
  }, [searchResults, feedItems, trendingItems]);

  return (
    <div className="w-full min-h-screen px-3 sm:px-5 lg:px-6 pt-4 pb-10 space-y-5">
      {/* Top Discover Header */}
      <header className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-snap text-snap-foreground grid place-items-center shadow-sm shrink-0">
              <Compass className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground leading-none">
                Discover
              </h1>
              <p className="text-xs text-muted-foreground mt-1 truncate">
                Trending entertainment, creators, music, football &amp; stories — powered by YouTube &amp; Flick.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="flex-1 md:w-80 lg:w-96">
              <DiscoverSearchBar
                value={searchInput}
                onChange={setSearchInput}
                onSubmit={(q) => void executeSearch(q)}
              />
            </div>

            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshing}
              title="Refresh Discover"
              aria-label="Refresh Discover"
              className="w-11 h-11 rounded-2xl bg-secondary border border-border/80 hover:bg-secondary/80 text-foreground grid place-items-center shrink-0 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin text-snap" : ""}`} />
            </button>
          </div>
        </div>

        {/* Mode Navigation Tabs */}
        <nav
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          aria-label="Discover sections"
        >
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id && !activeSearchQuery;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  if (activeSearchQuery) {
                    setActiveSearchQuery("");
                    setSearchInput("");
                    setSearchResults([]);
                  }
                  handleSelectTab(id);
                }}
                className={`shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-bold transition cursor-pointer ${
                  active
                    ? "bg-snap text-snap-foreground shadow-sm"
                    : "bg-secondary/70 hover:bg-secondary text-muted-foreground hover:text-foreground border border-border/40"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                {id === "watchlist" && savedVideos.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums opacity-80">
                    ({savedVideos.length})
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* ACTIVE SEARCH RESULTS VIEW */}
      {activeSearchQuery ? (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-3xl bg-card border border-border">
            <div className="space-y-0.5">
              <h2 className="text-base font-display font-bold text-foreground">
                Results for &ldquo;{activeSearchQuery}&rdquo;
              </h2>
              <p className="text-xs text-muted-foreground">
                {searching ? "Searching YouTube & Flick…" : `${searchResults.length} videos found`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={searchCategory}
                onChange={(e) => {
                  setSearchCategory(e.target.value);
                  void executeSearch(activeSearchQuery, searchOrder, searchDuration, e.target.value);
                }}
                aria-label="Filter by category"
                className="h-8 px-2.5 rounded-xl bg-secondary border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
              >
                <option value="All">All categories</option>
                {ALL_DISCOVER_CATEGORIES.filter((c) => c !== "For You" && c !== "Trending").map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={searchOrder}
                onChange={(e) => {
                  const val = e.target.value as "relevance" | "date" | "viewCount";
                  setSearchOrder(val);
                  void executeSearch(activeSearchQuery, val, searchDuration, searchCategory);
                }}
                aria-label="Sort results"
                className="h-8 px-2.5 rounded-xl bg-secondary border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
              >
                <option value="relevance">Relevance</option>
                <option value="date">Newest</option>
                <option value="viewCount">Most viewed</option>
              </select>

              <select
                value={searchDuration}
                onChange={(e) => {
                  const val = e.target.value as "any" | "short" | "medium" | "long";
                  setSearchDuration(val);
                  void executeSearch(activeSearchQuery, searchOrder, val, searchCategory);
                }}
                aria-label="Filter duration"
                className="h-8 px-2.5 rounded-xl bg-secondary border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
              >
                <option value="any">Any length</option>
                <option value="short">Short (&lt;4m)</option>
                <option value="medium">Medium (4–20m)</option>
                <option value="long">Long (&gt;20m)</option>
              </select>

              <button
                type="button"
                onClick={() => {
                  setActiveSearchQuery("");
                  setSearchInput("");
                  setSearchResults([]);
                }}
                className="h-8 px-3 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {searching ? (
            <div className="py-16 flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin text-snap" />
              <span className="text-sm font-medium">Searching Discover…</span>
            </div>
          ) : searchResults.length === 0 ? (
            <div className="py-16 text-center space-y-2 rounded-3xl bg-card border border-border">
              <p className="text-sm font-bold text-foreground">No matching videos found</p>
              <p className="text-xs text-muted-foreground">
                Try another keyword, creator name, or clear your search filters.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {searchResults.map((item) => (
                <DiscoverVideoCard
                  key={item.id}
                  item={item}
                  isLiked={signals.likedIds.includes(item.videoId)}
                  isSaved={signals.savedIds.includes(item.videoId)}
                  onOpenPlayer={setPlayingItem}
                  onShare={setSharingItem}
                  onReport={setReportingItem}
                  onRemoveItem={handleRemoveFromFeed}
                />
              ))}
            </div>
          )}
        </section>
      ) : activeTab === "for-you" ? (
        /* HOME / FOR YOU FEED */
        <div className="space-y-6">
          <DiscoverCategoryPills
            selectedCategory={selectedCategory}
            onSelectCategory={(cat) => {
              setSelectedCategory(cat);
              const next = new URLSearchParams(searchParams);
              if (cat === "For You") next.delete("category");
              else next.set("category", cat);
              setSearchParams(next, { replace: true });
            }}
          />

          {loadingFeed ? (
            <div className="py-20 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-snap" />
              <span className="text-sm font-semibold">Loading {selectedCategory}…</span>
            </div>
          ) : (
            <>
              {heroItem && (
                <DiscoverHeroFeatured
                  item={heroItem}
                  onOpenPlayer={setPlayingItem}
                  onShare={setSharingItem}
                />
              )}

              {selectedCategory === "For You" && creators.length > 0 && (
                <DiscoverCreatorBar
                  creators={creators.slice(0, 12)}
                  followedIds={signals.followedCreatorIds}
                  onSelectCreator={handleSelectCreator}
                />
              )}

              {/* Horizontal Trending Strip on For You */}
              {selectedCategory === "For You" && trendingItems.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <Flame className="w-4 h-4 text-amber-500 fill-amber-500" />
                      <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
                        Trending Right Now
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("trending")}
                      className="text-xs font-bold text-snap hover:underline cursor-pointer"
                    >
                      See all
                    </button>
                  </div>
                  <div className="flex gap-4 overflow-x-auto no-scrollbar pb-2">
                    {trendingItems.slice(0, 8).map((item) => (
                      <div key={item.id} className="shrink-0 w-[290px] sm:w-[320px]">
                        <DiscoverVideoCard
                          item={item}
                          isLiked={signals.likedIds.includes(item.videoId)}
                          isSaved={signals.savedIds.includes(item.videoId)}
                          onOpenPlayer={setPlayingItem}
                          onShare={setSharingItem}
                          onReport={setReportingItem}
                          onRemoveItem={handleRemoveFromFeed}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Main Personalized Grid */}
              <section className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
                    {selectedCategory === "For You" ? "Picked For You" : selectedCategory}
                  </h2>
                  <span className="text-[11px] text-muted-foreground tabular-nums">
                    {gridItems.length} videos
                  </span>
                </div>

                {gridItems.length === 0 ? (
                  <div className="py-16 text-center rounded-3xl bg-card border border-border space-y-2">
                    <p className="text-sm font-bold text-foreground">
                      No videos ready for {selectedCategory} right now
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Try refreshing or switching to another topic.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {gridItems.map(({ item, explanation }) => (
                      <DiscoverVideoCard
                        key={item.id}
                        item={item}
                        recommendationReason={selectedCategory === "For You" ? explanation : undefined}
                        isLiked={signals.likedIds.includes(item.videoId)}
                        isSaved={signals.savedIds.includes(item.videoId)}
                        onOpenPlayer={setPlayingItem}
                        onShare={setSharingItem}
                        onReport={setReportingItem}
                        onRemoveItem={handleRemoveFromFeed}
                      />
                    ))}
                  </div>
                )}

                {hasMore && gridItems.length > 0 && (
                  <div className="pt-4 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void loadFeed(selectedCategory, feedPage + 1, false, true)}
                      className="px-6 py-2.5 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-sm font-bold text-foreground flex items-center gap-2 transition cursor-pointer disabled:opacity-50"
                    >
                      {loadingMore && <Loader2 className="w-4 h-4 animate-spin text-snap" />}
                      <span>{loadingMore ? "Loading more…" : "Load more discoveries"}</span>
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      ) : activeTab === "trending" ? (
        /* TRENDING VIEW */
        <section className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <div>
              <h2 className="text-xl font-display font-extrabold text-foreground flex items-center gap-2">
                <Flame className="w-5 h-5 text-amber-500 fill-amber-500" />
                <span>Trending Now</span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Live popular videos sourced from YouTube right now.
              </p>
            </div>
          </div>

          {loadingTrending ? (
            <div className="py-16 flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin text-snap" />
              <span className="text-sm font-medium">Loading trending videos…</span>
            </div>
          ) : trendingItems.length === 0 ? (
            <div className="py-16 text-center rounded-3xl bg-card border border-border space-y-2">
              <p className="text-sm font-bold text-foreground">Trending feed unavailable</p>
              <p className="text-xs text-muted-foreground">
                Click refresh to retry fetching the latest popular videos.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {trendingItems.map((item) => (
                <DiscoverVideoCard
                  key={item.id}
                  item={item}
                  isLiked={signals.likedIds.includes(item.videoId)}
                  isSaved={signals.savedIds.includes(item.videoId)}
                  onOpenPlayer={setPlayingItem}
                  onShare={setSharingItem}
                  onReport={setReportingItem}
                  onRemoveItem={handleRemoveFromFeed}
                />
              ))}
            </div>
          )}
        </section>
      ) : activeTab === "clips" ? (
        /* IMMERSIVE VERTICAL FEED */
        <section className="space-y-3">
          {clipsPool.length === 0 ? (
            <div className="py-16 text-center rounded-3xl bg-card border border-border">
              <p className="text-sm font-bold text-foreground">No clips loaded yet</p>
            </div>
          ) : (
            <ImmersiveVerticalFeed
              items={clipsPool}
              onShare={setSharingItem}
              onOpenComments={setPlayingItem}
            />
          )}
        </section>
      ) : activeTab === "creators" ? (
        /* CREATORS DIRECTORY */
        <CreatorDirectoryView
          creators={creators}
          followedIds={signals.followedCreatorIds}
          onSelectCreatorCategory={(cat) => {
            setSelectedCategory(cat);
            handleSelectTab("for-you");
          }}
        />
      ) : activeTab === "watchlist" ? (
        /* WATCHLIST, HISTORY & INTERESTS */
        <div className="space-y-8">
          {/* Saved Watchlist */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 px-1">
              <Bookmark className="w-4 h-4 text-snap" />
              <h2 className="text-lg font-display font-bold text-foreground">
                Saved Watchlist ({savedVideos.length})
              </h2>
            </div>
            {savedVideos.length === 0 ? (
              <div className="p-8 text-center rounded-3xl bg-card border border-border text-xs text-muted-foreground">
                Tap the bookmark icon on any video to save it here for later.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {savedVideos.map((item) => (
                  <DiscoverVideoCard
                    key={item.id}
                    item={item}
                    isLiked={signals.likedIds.includes(item.videoId)}
                    isSaved
                    onOpenPlayer={setPlayingItem}
                    onShare={setSharingItem}
                    onReport={setReportingItem}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Recently Watched */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 px-1">
              <Clock className="w-4 h-4 text-snap" />
              <h2 className="text-lg font-display font-bold text-foreground">
                Recently Watched ({signals.recentItems.length})
              </h2>
            </div>
            {signals.recentItems.length === 0 ? (
              <div className="p-8 text-center rounded-3xl bg-card border border-border text-xs text-muted-foreground">
                Videos you watch in Discover will show up here.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {signals.recentItems.slice(0, 12).map((item) => (
                  <DiscoverVideoCard
                    key={`recent-${item.videoId}`}
                    item={item}
                    isLiked={signals.likedIds.includes(item.videoId)}
                    isSaved={signals.savedIds.includes(item.videoId)}
                    onOpenPlayer={setPlayingItem}
                    onShare={setSharingItem}
                    onReport={setReportingItem}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Manage Interests & Hidden Topics */}
          <section className="p-5 rounded-3xl bg-card border border-border space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-bold text-foreground flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-snap" />
                  <span>Manage Your Interests</span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Follow topics you love or hide categories you don&rsquo;t want in your For You feed.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  resetDiscoverRecommendations();
                  toast.success("Recommendations reset (your Watchlist is safe)");
                  void loadFeed(selectedCategory, 1, false, false);
                }}
                className="px-3.5 py-2 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-semibold text-foreground flex items-center gap-1.5 transition cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Recommendations</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {ALL_DISCOVER_CATEGORIES.filter((c) => c !== "For You" && c !== "Trending").map(
                (cat) => {
                  const isFollowed = signals.followedCategories.includes(cat);
                  const isHidden = signals.hiddenCategories.includes(cat);
                  return (
                    <div
                      key={cat}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-secondary/40 border border-border/50 text-xs"
                    >
                      <span
                        className={`font-semibold truncate ${
                          isHidden ? "line-through text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {cat}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const now = toggleFollowCategory(cat);
                            toast.success(now ? `Following ${cat}` : `Unfollowed ${cat}`);
                          }}
                          className={`px-2 py-1 rounded-lg font-semibold transition cursor-pointer ${
                            isFollowed
                              ? "bg-snap text-snap-foreground"
                              : "bg-secondary text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {isFollowed ? "Following" : "Follow"}
                        </button>
                        <button
                          type="button"
                          title={isHidden ? `Unhide ${cat}` : `Hide ${cat}`}
                          onClick={() => {
                            const now = toggleHideCategory(cat);
                            toast(now ? `Hidden ${cat} from For You` : `Unhidden ${cat}`);
                          }}
                          className={`w-7 h-7 rounded-lg grid place-items-center transition cursor-pointer ${
                            isHidden
                              ? "bg-rose-500/20 text-rose-500"
                              : "bg-secondary text-muted-foreground hover:text-rose-500"
                          }`}
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                },
              )}
            </div>
          </section>
        </div>
      ) : activeTab === "news" ? (
        /* PRESERVED NEWS WIRE ARTICLES & INSTITUTIONAL BULLETINS */
        <div className="-mx-3 sm:-mx-5 lg:-mx-6">
          <NewsWirePage />
        </div>
      ) : (
        /* ADMIN / SOURCE MANAGEMENT */
        <DiscoverAdminPanel />
      )}

      {/* Modals */}
      <DiscoverVideoModal
        item={playingItem}
        relatedItems={relatedPool}
        onClose={() => setPlayingItem(null)}
        onSelectRelated={setPlayingItem}
        onShare={setSharingItem}
        onReport={setReportingItem}
      />
      <DiscoverShareModal item={sharingItem} onClose={() => setSharingItem(null)} />
      <DiscoverReportModal item={reportingItem} onClose={() => setReportingItem(null)} />
    </div>
  );
}
