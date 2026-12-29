import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Building2,
  X,
  CheckCheck,
  AlertTriangle,
  ArrowUpRight,
  BellPlus,
  Check,
  Megaphone,
  SlidersHorizontal,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { formatDistanceToNowStrict } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";
import type { InstitutionNewsCategoryId, NewsUrgency } from "@/lib/institutionalNews";
import { NewsDrawerSkeleton } from "@/components/ui/flick-skeletons";

export interface InstitutionalNewsNotificationItem {
  id: string;
  postId?: string;
  category: InstitutionNewsCategoryId;
  categoryLabel: string;
  accentHex: string;
  institutionName: string;
  institutionType: string;
  urgency: NewsUrgency;
  headline: string;
  body: string;
  createdAt: string;
  url: string;
  author?: {
    id: string;
    handle: string;
    display_name: string;
    avatar_url: string | null;
  } | null;
}

type DrawerTab = "all" | "followed" | "breaking";

interface InstitutionalNewsDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
  onUnreadCountChange?: (count: number) => void;
}

const SEEN_STORAGE_PREFIX = "flick:news_drawer_seen:";

function readSeenIds(userId?: string | null): Set<string> {
  if (!userId || typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userId}`);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeSeenIds(userId: string, ids: Set<string>): void {
  try {
    localStorage.setItem(
      `${SEEN_STORAGE_PREFIX}${userId}`,
      JSON.stringify([...ids].slice(-300))
    );
  } catch {
    /* noop */
  }
}

function normalizeNewsKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function isSameNewsBulletin(
  a: InstitutionalNewsNotificationItem,
  b: InstitutionalNewsNotificationItem
): boolean {
  if (a.id === b.id) return true;
  if (a.postId && b.postId && a.postId === b.postId) return true;
  if (a.postId && a.postId === b.id) return true;
  if (b.postId && b.postId === a.id) return true;

  const sameHeadline =
    a.category === b.category &&
    normalizeNewsKey(a.institutionName) === normalizeNewsKey(b.institutionName) &&
    normalizeNewsKey(a.headline) === normalizeNewsKey(b.headline);
  if (sameHeadline) {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    if (!Number.isNaN(tA) && !Number.isNaN(tB) && Math.abs(tA - tB) < 120_000) {
      return true;
    }
  }
  return false;
}

function upsertNewsItem(
  prev: InstitutionalNewsNotificationItem[],
  incoming: InstitutionalNewsNotificationItem
): { list: InstitutionalNewsNotificationItem[]; isDuplicate: boolean } {
  const matchIdx = prev.findIndex((existing) => isSameNewsBulletin(existing, incoming));
  if (matchIdx === -1) {
    return { list: [incoming, ...prev].slice(0, 60), isDuplicate: false };
  }

  const existing = prev[matchIdx];
  const merged: InstitutionalNewsNotificationItem = {
    ...existing,
    ...incoming,
    id: incoming.postId ? incoming.postId : existing.postId || existing.id,
    postId: incoming.postId || existing.postId,
    body: incoming.body || existing.body,
    author: incoming.author || existing.author,
    url: incoming.postId ? `/?post=${incoming.postId}` : incoming.url || existing.url,
  };
  const next = [...prev];
  next[matchIdx] = merged;
  return { list: next, isDuplicate: true };
}

export function InstitutionalNewsDrawer({
  open,
  onClose,
  onOpen,
  onUnreadCountChange,
}: InstitutionalNewsDrawerProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    categories,
    followedCategories,
    isFollowingCategory,
    toggleFollowCategory,
    parseNewsPost,
    isDesignatedInstitution,
  } = useInstitutionalNews();

  const [items, setItems] = useState<InstitutionalNewsNotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<DrawerTab>("all");
  const [selectedCategory, setSelectedCategory] = useState<"all" | InstitutionNewsCategoryId>("all");
  const [seenIds, setSeenIds] = useState<Set<string>>(() => readSeenIds(user?.id));
  const [liveBanner, setLiveBanner] = useState<InstitutionalNewsNotificationItem | null>(null);
  const [hoveringBanner, setHoveringBanner] = useState(false);
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setSeenIds(readSeenIds(user?.id));
  }, [user?.id]);

  const loadBulletins = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from("posts")
        .select(
          "id, content, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
        )
        .ilike("content", "[FLICK_NEWS|%")
        .order("created_at", { ascending: false })
        .limit(40);

      if (!error && data) {
        const mapped: InstitutionalNewsNotificationItem[] = [];
        for (const row of data as unknown as Array<{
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
          mapped.push({
            id: row.id,
            postId: row.id,
            category: parsed.category,
            categoryLabel: parsed.categoryLabel,
            accentHex: parsed.accentHex,
            institutionName: parsed.institutionName,
            institutionType: parsed.institutionType,
            urgency: parsed.urgency,
            headline: parsed.headline,
            body: parsed.body,
            createdAt: row.created_at,
            url: `/?post=${row.id}`,
            author: row.author,
          });
        }
        setItems(mapped);
      }
    } finally {
      setLoading(false);
    }
  }, [user, parseNewsPost]);

  useEffect(() => {
    if (!user) return;
    void loadBulletins();

    let timer: number | null = null;
    const onRefresh = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void loadBulletins();
      }, 350);
    };
    window.addEventListener("flick:feed-refresh", onRefresh);
    return () => {
      if (timer) window.clearTimeout(timer);
      window.removeEventListener("flick:feed-refresh", onRefresh);
    };
  }, [user, loadBulletins]);

  const pushIncomingAlert = useCallback(
    (incoming: InstitutionalNewsNotificationItem) => {
      let wasDuplicate = false;
      setItems((prev) => {
        const res = upsertNewsItem(prev, incoming);
        wasDuplicate = res.isDuplicate;
        return res.list;
      });

      if (wasDuplicate) return;

      const isRelevant =
        incoming.urgency === "breaking" ||
        followedCategories.length === 0 ||
        followedCategories.includes(incoming.category);

      if (isRelevant) {
        if (!open) {
          setLiveBanner(incoming);
        }
        // Fire native push notification both in-app and outside the app
        void import("@/lib/news").then(({ dispatchNewsWireAlert }) =>
          dispatchNewsWireAlert(
            {
              id: incoming.id,
              title: incoming.headline,
              url: incoming.url,
              source: `${incoming.institutionName} · ${incoming.categoryLabel}`,
              wireTitle:
                incoming.urgency === "breaking"
                  ? `Breaking · ${incoming.institutionName}`
                  : `${incoming.institutionName} Wire`,
              targetPath: incoming.url,
              image: incoming.author?.avatar_url ?? null,
              summary: incoming.body,
            },
            { skipInAppBanner: true },
          ),
        );
      }
    },
    [open, followedCategories]
  );

  // Realtime subscription to incoming institutional news posts + custom alert bridge
  useEffect(() => {
    if (!user) return;

    const onCustomAlert = (e: Event) => {
      const detail = (e as CustomEvent<Partial<InstitutionalNewsNotificationItem>>).detail;
      if (!detail || !detail.headline) return;
      const item: InstitutionalNewsNotificationItem = {
        id: detail.id || `alert-${Date.now()}`,
        postId: detail.postId,
        category: detail.category || "campus",
        categoryLabel: detail.categoryLabel || "Institutional News",
        accentHex: detail.accentHex || "#c5e863",
        institutionName: detail.institutionName || "Official Institution",
        institutionType: detail.institutionType || "Organization",
        urgency: detail.urgency || "standard",
        headline: detail.headline,
        body: detail.body || "",
        createdAt: detail.createdAt || new Date().toISOString(),
        url: detail.url || `/explore?tab=news&cat=${detail.category || "campus"}`,
        author: detail.author ?? null,
      };
      pushIncomingAlert(item);
    };

    window.addEventListener("flick:institutional-news-alert", onCustomAlert);

    const ch = supabase
      .channel(`inst-news-drawer-${user.id}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "posts" },
        async (payload) => {
          const row = payload.new as {
            id?: string;
            author_id?: string;
            content?: string;
            created_at?: string;
          };
          if (!row?.id || !row?.content) return;
          const parsed = parseNewsPost(row.content);
          if (!parsed) return;

          let authorProfile: InstitutionalNewsNotificationItem["author"] = null;
          if (row.author_id) {
            try {
              const { data } = await supabase
                .from("profiles")
                .select("id, handle, display_name, avatar_url")
                .eq("id", row.author_id)
                .maybeSingle();
              if (data) authorProfile = data;
            } catch {
              /* ignore */
            }
          }

          const item: InstitutionalNewsNotificationItem = {
            id: row.id,
            postId: row.id,
            category: parsed.category,
            categoryLabel: parsed.categoryLabel,
            accentHex: parsed.accentHex,
            institutionName: parsed.institutionName,
            institutionType: parsed.institutionType,
            urgency: parsed.urgency,
            headline: parsed.headline,
            body: parsed.body,
            createdAt: row.created_at || new Date().toISOString(),
            url: `/?post=${row.id}`,
            author: authorProfile,
          };

          // Always merge into drawer feed; pop slide-in banner for others' posts or breaking updates
          if (row.author_id !== user.id || parsed.urgency === "breaking") {
            pushIncomingAlert(item);
          } else {
            setItems((prev) => upsertNewsItem(prev, item).list);
          }
        }
      )
      .subscribe();

    return () => {
      window.removeEventListener("flick:institutional-news-alert", onCustomAlert);
      supabase.removeChannel(ch);
    };
  }, [user, parseNewsPost, pushIncomingAlert]);

  // Auto-dismiss live edge banner
  useEffect(() => {
    if (!liveBanner || hoveringBanner) return;
    if (dismissTimerRef.current) window.clearTimeout(dismissTimerRef.current);
    dismissTimerRef.current = window.setTimeout(() => {
      setLiveBanner(null);
    }, 6500);
    return () => {
      if (dismissTimerRef.current) window.clearTimeout(dismissTimerRef.current);
    };
  }, [liveBanner, hoveringBanner]);

  // Escape key to close drawer
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const unreadCount = useMemo(
    () => items.filter((item) => !seenIds.has(item.id)).length,
    [items, seenIds]
  );

  useEffect(() => {
    onUnreadCountChange?.(unreadCount);
  }, [unreadCount, onUnreadCountChange]);

  const markItemSeen = (id: string) => {
    if (!user) return;
    setSeenIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      writeSeenIds(user.id, next);
      return next;
    });
  };

  const markAllSeen = () => {
    if (!user) return;
    setSeenIds((prev) => {
      const next = new Set(prev);
      for (const item of items) next.add(item.id);
      writeSeenIds(user.id, next);
      return next;
    });
  };

  const filteredItems = useMemo(() => {
    let list = items;
    if (tab === "followed") {
      list = list.filter((i) => followedCategories.includes(i.category));
    } else if (tab === "breaking") {
      list = list.filter((i) => i.urgency === "breaking");
    }
    if (selectedCategory !== "all") {
      list = list.filter((i) => i.category === selectedCategory);
    }
    return list;
  }, [items, tab, selectedCategory, followedCategories]);

  const navigateToItem = (item: InstitutionalNewsNotificationItem) => {
    markItemSeen(item.id);
    setLiveBanner(null);
    onClose();
    navigate(item.url);
  };

  return (
    <>
      {/* Native-like Slide-In Edge Notification for Incoming Institutional News (separate from NotchNotification) */}
      <div className="fixed bottom-24 lg:bottom-6 right-3 sm:right-6 z-[62] pointer-events-none flex flex-col items-end max-w-[calc(100vw-1.5rem)]">
        <AnimatePresence>
          {liveBanner && !open && (
            <motion.div
              key={liveBanner.id}
              initial={{ opacity: 0, x: 72, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 72, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.4}
              onDragEnd={(_, info) => {
                if (info.offset.x > 65 || info.velocity.x > 250) setLiveBanner(null);
              }}
              onMouseEnter={() => setHoveringBanner(true)}
              onMouseLeave={() => setHoveringBanner(false)}
              className="pointer-events-auto w-full sm:w-[360px] rounded-2xl bg-card/95 backdrop-blur-2xl border border-border shadow-[0_18px_50px_-12px_rgba(0,0,0,0.85)] overflow-hidden"
              role="status"
              aria-live="polite"
            >
              <div className="p-3.5 space-y-2">
                {/* Metadata header */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono min-w-0">
                    <Building2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: liveBanner.accentHex }}
                    />
                    <span className="font-bold text-foreground truncate">
                      {liveBanner.institutionName}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="text-muted-foreground truncate">
                      {liveBanner.categoryLabel}
                    </span>
                    {liveBanner.urgency === "breaking" && (
                      <>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-rose-400 font-bold uppercase">Breaking</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLiveBanner(null)}
                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition shrink-0"
                    aria-label="Dismiss bulletin alert"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Clickable body */}
                <button
                  type="button"
                  onClick={() => navigateToItem(liveBanner)}
                  className="w-full text-left group space-y-1 focus:outline-none"
                >
                  <div className="font-display font-bold text-sm text-foreground group-hover:text-snap transition line-clamp-2 leading-snug">
                    {liveBanner.headline}
                  </div>
                  {liveBanner.body && (
                    <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                      {liveBanner.body}
                    </p>
                  )}
                </button>

                {/* Actions */}
                <div className="pt-1 flex items-center justify-between gap-2 border-t border-border/60">
                  <button
                    type="button"
                    onClick={() => navigateToItem(liveBanner)}
                    className="text-[11px] font-bold text-snap hover:underline flex items-center gap-1 py-1"
                  >
                    <span>Read bulletin</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLiveBanner(null);
                      onOpen();
                    }}
                    className="text-[11px] font-semibold text-muted-foreground hover:text-foreground py-1"
                  >
                    Open News Drawer
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Separate Slide-In Institutional News Notification Drawer */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-[66] bg-black/65 backdrop-blur-sm flex justify-end"
          >
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", stiffness: 360, damping: 36 }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={{ left: 0, right: 0.28 }}
              onDragEnd={(_, info) => {
                if (info.offset.x > 110 || info.velocity.x > 400) onClose();
              }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Institutional News Drawer"
              className="w-full max-w-md h-[100dvh] bg-card border-l border-border flex flex-col overflow-hidden shadow-2xl"
            >
              {/* Drawer Header */}
              <header
                className="px-4 pt-4 pb-3 border-b border-border shrink-0 space-y-3"
                style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
                      <Building2 className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display text-base font-bold text-foreground truncate flex items-center gap-2">
                        <span>Institutional Wire</span>
                        {unreadCount > 0 && (
                          <span className="font-mono text-xs tabular-nums text-snap">
                            · {unreadCount} new
                          </span>
                        )}
                      </h2>
                      <p className="text-[11px] text-muted-foreground truncate">
                        Official bulletins separated from personal alerts
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllSeen}
                        title="Mark all bulletins as read"
                        className="h-10 px-2.5 rounded-xl text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-secondary transition flex items-center gap-1"
                      >
                        <CheckCheck className="w-4 h-4 text-snap" />
                        <span className="hidden sm:inline">Read all</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onClose}
                      className="w-10 h-10 rounded-xl grid place-items-center text-muted-foreground hover:text-foreground hover:bg-secondary transition"
                      aria-label="Close Institutional News Drawer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Segmented Filter Tabs */}
                <div className="flex items-center gap-1 p-1 rounded-xl bg-secondary/60 border border-border/70">
                  {(
                    [
                      { id: "all", label: "All Bulletins" },
                      {
                        id: "followed",
                        label: `Followed (${followedCategories.length})`,
                      },
                      { id: "breaking", label: "Breaking" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold whitespace-nowrap transition ${
                        tab === t.id
                          ? "bg-card text-foreground shadow-sm border border-border/60"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* Category Filter Strip */}
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border whitespace-nowrap shrink-0 transition ${
                      selectedCategory === "all"
                        ? "bg-snap text-snap-foreground border-snap"
                        : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    All Categories
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setSelectedCategory(selectedCategory === cat.id ? "all" : cat.id)
                      }
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border whitespace-nowrap shrink-0 transition ${
                        selectedCategory === cat.id
                          ? "bg-card text-foreground border-snap"
                          : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </header>

              {/* Bulletin Updates List */}
              <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-border/70">
                {loading && items.length === 0 ? (
                  <NewsDrawerSkeleton count={4} />
                ) : filteredItems.length === 0 ? (
                  <div className="py-16 px-6 text-center space-y-3">
                    <div className="w-11 h-11 rounded-xl bg-secondary text-muted-foreground grid place-items-center mx-auto">
                      <Building2 className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="font-display font-bold text-sm text-foreground">
                        {tab === "followed" && followedCategories.length === 0
                          ? "No news categories followed yet"
                          : "No institutional updates here"}
                      </h3>
                      <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                        {tab === "followed"
                          ? "Follow specific news categories on Home or Explore to surface matching institutional notices here."
                          : "Notices, academic alerts, and official updates appear here as soon as they're posted."}
                      </p>
                    </div>
                    {tab !== "all" && (
                      <button
                        type="button"
                        onClick={() => {
                          setTab("all");
                          setSelectedCategory("all");
                        }}
                        className="px-3.5 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-bold text-foreground transition"
                      >
                        Show All Bulletins
                      </button>
                    )}
                  </div>
                ) : (
                  <AnimatePresence initial={false}>
                    {filteredItems.map((item) => {
                      const unseen = !seenIds.has(item.id);
                      const followingCat = isFollowingCategory(item.category);
                      return (
                        <motion.article
                          key={item.id}
                          initial={{ opacity: 0, x: 18 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: 18 }}
                          transition={{ duration: 0.18 }}
                          className={`p-4 transition ${
                            unseen ? "bg-snap/[0.04]" : "hover:bg-secondary/35"
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <Avatar
                              url={item.author?.avatar_url}
                              name={item.institutionName}
                              size={38}
                            />
                            <div className="flex-1 min-w-0 space-y-1">
                              {/* Unboxed metadata row */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 text-[11px] font-mono min-w-0 flex-wrap">
                                  <span
                                    className="font-bold truncate"
                                    style={{ color: item.accentHex }}
                                  >
                                    {item.institutionName}
                                  </span>
                                  <span className="text-muted-foreground">·</span>
                                  <span className="text-foreground/80 truncate">
                                    {item.categoryLabel}
                                  </span>
                                  <span className="text-muted-foreground">·</span>
                                  <span className="text-muted-foreground tabular-nums">
                                    {formatDistanceToNowStrict(new Date(item.createdAt))} ago
                                  </span>
                                </div>
                                {unseen && (
                                  <span className="text-[10px] font-mono font-bold text-snap shrink-0">
                                    NEW
                                  </span>
                                )}
                              </div>

                              {item.urgency === "breaking" && (
                                <div className="flex items-center gap-1 text-[11px] font-mono font-bold text-rose-400">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>Breaking Notice</span>
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() => navigateToItem(item)}
                                className="w-full text-left group space-y-1 focus:outline-none"
                              >
                                <h4 className="font-display font-bold text-sm text-foreground group-hover:text-snap transition leading-snug">
                                  {item.headline}
                                </h4>
                                {item.body && (
                                  <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                                    {item.body}
                                  </p>
                                )}
                              </button>

                              <div className="pt-1.5 flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => navigateToItem(item)}
                                  className="text-[11px] font-semibold text-snap hover:underline inline-flex items-center gap-1"
                                >
                                  <span>Open update</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void toggleFollowCategory(item.category)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition ${
                                    followingCat
                                      ? "bg-secondary text-foreground border border-border"
                                      : "text-muted-foreground hover:text-foreground hover:bg-secondary/70"
                                  }`}
                                >
                                  {followingCat ? (
                                    <>
                                      <Check className="w-3 h-3 text-snap" />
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
                            </div>
                          </div>
                        </motion.article>
                      );
                    })}
                  </AnimatePresence>
                )}
              </div>

              {/* Drawer Footer */}
              <footer
                className="px-4 py-3 border-t border-border bg-secondary/25 flex items-center justify-between gap-2 shrink-0"
                style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate("/?tab=news");
                  }}
                  className="px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-semibold text-foreground inline-flex items-center gap-1.5 transition"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-snap" />
                  <span>Filter on Home</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    window.dispatchEvent(
                      new CustomEvent("flick:open-post-modal", {
                        detail: { mode: "institution" },
                      })
                    );
                  }}
                  className="px-3.5 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition"
                >
                  <Megaphone className="w-3.5 h-3.5" />
                  <span>{isDesignatedInstitution ? "Post Bulletin" : "Institution Desk"}</span>
                </button>
              </footer>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
