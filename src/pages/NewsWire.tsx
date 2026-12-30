import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  BellRing,
  Building2,
  ChevronLeft,
  ChevronRight,
  Film,
  Newspaper,
  RefreshCw,
  Users,
} from "lucide-react";
import { NewsWireVideoFeed } from "@/components/news/NewsWireVideoFeed";
import { format, formatDistanceToNowStrict } from "date-fns";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import {
  dispatchNewsWireAlert,
  fetchNews,
  readerPath,
  type NewsItem,
  type NewsTab,
} from "@/lib/news";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";

type WireCategory = "for_you" | "sports" | "nigeria" | "tech" | "world" | "institutional";

const WIRE_TABS: { id: WireCategory; label: string; feedTab?: NewsTab }[] = [
  { id: "for_you", label: "For You", feedTab: "For You" },
  { id: "sports", label: "Sports", feedTab: "🏆 Sports" },
  { id: "nigeria", label: "Nigeria", feedTab: "🇳🇬 Nigeria Local" },
  { id: "tech", label: "Technology", feedTab: "💻 Technology" },
  { id: "world", label: "World", feedTab: "🌍 World & Culture" },
  { id: "institutional", label: "Institutional" },
];

type WirePresenceReader = {
  userId: string;
  name: string;
  avatarUrl: string | null;
};

type InstitutionalWireItem = {
  id: string;
  title: string;
  summary: string;
  source: string;
  categoryLabel: string;
  urgency: "standard" | "breaking";
  ts: number;
  url: string;
  image: string | null;
};

function categoryLabel(cat: NewsItem["category"]): string {
  switch (cat) {
    case "sports":
      return "Sports";
    case "nigeria":
      return "Nigeria";
    case "tech":
      return "Technology";
    default:
      return "World";
  }
}

