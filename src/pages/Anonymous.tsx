import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { copyAppLink, getAnonBoxShareUrl, getAnonDropShareUrl } from "@/lib/appLinks";
import { AnimatePresence, motion } from "framer-motion";
import {
  Flame,
  Skull,
  Zap,
  Snowflake,
  MessageCircle,
  Send,
  Link2,
  Check,
  Flag,
  Share2,
  Plus,
  X,
  Trophy,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { triggerLightHaptic, triggerMediumHaptic } from "@/lib/haptics";
import { AnonCardSkeleton } from "@/components/ui/flick-skeletons";
import {
  ANONYMOUS_CATEGORIES,
  ANONYMOUS_RATINGS,
  addAnonymousReply,
  computeHeatAndRating,
  computeRankings,
  fetchAnonymousDrops,
  fetchAnonymousReplies,
  getOrCreateAnonymousBoxCode,
  isValidAnonymousCategory,
  publishAnonymousDrop,
  reportAnonymousDrop,
  toggleAnonymousRating,
  type AnonymousCategoryId,
  type AnonymousDrop,
  type AnonymousRatingKey,
  type AnonymousReply,
} from "@/lib/anonymous";

type ViewTab = "feed" | "top";

const CARD_GRADIENTS: Record<AnonymousCategoryId, string> = {
  confession: "from-[#9fe82e] via-[#c5e863] to-[#4ade80]",
  hot_take: "from-[#84cc16] via-[#bef264] to-[#22c55e]",
  roast: "from-[#4ade80] via-[#a3e635] to-[#d9f99d]",
  campus_tea: "from-[#34d399] via-[#a3e635] to-[#c5e863]",
  crush: "from-[#c5e863] via-[#a3e635] to-[#10b981]",
  dare: "from-[#a3e635] via-[#d9f99d] to-[#22c55e]",
};

const SHORT_LABELS: Record<AnonymousCategoryId, string> = {
  confession: "Confess",
  hot_take: "Hot Take",
  roast: "Roast",
  campus_tea: "Tea",
  crush: "Crush",
  dare: "Dare",
};

const RATING_ICON: Record<AnonymousRatingKey, typeof Skull> = {
  anon_deadly: Skull,
  anon_savage: Flame,
  anon_wild: Zap,
  anon_weak: Snowflake,
};

const DEFAULT_PROMPTS: Record<AnonymousCategoryId, string> = {
  confession: "send me anonymous messages!",
  hot_take: "drop a wild hot take!",
  roast: "roast me anonymously!",
  campus_tea: "spill the tea anonymously!",
  crush: "tell me your secret crush!",
  dare: "ask me anything, no names!",
};

export default function AnonymousPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const incomingBoxCode = searchParams.get("box")?.trim().toUpperCase() || null;
  const focusDropId = searchParams.get("drop") || null;

  const [drops, setDrops] = useState<AnonymousDrop[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Clean tabs & filters
  const [viewTab, setViewTab] = useState<ViewTab>("feed");
  const [filterCat, setFilterCat] = useState<"all" | AnonymousCategoryId>("all");
  const [onlyMyBox, setOnlyMyBox] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // Sticker Composer Modal (or auto-open when arriving via ?box=)
  const [composerOpen, setComposerOpen] = useState(Boolean(incomingBoxCode));
  const [category, setCategory] = useState<AnonymousCategoryId>(() => {
    const param = searchParams.get("cat");
    return isValidAnonymousCategory(param) ? param : "confession";
  });
  const [customPrompt, setCustomPrompt] = useState("");
  const [editingPrompt, setEditingPrompt] = useState(false);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Replies
  const [openRepliesId, setOpenRepliesId] = useState<string | null>(null);
  const [repliesByPost, setRepliesByPost] = useState<Record<string, AnonymousReply[]>>({});
  const [latestReplyPreview, setLatestReplyPreview] = useState<Record<string, string>>({});
  const [loadingRepliesId, setLoadingRepliesId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply, setSendingReply] = useState(false);

  // Report modal
  const [reportingDrop, setReportingDrop] = useState<AnonymousDrop | null>(null);
  const [reportReason, setReportReason] = useState("harassment");
  const [submittingReport, setSubmittingReport] = useState(false);

  const myBoxCode = useMemo(() => getOrCreateAnonymousBoxCode(user?.id), [user?.id]);
  const loadedIdsRef = useRef<Set<string>>(new Set());
  const reloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    loadedIdsRef.current = new Set(drops.map((d) => d.id));
  }, [drops]);

  useEffect(() => {
    if (!composerOpen && !reportingDrop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setComposerOpen(false);
        setReportingDrop(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composerOpen, reportingDrop]);

  const loadDrops = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      setError(null);
      try {
        const list = await fetchAnonymousDrops(user?.id);
        setDrops(list);

        // Fetch latest anonymous reply text for the sleek dark caption strip beneath cards
        const withReplies = list.filter((d) => d.replyCount > 0).map((d) => d.id);
        if (withReplies.length > 0) {
          const { data: recentComments } = await supabase
            .from("comments")
            .select("post_id, content, created_at")
            .in("post_id", withReplies)
            .order("created_at", { ascending: false })
            .limit(150);

          if (recentComments) {
            const previews: Record<string, string> = {};
            for (const c of recentComments as { post_id: string; content: string }[]) {
              if (!previews[c.post_id] && c.content?.trim()) {
                previews[c.post_id] = c.content.trim();
              }
            }
            setLatestReplyPreview(previews);
          }
        }
      } catch {
        setError("Couldn’t load messages.");
      } finally {
        setLoading(false);
      }
    },
    [user?.id]
  );

  useEffect(() => {
    void loadDrops();
    const scheduleReload = () => {
      if (reloadTimerRef.current) window.clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = window.setTimeout(() => {
        void loadDrops({ silent: true });
      }, 400);
    };

    const ch = supabase
      .channel("flick-anonymous-ngl")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "posts" }, (payload) => {
        const row = payload.new as { content?: string };
        if (row?.content?.startsWith("[FLICK_ANON|")) {
          scheduleReload();
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "reactions" }, (payload) => {
        const row = (payload.new || payload.old) as { post_id?: string } | undefined;
        if (!row?.post_id || loadedIdsRef.current.has(row.post_id)) {
          scheduleReload();
        }
      })
      .subscribe();
    return () => {
      if (reloadTimerRef.current) window.clearTimeout(reloadTimerRef.current);
      void supabase.removeChannel(ch);
    };
  }, [loadDrops]);

  useEffect(() => {
    if (incomingBoxCode) setComposerOpen(true);
  }, [incomingBoxCode]);

  useEffect(() => {
    if (!focusDropId || loading) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(`anon-card-${focusDropId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 220);
    return () => window.clearTimeout(t);
  }, [focusDropId, loading]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      toast.error("Sign in to send.");
      return;
    }
    const cleanBody = body.trim();
    if (cleanBody.length < 2) {
      toast.error("Write something first.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await publishAnonymousDrop({
        userId: user.id,
        category,
        prompt: customPrompt.trim() || DEFAULT_PROMPTS[category],
        body: cleanBody,
        boxToken: incomingBoxCode,
      });
      void triggerMediumHaptic();
      setBody("");
      setCustomPrompt("");
      setEditingPrompt(false);
      setComposerOpen(false);
      setDrops((prev) => {
        const next = [created, ...prev];
        const ranked = computeRankings(next);
        const rankMap = new Map(ranked.map((d) => [d.id, d.rank]));
        return next.map((d) => ({ ...d, rank: rankMap.get(d.id) || 0 }));
      });
      toast.success("Sent anonymously!");
      if (incomingBoxCode) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete("box");
        setSearchParams(nextParams, { replace: true });
      }
    } catch {
      toast.error("Couldn’t send right now.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRate = async (drop: AnonymousDrop, rating: AnonymousRatingKey) => {
    if (!user) {
      toast.error("Sign in to rate.");
      return;
    }
    void triggerLightHaptic();

    const prevRating = drop.myRating;
    const nextRating = prevRating === rating ? null : rating;

    setDrops((prev) => {
      const updated = prev.map((d) => {
        if (d.id !== drop.id) return d;
        const counts = { ...d.counts };
        if (prevRating) counts[prevRating] = Math.max(0, (counts[prevRating] || 0) - 1);
        if (nextRating) counts[nextRating] = (counts[nextRating] || 0) + 1;
        const stats = computeHeatAndRating(counts);
        return { ...d, counts, myRating: nextRating, ...stats };
      });
      const ranked = computeRankings(updated);
      const rankMap = new Map(ranked.map((d) => [d.id, d.rank]));
      return updated.map((d) => ({ ...d, rank: rankMap.get(d.id) || 0 }));
    });

    try {
      await toggleAnonymousRating({
        postId: drop.id,
        userId: user.id,
        rating,
        currentRating: prevRating,
      });
    } catch {
      toast.error("Couldn’t save rating.");
      void loadDrops({ silent: true });
    }
  };

  const toggleReplies = async (postId: string) => {
    if (openRepliesId === postId) {
      setOpenRepliesId(null);
      return;
    }
    setOpenRepliesId(postId);
    setReplyDraft("");
    if (!repliesByPost[postId]) {
      setLoadingRepliesId(postId);
      try {
        const list = await fetchAnonymousReplies(postId);
        setRepliesByPost((prev) => ({ ...prev, [postId]: list }));
      } catch {
        toast.error("Couldn’t load replies.");
      } finally {
        setLoadingRepliesId(null);
      }
    }
  };

  const handleSendReply = async (postId: string) => {
    if (!user) {
      toast.error("Sign in to reply.");
      return;
    }
    const text = replyDraft.trim();
    if (!text) return;
    setSendingReply(true);
    try {
      const created = await addAnonymousReply({
        postId,
        userId: user.id,
        content: text,
      });
      setReplyDraft("");
      setRepliesByPost((prev) => ({
        ...prev,
        [postId]: [...(prev[postId] || []), created],
      }));
      setLatestReplyPreview((prev) => ({ ...prev, [postId]: created.content }));
      setDrops((prev) =>
        prev.map((d) => (d.id === postId ? { ...d, replyCount: d.replyCount + 1 } : d))
      );
    } catch {
      toast.error("Couldn’t reply.");
    } finally {
      setSendingReply(false);
    }
  };

  const handleCopyMyLink = async () => {
    const ok = await copyAppLink(getAnonBoxShareUrl(myBoxCode), "Link copied!");
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleShareDrop = async (drop: AnonymousDrop) => {
    await copyAppLink(getAnonDropShareUrl(drop.id), "Link copied!");
  };

  const handleSubmitReport = async () => {
    if (!user || !reportingDrop) return;
    setSubmittingReport(true);
    try {
      await reportAnonymousDrop({
        postId: reportingDrop.id,
        reporterId: user.id,
        reason: reportReason,
      });
      toast.success("Reported.");
      setReportingDrop(null);
    } catch {
      toast.error("Couldn’t report.");
    } finally {
      setSubmittingReport(false);
    }
  };

  const myBoxDropsCount = useMemo(
    () => drops.filter((d) => d.boxToken === myBoxCode).length,
    [drops, myBoxCode]
  );

  const visibleDrops = useMemo(() => {
    let list = [...drops];
    if (onlyMyBox) list = list.filter((d) => d.boxToken === myBoxCode);
    if (filterCat !== "all") list = list.filter((d) => d.category === filterCat);

    if (viewTab === "top") {
      list.sort((a, b) => {
        if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
        if (b.totalVotes !== a.totalVotes) return b.totalVotes - a.totalVotes;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
    } else {
      list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return list;
  }, [drops, filterCat, viewTab, onlyMyBox, myBoxCode]);

  const activePrompt = customPrompt.trim() || DEFAULT_PROMPTS[category];

  return (
    <div className="min-h-full -mx-0 lg:-mx-8 xl:-mx-10 px-4 sm:px-6 lg:px-8 py-5 lg:py-8 bg-background text-foreground">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Clean, Flick-y Top Bar */}
        <header className="flex items-center justify-between gap-3">
          <div className="flex flex-col leading-none">
            <span className="font-display text-2xl sm:text-3xl font-black tracking-tight text-foreground italic">
              flick<span className="text-snap">.</span>anon
            </span>
            <span className="text-[11px] font-medium text-muted-foreground tracking-wide mt-0.5">
              anonymous q&amp;a
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyMyLink()}
              className="min-h-[42px] px-3.5 rounded-full bg-secondary hover:bg-secondary/80 text-foreground border border-border/60 text-xs font-bold inline-flex items-center gap-1.5 transition whitespace-nowrap"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-snap" /> : <Link2 className="w-3.5 h-3.5" />}
              <span>{copiedLink ? "Copied" : "My link"}</span>
            </button>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="min-h-[42px] px-4 rounded-full bg-gradient-to-r from-[#a3e635] to-[#4ade80] text-[#090a08] text-xs font-black inline-flex items-center gap-1.5 shadow-lg shadow-snap/25 hover:brightness-110 transition whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Drop</span>
            </button>
          </div>
        </header>

        {/* Simple Feed / Top Switcher + Short Vibe Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-full bg-secondary border border-border/60">
            <button
              type="button"
              onClick={() => {
                setViewTab("feed");
                setOnlyMyBox(false);
              }}
              className={`min-h-[38px] px-4 rounded-full text-xs font-bold transition whitespace-nowrap ${
                viewTab === "feed" && !onlyMyBox
                  ? "bg-foreground text-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              New
            </button>
            <button
              type="button"
              onClick={() => {
                setViewTab("top");
                setOnlyMyBox(false);
              }}
              className={`min-h-[38px] px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition whitespace-nowrap ${
                viewTab === "top" && !onlyMyBox
                  ? "bg-foreground text-background shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span>Deadliest</span>
            </button>
            {myBoxDropsCount > 0 && (
              <button
                type="button"
                onClick={() => setOnlyMyBox((prev) => !prev)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-bold transition whitespace-nowrap ${
                  onlyMyBox ? "bg-snap text-snap-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Inbox ({myBoxDropsCount})
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 max-w-full">
            <button
              type="button"
              onClick={() => setFilterCat("all")}
              className={`min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition ${
                filterCat === "all"
                  ? "bg-foreground text-background"
                  : "bg-secondary/70 text-muted-foreground hover:text-foreground"
              }`}
            >
              All
            </button>
            {ANONYMOUS_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat(filterCat === cat.id ? "all" : cat.id)}
                className={`min-h-[34px] px-3 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition ${
                  filterCat === cat.id
                    ? "bg-foreground text-background"
                    : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                }`}
              >
                {SHORT_LABELS[cat.id]}
              </button>
            ))}
          </div>
        </div>

        {/* Inline NGL-Style Quick Drop Card (when composer modal is closed on feed) */}
        {!onlyMyBox && viewTab === "feed" && (
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="w-full max-w-[440px] mx-auto block rounded-[28px] overflow-hidden shadow-xl shadow-black/10 dark:shadow-black/50 border border-border/60 hover:scale-[1.01] active:scale-[0.99] transition text-left"
          >
            <div className="bg-gradient-to-r from-[#9fe82e] via-[#c5e863] to-[#4ade80] px-6 py-4 text-center">
              <span className="font-display text-lg sm:text-xl font-black text-[#090a08] leading-tight tracking-tight block">
                send me anonymous messages!
              </span>
            </div>
            <div className="bg-white px-6 py-5 text-center">
              <span className="font-display text-base font-bold text-black/45">
                tap to drop something wild…
              </span>
            </div>
          </button>
        )}

        {/* Cards Grid — Pure NGL Sticker Vibes */}
        {error ? (
          <div className="py-16 text-center space-y-3">
            <p className="text-sm text-muted-foreground">{error}</p>
            <button
              type="button"
              onClick={() => void loadDrops()}
              className="min-h-[42px] px-5 rounded-full bg-snap text-snap-foreground text-xs font-bold"
            >
              Retry
            </button>
          </div>
        ) : loading ? (
          <AnonCardSkeleton count={3} />
        ) : visibleDrops.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <p className="font-display text-lg font-bold text-foreground">Nothing dropped yet</p>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="min-h-[44px] px-6 rounded-full bg-gradient-to-r from-[#a3e635] to-[#4ade80] text-[#090a08] text-sm font-black"
            >
              Be the first
            </button>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-7 lg:gap-8 items-start">
            <AnimatePresence initial={false}>
              {visibleDrops.map((drop) => {
                const gradient = CARD_GRADIENTS[drop.category] || CARD_GRADIENTS.confession;
                const isFocused = focusDropId === drop.id;
                const repliesOpen = openRepliesId === drop.id;
                const replies = repliesByPost[drop.id] || [];
                const previewReply = latestReplyPreview[drop.id];
                const isTopRanked = viewTab === "top" || (drop.rank > 0 && drop.rank <= 3 && drop.heatScore > 0);
                const headingText =
                  drop.prompt && drop.prompt.trim().length > 0
                    ? drop.prompt
                    : DEFAULT_PROMPTS[drop.category];

                return (
                  <motion.article
                    id={`anon-card-${drop.id}`}
                    key={drop.id}
                    layout
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.2 }}
                    className={`w-full max-w-[440px] mx-auto space-y-2.5 ${
                      isFocused ? "ring-2 ring-snap rounded-[32px] p-1" : ""
                    }`}
                  >
                    {/* The Signature Flick Sticker Card */}
                    <div className="rounded-[28px] overflow-hidden shadow-xl shadow-black/10 dark:shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] border border-border/70">
                      {/* Vibrant Flick Lime-Green Header */}
                      <div className={`bg-gradient-to-r ${gradient} px-6 py-4 relative`}>
                        {isTopRanked && drop.rank > 0 && drop.heatScore > 0 && (
                          <span className="absolute top-3 left-3.5 text-xs font-black text-[#090a08] tabular-nums">
                            #{drop.rank}
                          </span>
                        )}
                        <h3 className="font-display text-xl sm:text-[22px] font-black text-[#090a08] text-center leading-tight tracking-tight px-5 [text-wrap:balance]">
                          {headingText}
                        </h3>
                        <button
                          type="button"
                          onClick={() => {
                            setReportReason("harassment");
                            setReportingDrop(drop);
                          }}
                          className="absolute top-3 right-3 w-7 h-7 rounded-full grid place-items-center text-black/50 hover:text-black hover:bg-black/10 transition"
                          aria-label="Report message"
                          title="Report"
                        >
                          <Flag className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Crisp White Message Body */}
                      <div className="bg-white px-6 sm:px-8 py-8 sm:py-10 min-h-[156px] flex items-center justify-center">
                        <p className="font-display text-xl sm:text-[23px] font-extrabold text-[#0c0d0a] text-center leading-[1.3] whitespace-pre-wrap break-words">
                          {drop.body}
                        </p>
                      </div>
                    </div>

                    {/* Caption Reply Bar */}
                    <button
                      type="button"
                      onClick={() => void toggleReplies(drop.id)}
                      className="w-full rounded-xl bg-card hover:bg-secondary px-4 py-2.5 text-center border border-border transition shadow-sm"
                    >
                      {previewReply ? (
                        <span className="text-[14px] font-medium text-foreground leading-snug line-clamp-2">
                          {previewReply}
                        </span>
                      ) : (
                        <span className="text-[13px] font-medium text-muted-foreground">
                          tap to reply anonymously
                        </span>
                      )}
                    </button>

                    {/* Minimal Rating & Action Strip */}
                    <div className="flex items-center justify-between gap-2 px-1">
                      <div className="flex items-center gap-1.5">
                        {ANONYMOUS_RATINGS.map((r) => {
                          const Icon = RATING_ICON[r.key];
                          const count = drop.counts[r.key] || 0;
                          const active = drop.myRating === r.key;
                          return (
                            <button
                              key={r.key}
                              type="button"
                              onClick={() => void handleRate(drop, r.key)}
                              title={r.label}
                              aria-label={`${r.label} (${count})`}
                              aria-pressed={active}
                              className={`min-h-[36px] px-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1 transition ${
                                active
                                  ? "bg-snap text-snap-foreground"
                                  : "bg-secondary text-foreground/80 hover:bg-secondary/70 border border-border/50"
                              }`}
                            >
                              <Icon className={`w-3.5 h-3.5 ${active ? "text-snap-foreground" : r.accentClass}`} />
                              <span className="tabular-nums">{count}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void toggleReplies(drop.id)}
                          className="min-h-[36px] px-2.5 rounded-full bg-secondary hover:bg-secondary/70 text-foreground/80 border border-border/50 text-xs font-bold inline-flex items-center gap-1 transition"
                          aria-label="Replies"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span className="tabular-nums">{drop.replyCount}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareDrop(drop)}
                          className="w-9 h-9 rounded-full bg-secondary hover:bg-secondary/70 text-foreground/80 border border-border/50 grid place-items-center transition"
                          aria-label="Share"
                          title="Copy link"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Expanded Anonymous Replies */}
                    <AnimatePresence initial={false}>
                      {repliesOpen && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          className="overflow-hidden"
                        >
                          <div className="rounded-2xl bg-card border border-border p-3.5 space-y-3 shadow-sm">
                            {loadingRepliesId === drop.id ? (
                              <div className="text-xs text-muted-foreground text-center py-2">Loading…</div>
                            ) : replies.length === 0 ? (
                              <div className="text-xs text-muted-foreground text-center py-1">
                                No replies yet
                              </div>
                            ) : (
                              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                                {replies.map((rep) => (
                                  <div
                                    key={rep.id}
                                    className="rounded-xl bg-secondary px-3 py-2 text-xs text-foreground leading-relaxed"
                                  >
                                    {rep.content}
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={replyDraft}
                                onChange={(e) => setReplyDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && !e.shiftKey) {
                                    e.preventDefault();
                                    void handleSendReply(drop.id);
                                  }
                                }}
                                maxLength={260}
                                placeholder="Reply anonymously…"
                                className="flex-1 min-h-[40px] rounded-full bg-secondary border border-border/60 px-4 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-snap/70"
                              />
                              <button
                                type="button"
                                disabled={sendingReply || !replyDraft.trim()}
                                onClick={() => void handleSendReply(drop.id)}
                                className="w-10 h-10 rounded-full bg-gradient-to-r from-[#a3e635] to-[#4ade80] disabled:opacity-40 text-[#090a08] grid place-items-center shrink-0"
                                aria-label="Send reply"
                              >
                                <Send className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </div>
        )}

        {/* Minimal Footer Wordmark */}
        <footer className="pt-8 pb-4 text-center space-y-0.5 select-none">
          <div className="font-display text-2xl font-black italic tracking-tight text-foreground">
            FLICK
          </div>
          <div className="text-xs font-medium text-muted-foreground">anonymous q&amp;a</div>
        </footer>
      </div>

      {/* NGL-Style Sticker Composer Modal */}
      <AnimatePresence>
        {composerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setComposerOpen(false)}
            className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.form
              onSubmit={handleSubmit}
              initial={{ scale: 0.94, opacity: 0, y: 16 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.94, opacity: 0, y: 16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[420px] space-y-4"
            >
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {ANONYMOUS_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCategory(cat.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition ${
                        category === cat.id
                          ? "bg-white text-black"
                          : "bg-white/10 text-white/75 hover:text-white"
                      }`}
                    >
                      {SHORT_LABELS[cat.id]}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setComposerOpen(false)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white grid place-items-center shrink-0 ml-2"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Editable Sticker Card */}
              <div className="rounded-[28px] overflow-hidden shadow-2xl border border-white/[0.08]">
                <div
                  className={`bg-gradient-to-r ${CARD_GRADIENTS[category]} px-6 py-5 text-center`}
                >
                  {editingPrompt ? (
                    <input
                      type="text"
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      onBlur={() => setEditingPrompt(false)}
                      autoFocus
                      maxLength={64}
                      placeholder={DEFAULT_PROMPTS[category]}
                      className="w-full bg-transparent text-center font-display text-xl font-black text-[#090a08] placeholder:text-black/45 focus:outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingPrompt(true)}
                      className="font-display text-xl sm:text-2xl font-black text-[#090a08] leading-tight tracking-tight w-full text-center"
                      title="Tap to edit prompt"
                    >
                      {activePrompt}
                    </button>
                  )}
                </div>
                <div className="bg-white p-5 sm:p-6">
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={4}
                    maxLength={280}
                    autoFocus={!editingPrompt}
                    placeholder="type something anonymous…"
                    className="w-full bg-transparent font-display text-xl font-extrabold text-[#0c0d0a] placeholder:text-black/30 text-center resize-none focus:outline-none leading-snug"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || body.trim().length < 2}
                className="w-full min-h-[52px] rounded-full bg-snap hover:brightness-105 disabled:opacity-40 text-snap-foreground font-display text-base font-black transition shadow-xl shadow-snap/20"
              >
                {submitting ? "Sending…" : "Send!"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Minimal Report Modal */}
      <AnimatePresence>
        {reportingDrop && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setReportingDrop(null)}
            className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-3xl bg-card border border-border p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-foreground">Report</h3>
                <button
                  type="button"
                  onClick={() => setReportingDrop(null)}
                  className="text-muted-foreground hover:text-foreground"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1.5">
                {[
                  { id: "harassment", label: "Harassment" },
                  { id: "doxxing", label: "Personal info" },
                  { id: "threats", label: "Threats" },
                  { id: "spam", label: "Spam" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReportReason(opt.id)}
                    className={`w-full min-h-[40px] px-4 rounded-full text-xs font-bold transition text-left ${
                      reportReason === opt.id
                        ? "bg-foreground text-background"
                        : "bg-secondary text-foreground/80 hover:bg-secondary/70"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={submittingReport}
                onClick={() => void handleSubmitReport()}
                className="w-full min-h-[44px] rounded-full bg-snap disabled:opacity-40 text-snap-foreground text-xs font-black"
              >
                {submittingReport ? "Sending…" : "Submit"}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