function WireImage({
  src,
  alt,
  source,
  className = "",
}: {
  src: string | null;
  alt: string;
  source: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-secondary via-card to-muted text-muted-foreground p-4 select-none ${className}`}
      >
        <Newspaper className="w-7 h-7 opacity-40 mb-2" />
        <span className="text-[11px] font-semibold tracking-wider uppercase opacity-70 text-center line-clamp-1">
          {source}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

export default function NewsWirePage() {
  const { user, profile } = useAuth();
  const { parseNewsPost } = useInstitutionalNews();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode = searchParams.get("tab") === "headlines" ? "headlines" : "videos";
  const [wireMode, setWireMode] = useState<"videos" | "headlines">(initialMode);

  const [activeTab, setActiveTab] = useState<WireCategory>("for_you");
  const [stories, setStories] = useState<NewsItem[]>([]);
  const [bulletins, setBulletins] = useState<InstitutionalWireItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [alertSendingId, setAlertSendingId] = useState<string | null>(null);
  const [activeReaders, setActiveReaders] = useState<WirePresenceReader[]>([]);

  const loadWire = useCallback(
    async (tab: WireCategory, isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const selected = WIRE_TABS.find((t) => t.id === tab);
        const feedPromise =
          tab === "institutional"
            ? fetchNews("For You")
            : fetchNews(selected?.feedTab ?? "For You");

        const bulletinPromise = supabase
          .from("posts")
          .select(
            "id, content, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)",
          )
          .ilike("content", "[FLICK_NEWS|%")
          .order("created_at", { ascending: false })
          .limit(12);

        const [feedItems, bulletinRes] = await Promise.all([
          feedPromise.catch(() => [] as NewsItem[]),
          bulletinPromise,
        ]);

        setStories(feedItems);
        setHeroIndex(0);

        if (!bulletinRes.error && bulletinRes.data) {
          const parsedList: InstitutionalWireItem[] = [];
          for (const row of bulletinRes.data as unknown as Array<{
            id: string;
            content: string;
            created_at: string;
            author: {
              id: string;
              handle: string;
              display_name: string;
              avatar_url: string | null;
            } | null;
          }>) {
            const parsed = parseNewsPost(row.content);
            if (!parsed) continue;
            parsedList.push({
              id: row.id,
              title: parsed.headline,
              summary: parsed.body,
              source: parsed.institutionName,
              categoryLabel: parsed.categoryLabel,
              urgency: parsed.urgency,
              ts: new Date(row.created_at).getTime(),
              url: `/?post=${row.id}`,
              image: row.author?.avatar_url ?? null,
            });
          }
          setBulletins(parsedList);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [parseNewsPost],
  );

  useEffect(() => {
    void loadWire(activeTab);
  }, [activeTab, loadWire]);

  // Real-time News Wire reader presence (Supabase Realtime Presence)
  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase.channel("news-wire-presence", {
      config: { presence: { key: user.id } },
    });

    const syncReaders = () => {
      const state = channel.presenceState<{
        userId: string;
        name: string;
        avatarUrl: string | null;
      }>();
      const map = new Map<string, WirePresenceReader>();
      for (const entries of Object.values(state)) {
        for (const entry of entries) {
          if (entry?.userId && !map.has(entry.userId)) {
            map.set(entry.userId, {
              userId: entry.userId,
              name: entry.name || "Reader",
              avatarUrl: entry.avatarUrl ?? null,
            });
          }
        }
      }
      setActiveReaders(Array.from(map.values()));
    };

    channel
      .on("presence", { event: "sync" }, syncReaders)
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({
            userId: user.id,
            name: profile?.display_name || profile?.handle || "Flick Reader",
            avatarUrl: profile?.avatar_url ?? null,
          });
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, profile?.display_name, profile?.handle, profile?.avatar_url]);

  const handleTriggerAlert = useCallback(
    async (
      item: {
        id: string;
        title: string;
        url: string;
        source: string;
        category?: NewsItem["category"];
        image?: string | null;
        summary?: string;
        targetPath?: string;
      },
    ) => {
      setAlertSendingId(item.id);
      try {
        const res = await dispatchNewsWireAlert(item, { force: true });
        if (res.deliveredNative) {
          toast.success(`News Wire alert sent (${res.channel})`);
        } else {
          toast.info("In-app Wire alert shown — allow notifications for OS push");
        }
      } catch {
        toast.error("Could not send News Wire alert");
      } finally {
        setAlertSendingId(null);
      }
    },
    [],
  );

  // Deduplicate stories by normalized title
  const uniqueStories = useMemo(() => {
    const seen = new Set<string>();
    const list: NewsItem[] = [];
    for (const s of stories) {
      const k = s.title.trim().toLowerCase().slice(0, 72);
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(s);
    }
    return list;
  }, [stories]);

  const heroPool = useMemo(() => uniqueStories.slice(0, 4), [uniqueStories]);
  const leadStory = heroPool[heroIndex % Math.max(1, heroPool.length)] ?? null;
  const quickStrip = useMemo(() => uniqueStories.slice(0, 4), [uniqueStories]);
  const dontMiss = useMemo(() => uniqueStories.slice(4, 10), [uniqueStories]);
  const topStories = useMemo(() => uniqueStories.slice(10, 15), [uniqueStories]);
  const sportsEdition = useMemo(
    () => uniqueStories.filter((s) => s.category === "sports" || s.category === "nigeria").slice(0, 4),
    [uniqueStories],
  );
  const techWorldEdition = useMemo(
    () => uniqueStories.filter((s) => s.category === "tech" || s.category === "world").slice(0, 4),
    [uniqueStories],
  );

  const cycleHero = (delta: number) => {
    if (heroPool.length <= 1) return;
    setHeroIndex((prev) => (prev + delta + heroPool.length) % heroPool.length);
  };

  const todayLabel = format(new Date(), "EEEE, MMMM d, yyyy");

  return (
    <div className="w-full max-w-[1280px] mx-auto px-4 md:px-6 py-5 space-y-6">
      {/* Masthead + Live Presence Utility Bar (USA Today clarity × Fox editorial rules) */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border text-xs text-muted-foreground">
          <div className="flex items-center gap-3 min-w-0">
            <span className="tabular-nums whitespace-nowrap">{todayLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium whitespace-nowrap">
              <Users className="w-3.5 h-3.5 text-snap shrink-0" />
              <span className="tabular-nums">
                {Math.max(1, activeReaders.length)}{" "}
                {Math.max(1, activeReaders.length) === 1 ? "reader" : "readers"} live
              </span>
            </span>
            {activeReaders.length > 0 && (
              <div className="hidden sm:flex items-center -space-x-2 pl-1">
                {activeReaders.slice(0, 4).map((r) => (
                  <span
                    key={r.userId}
                    title={r.name}
                    className="rounded-full ring-2 ring-background overflow-hidden shrink-0"
                  >
                    <Avatar url={r.avatarUrl} name={r.name} size={22} />
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadWire(activeTab, true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/80 text-foreground font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("flick:open-news-drawer"))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary hover:bg-secondary/80 text-foreground font-semibold transition cursor-pointer whitespace-nowrap"
            >
              <Building2 className="w-3.5 h-3.5 text-snap" />
              <span>Bulletins{bulletins.length > 0 ? ` (${bulletins.length})` : ""}</span>
            </button>
            {leadStory && (
              <button
                type="button"
                onClick={() => void handleTriggerAlert(leadStory)}
                disabled={alertSendingId === leadStory.id}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-snap text-snap-foreground font-bold hover:opacity-90 transition cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>Push Alert</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
              {wireMode === "videos" ? <Film className="w-5 h-5" /> : <Newspaper className="w-5 h-5" />}
            </span>
            <div>
              <h1 className="font-display text-3xl sm:text-4xl leading-none tracking-tight text-foreground">
                Flick News Wire
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                {wireMode === "videos"
                  ? "Vertical video discovery, live creators, news, sports, and culture."
                  : "Live sports, local dispatches, technology, world news, and official bulletins."}
              </p>
            </div>
          </div>

          <div className="inline-flex items-center rounded-xl bg-secondary p-1 border border-border self-start sm:self-auto">
            <button
              type="button"
              onClick={() => {
                setWireMode("videos");
                const next = new URLSearchParams(searchParams);
                next.set("tab", "videos");
                setSearchParams(next, { replace: true });
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                wireMode === "videos"
                  ? "bg-snap text-snap-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Videos</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setWireMode("headlines");
                const next = new URLSearchParams(searchParams);
                next.set("tab", "headlines");
                setSearchParams(next, { replace: true });
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                wireMode === "headlines"
                  ? "bg-snap text-snap-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Newspaper className="w-3.5 h-3.5" />
              <span>Headlines</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs (Headlines mode only) */}
        {wireMode === "headlines" && (
          <nav
            aria-label="News Wire sections"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 border-b border-border"
          >
            {WIRE_TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 transition cursor-pointer ${
                    active
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {wireMode === "videos" ? (
        <NewsWireVideoFeed />
      ) : loading && uniqueStories.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 animate-pulse">
          <div className="lg:col-span-8 h-[380px] rounded-2xl bg-card border border-border" />
          <div className="lg:col-span-4 h-[380px] rounded-2xl bg-card border border-border" />
        </div>
      ) : activeTab === "institutional" ? (
        /* Dedicated Institutional Broadsheet View */
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-xl text-foreground">Official Bulletins</h2>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("flick:open-post-modal", { detail: { mode: "institution" } }),
                )
              }
              className="px-3.5 py-2 rounded-lg bg-snap text-snap-foreground text-xs font-bold hover:opacity-90 transition cursor-pointer"
            >
              Publish Bulletin
            </button>
          </div>
          {bulletins.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-10 text-center space-y-2">
              <Building2 className="w-7 h-7 mx-auto text-muted-foreground" />
              <p className="font-semibold text-foreground">No official bulletins yet</p>
              <p className="text-sm text-muted-foreground">
                Verified organizations and campus desks publish dispatches here with live push alerts.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {bulletins.map((b) => (
                <article
                  key={b.id}
                  className="rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-3 hover:border-foreground/25 transition"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground truncate">{b.source}</span>
                      <span className="whitespace-nowrap tabular-nums">
                        {formatDistanceToNowStrict(new Date(b.ts))} ago
                      </span>
                    </div>
                    <Link to={b.url} className="block group">
                      <h3 className="font-display text-lg leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                        {b.title}
                      </h3>
                      {b.summary && (
                        <p className="text-xs text-muted-foreground mt-1.5 line-clamp-3 leading-relaxed">
                          {b.summary}
                        </p>
                      )}
                    </Link>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-border/70 text-xs">
                    <span className="text-muted-foreground">
                      {b.categoryLabel}
                      {b.urgency === "breaking" ? " · Breaking" : ""}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleTriggerAlert({
                          id: b.id,
                          title: b.title,
                          url: b.url,
                          source: b.source,
                          targetPath: b.url,
                          image: b.image,
                          summary: b.summary,
                        })
                      }
                      className="inline-flex items-center gap-1 text-snap font-semibold hover:underline cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>Alert</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Row 1: USA Today-style 4-Up Quick-Hit Strip */}
          {quickStrip.length > 0 && (
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {quickStrip.map((item) => (
                <Link
                  key={item.id}
                  to={readerPath(item)}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-card border border-border hover:border-foreground/25 transition min-w-0 group"
                >
                  <WireImage
                    src={item.image}
                    alt={item.title}
                    source={item.source}
                    className="w-16 h-16 rounded-lg shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <h2 className="text-[13px] font-semibold leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                      {item.title}
                    </h2>
                    <div className="text-[11px] text-muted-foreground truncate tabular-nums">
                      {categoryLabel(item.category)} · {formatDistanceToNowStrict(new Date(item.ts))} ago
                    </div>
                  </div>
                </Link>
              ))}
            </section>
          )}

          {/* Row 2: Dominant Hero Lead Story + Live Wire Sidebar */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Lead Story (8 cols) */}
            {leadStory && (
              <div className="lg:col-span-8 relative rounded-2xl overflow-hidden border border-border bg-card min-h-[340px] lg:min-h-[430px] flex flex-col justify-end group">
                <WireImage
                  src={leadStory.image}
                  alt={leadStory.title}
                  source={leadStory.source}
                  className="absolute inset-0 w-full h-full"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/10 pointer-events-none" />

                <div className="relative z-10 p-5 sm:p-7 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-white/80 font-medium">
                    <span className="font-bold text-snap uppercase tracking-wider">
                      {categoryLabel(leadStory.category)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{leadStory.source}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatDistanceToNowStrict(new Date(leadStory.ts))} ago
                    </span>
                  </div>

                  <Link to={readerPath(leadStory)} className="block max-w-2xl">
                    <h2
                      className="font-display text-2xl sm:text-4xl font-bold leading-tight text-white group-hover:text-snap transition"
                      style={{ textWrap: "balance" }}
                    >
                      {leadStory.title}
                    </h2>
                  </Link>

                  {leadStory.summary && (
                    <p className="text-sm text-white/80 line-clamp-2 max-w-xl leading-relaxed">
                      {leadStory.summary}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-2">
                      <Link
                        to={readerPath(leadStory)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-black text-xs sm:text-sm font-bold hover:opacity-90 transition whitespace-nowrap"
                      >
                        Read Full Story
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleTriggerAlert(leadStory)}
                        disabled={alertSendingId === leadStory.id}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-black/55 backdrop-blur-sm border border-white/25 text-white text-xs font-semibold hover:bg-black/75 transition cursor-pointer whitespace-nowrap disabled:opacity-60"
                      >
                        <BellRing className="w-3.5 h-3.5" />
                        <span>Send Alert</span>
                      </button>
                    </div>

                    {heroPool.length > 1 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => cycleHero(-1)}
                          aria-label="Previous lead story"
                          className="w-8 h-8 rounded-lg bg-black/50 border border-white/20 text-white grid place-items-center hover:bg-black/75 transition cursor-pointer"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="text-xs font-mono text-white/85 tabular-nums px-1">
                          {heroIndex + 1}/{heroPool.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => cycleHero(1)}
                          aria-label="Next lead story"
                          className="w-8 h-8 rounded-lg bg-black/50 border border-white/20 text-white grid place-items-center hover:bg-black/75 transition cursor-pointer"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Right Rail: Live Wire & Bulletins (4 cols) */}
            <aside className="lg:col-span-4 rounded-2xl border border-border bg-card flex flex-col overflow-hidden">
              <div className="px-4 py-3.5 border-b border-border flex items-center justify-between gap-2">
                <h2 className="font-display text-lg text-foreground">Live Wire</h2>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent("flick:open-news-drawer"))}
                  className="text-xs font-semibold text-snap hover:underline cursor-pointer"
                >
                  Open Drawer
                </button>
              </div>

              <div className="divide-y divide-border flex-1">
                {(bulletins.length > 0
                  ? bulletins.slice(0, 5).map((b) => ({
                      id: b.id,
                      title: b.title,
                      source: b.source,
                      ts: b.ts,
                      to: b.url,
                      url: b.url,
                      category: "world" as NewsItem["category"],
                      image: b.image,
                      summary: b.summary,
                      isOfficial: true,
                    }))
                  : uniqueStories.slice(1, 6).map((s) => ({
                      id: s.id,
                      title: s.title,
                      source: s.source,
                      ts: s.ts,
                      to: readerPath(s),
                      url: s.url,
                      category: s.category,
                      image: s.image,
                      summary: s.summary,
                      isOfficial: false,
                    }))
                ).map((entry) => (
                  <div
                    key={entry.id}
                    className="px-4 py-3.5 flex items-start justify-between gap-3 hover:bg-secondary/40 transition"
                  >
                    <Link to={entry.to} className="min-w-0 flex-1 space-y-1 group">
                      <div className="text-[11px] text-muted-foreground truncate tabular-nums">
                        {entry.isOfficial ? "Official · " : ""}
                        {entry.source} · {formatDistanceToNowStrict(new Date(entry.ts))} ago
                      </div>
                      <p className="text-sm font-semibold leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                        {entry.title}
                      </p>
                    </Link>
                    <button
                      type="button"
                      onClick={() =>
                        void handleTriggerAlert({
                          id: entry.id,
                          title: entry.title,
                          url: entry.url,
                          source: entry.source,
                          category: entry.category,
                          image: entry.image,
                          summary: entry.summary,
                          targetPath: entry.to,
                        })
                      }
                      aria-label={`Push alert for ${entry.title}`}
                      title="Trigger native push alert"
                      className="w-8 h-8 rounded-lg bg-secondary hover:bg-snap hover:text-snap-foreground text-muted-foreground grid place-items-center shrink-0 transition cursor-pointer"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </aside>
          </section>

          {/* Row 3: Don't Miss Grid (8 cols) + Numbered Top Stories Rail (4 cols) */}
          {(dontMiss.length > 0 || topStories.length > 0) && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8 space-y-4">
                <div className="flex items-baseline justify-between pb-2 border-b border-border">
                  <h2 className="font-display text-2xl text-foreground">Don&apos;t Miss</h2>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {dontMiss.length} stories
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {dontMiss.map((item) => (
                    <Link
                      key={item.id}
                      to={readerPath(item)}
                      className="relative rounded-xl overflow-hidden border border-border bg-card aspect-[4/3] flex flex-col justify-end group"
                    >
                      <WireImage
                        src={item.image}
                        alt={item.title}
                        source={item.source}
                        className="absolute inset-0 w-full h-full"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent pointer-events-none" />
                      <div className="relative z-10 p-3.5 space-y-1">
                        <span className="block text-[11px] font-semibold text-snap uppercase tracking-wider">
                          {categoryLabel(item.category)}
                        </span>
                        <h3 className="text-sm font-bold leading-snug text-white group-hover:text-snap transition line-clamp-2">
                          {item.title}
                        </h3>
                        <span className="block text-[11px] text-white/75 tabular-nums">
                          {formatDistanceToNowStrict(new Date(item.ts))} ago
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>

              <aside className="lg:col-span-4 space-y-3">
                <div className="flex items-baseline justify-between pb-2 border-b border-border">
                  <h2 className="font-display text-2xl text-foreground">Top Stories</h2>
                  <span className="text-xs text-muted-foreground">Ranked</span>
                </div>
                <div className="divide-y divide-border rounded-2xl border border-border bg-card overflow-hidden">
                  {topStories.map((item, idx) => (
                    <Link
                      key={item.id}
                      to={readerPath(item)}
                      className="flex items-center gap-3 p-3.5 hover:bg-secondary/40 transition group"
                    >
                      <span className="font-display text-xl font-bold text-snap tabular-nums w-6 shrink-0 text-center">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-sm font-semibold leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                          {item.title}
                        </h3>
                        <div className="text-[11px] text-muted-foreground truncate tabular-nums">
                          {item.source} · {formatDistanceToNowStrict(new Date(item.ts))} ago
                        </div>
                      </div>
                      <WireImage
                        src={item.image}
                        alt={item.title}
                        source={item.source}
                        className="w-14 h-14 rounded-lg shrink-0"
                      />
                    </Link>
                  ))}
                </div>
              </aside>
            </section>
          )}

          {/* Row 4: The Fox Newspaper-style Broadsheet Category Sections */}
          {sportsEdition.length > 0 && (
            <section className="space-y-4 pt-2 border-t border-border">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-2xl text-foreground">Sports &amp; Local</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("sports")}
                  className="text-xs font-semibold text-snap hover:underline cursor-pointer"
                >
                  View section →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {sportsEdition.map((item) => (
                  <article key={item.id} className="flex flex-col space-y-2.5 group">
                    <Link
                      to={readerPath(item)}
                      className="block rounded-xl overflow-hidden border border-border aspect-[16/10] bg-card"
                    >
                      <WireImage
                        src={item.image}
                        alt={item.title}
                        source={item.source}
                        className="w-full h-full group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </Link>
                    <Link to={readerPath(item)} className="space-y-1">
                      <h3 className="font-display text-base font-bold leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                        {item.title}
                      </h3>
                      {item.summary && (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {item.summary}
                        </p>
                      )}
                    </Link>
                    <div className="text-[11px] text-muted-foreground tabular-nums mt-auto pt-1">
                      {item.source} · {formatDistanceToNowStrict(new Date(item.ts))} ago
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}

          {techWorldEdition.length > 0 && (
            <section className="space-y-4 pt-2 border-t border-border">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-2xl text-foreground">Technology &amp; World</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("tech")}
                  className="text-xs font-semibold text-snap hover:underline cursor-pointer"
                >
                  View section →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {techWorldEdition.map((item) => (
                  <article key={item.id} className="flex flex-col space-y-2.5 group">
                    <Link
                      to={readerPath(item)}
                      className="block rounded-xl overflow-hidden border border-border aspect-[16/10] bg-card"
                    >
                      <WireImage
                        src={item.image}
                        alt={item.title}
                        source={item.source}
                        className="w-full h-full group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </Link>
                    <Link to={readerPath(item)} className="space-y-1">
                      <h3 className="font-display text-base font-bold leading-snug text-foreground group-hover:text-snap transition line-clamp-2">
                        {item.title}
                      </h3>
                      {item.summary && (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {item.summary}
                        </p>
                      )}
                    </Link>
                    <div className="text-[11px] text-muted-foreground tabular-nums mt-auto pt-1">
                      {item.source} · {formatDistanceToNowStrict(new Date(item.ts))} ago
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
