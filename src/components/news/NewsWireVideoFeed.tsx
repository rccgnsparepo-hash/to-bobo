import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BellRing,
  Bookmark,
  EyeOff,
  Flag,
  Heart,
  MessageCircle,
  Pause,
  Play,
  RefreshCw,
  Share2,
  UserPlus,
  Volume2,
  VolumeX,
  WifiLow,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { useAppPrefs } from "@/lib/appPrefs";
import { useAuth } from "@/lib/auth";
import {
  VIDEO_DISCOVERY_CATEGORIES,
  fetchNewsWireVideos,
  loadVideoSignals,
  rankNewsWireVideos,
  saveVideoSignals,
  type NewsWireVideoItem,
  type VideoDiscoveryCategory,
  type VideoUserSignals,
} from "@/lib/newsWireVideos";
import { triggerNewsWireAlert } from "@/lib/newsWireAlerts";

interface VideoCardProps {
  item: NewsWireVideoItem;
  isActive: boolean;
  shouldPreload: boolean;
  muted: boolean;
  dataSaving: boolean;
  liked: boolean;
  saved: boolean;
  following: boolean;
  onToggleMute: () => void;
  onToggleLike: (item: NewsWireVideoItem) => void;
  onToggleSave: (item: NewsWireVideoItem) => void;
  onShare: (item: NewsWireVideoItem) => void;
  onHide: (item: NewsWireVideoItem) => void;
  onReport: (item: NewsWireVideoItem) => void;
  onFollow: (item: NewsWireVideoItem) => void;
  onAlert: (item: NewsWireVideoItem) => void;
}

function NewsWireVideoCard({
  item,
  isActive,
  shouldPreload,
  muted,
  dataSaving,
  liked,
  saved,
  following,
  onToggleMute,
  onToggleLike,
  onToggleSave,
  onShare,
  onHide,
  onReport,
  onFollow,
  onAlert,
}: VideoCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [embedStarted, setEmbedStarted] = useState(!dataSaving);

  const relativeTime = useMemo(() => {
    const diffMin = Math.max(1, Math.floor((Date.now() - item.createdAtMs) / 60000));
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return `${Math.floor(diffHr / 24)}d ago`;
  }, [item.createdAtMs]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || item.mediaKind !== "direct") return;
    if (isActive && !paused && !failed) {
      el.play().catch(() => {
        // Mobile autoplay may require explicit mute/tap
      });
    } else {
      el.pause();
    }
  }, [isActive, paused, failed, item.mediaKind]);

  const handleTapVideo = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      setPaused(false);
      el.play().catch(() => {});
    } else {
      setPaused(true);
      el.pause();
    }
  };

  const handleRetry = () => {
    setFailed(false);
    setPaused(false);
    const el = videoRef.current;
    if (el) {
      el.load();
      el.play().catch(() => {});
    }
  };

  return (
    <article
      data-video-id={item.id}
      className="relative h-[calc(100dvh-195px)] min-h-[460px] max-h-[820px] w-full snap-start snap-always overflow-hidden rounded-3xl bg-black border border-white/10 shadow-2xl"
    >
      {/* Video layer */}
      {item.mediaKind === "youtube_embed" ? (
        isActive && embedStarted ? (
          <iframe
            src={`${item.videoUrl}${item.videoUrl.includes("?") ? "&" : "?"}autoplay=0&mute=${muted ? 1 : 0}`}
            title={item.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            className="h-full w-full border-0 bg-black"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEmbedStarted(true)}
            className="relative h-full w-full bg-zinc-950 flex items-center justify-center cursor-pointer group"
            aria-label={`Play ${item.title}`}
          >
            {item.posterUrl && (
              <img
                src={item.posterUrl}
                alt={item.title}
                className="h-full w-full object-cover opacity-85 group-hover:opacity-100 transition"
                loading="lazy"
              />
            )}
            <span className="absolute w-16 h-16 rounded-full bg-black/70 backdrop-blur-md grid place-items-center text-white ring-1 ring-white/25 group-hover:scale-105 transition">
              <Play className="w-7 h-7 fill-white translate-x-0.5" />
            </span>
          </button>
        )
      ) : item.mediaKind === "direct" && !failed ? (
        <video
          ref={videoRef}
          src={item.videoUrl}
          poster={item.posterUrl ?? undefined}
          muted={muted}
          loop
          playsInline
          preload={isActive ? "auto" : shouldPreload && !dataSaving ? "metadata" : "none"}
          onClick={handleTapVideo}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
          }}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover cursor-pointer"
        />
      ) : (
        <div className="h-full w-full flex flex-col items-center justify-center bg-zinc-950 text-zinc-300 px-6 text-center gap-3">
          <Play className="w-10 h-10 text-[#C5E863]/80" />
          <p className="text-sm font-semibold">Playback paused</p>
          <p className="text-xs text-zinc-500 max-w-xs">
            This video couldn&apos;t load right now. Tap retry or continue swiping.
          </p>
          <button
            type="button"
            onClick={handleRetry}
            className="px-4 py-2 rounded-xl bg-[#C5E863] text-black text-xs font-bold cursor-pointer hover:opacity-90"
          >
            Retry playback
          </button>
        </div>
      )}

      {/* Subtle pause glyph overlay */}
      {paused && !failed && (
        <button
          type="button"
          onClick={handleTapVideo}
          aria-label="Resume video"
          className="absolute inset-0 flex items-center justify-center bg-black/25 cursor-pointer"
        >
          <span className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-md grid place-items-center text-white ring-1 ring-white/20">
            <Play className="w-7 h-7 fill-white translate-x-0.5" />
          </span>
        </button>
      )}

      {/* Bottom readability scrim */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

      {/* Top attribution + mute bar */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-black/55 backdrop-blur-md px-3 py-1 text-[10px] font-semibold text-white ring-1 ring-white/15">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              item.origin === "flick_creator" ? "bg-[#C5E863]" : "bg-sky-400"
            }`}
          />
          <span>{item.origin === "flick_creator" ? "Flick Creator" : item.sourceLabel}</span>
          <span className="text-white/50">·</span>
          <span className="text-white/80">{item.category}</span>
          <span className="text-white/50">·</span>
          <span className="text-white/70">{relativeTime}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTapVideo}
            aria-label={paused ? "Play" : "Pause"}
            className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-md text-white grid place-items-center ring-1 ring-white/15 cursor-pointer hover:bg-black/75"
          >
            {paused ? <Play className="w-3.5 h-3.5 fill-white" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
            className="w-8 h-8 rounded-full bg-black/55 backdrop-blur-md text-white grid place-items-center ring-1 ring-white/15 cursor-pointer hover:bg-black/75"
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Right vertical action rail */}
      <div className="absolute right-3 bottom-16 flex flex-col items-center gap-3.5 z-10 text-white">
        <button
          type="button"
          onClick={() => onToggleLike(item)}
          className="flex flex-col items-center gap-0.5 cursor-pointer group"
          aria-label="Like video"
        >
          <span className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md grid place-items-center ring-1 ring-white/15 group-hover:scale-105 transition">
            <Heart className={`w-5 h-5 ${liked ? "fill-rose-500 text-rose-500" : ""}`} />
          </span>
          <span className="text-[10px] font-semibold tabular-nums">
            {item.likes + (liked ? 1 : 0)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => toast.info("Comments open on the full post thread.")}
          className="flex flex-col items-center gap-0.5 cursor-pointer group"
          aria-label="Comments"
        >
          <span className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md grid place-items-center ring-1 ring-white/15 group-hover:scale-105 transition">
            <MessageCircle className="w-5 h-5" />
          </span>
          <span className="text-[10px] font-semibold tabular-nums">{item.comments}</span>
        </button>

        <button
          type="button"
          onClick={() => onToggleSave(item)}
          className="flex flex-col items-center gap-0.5 cursor-pointer group"
          aria-label="Save video"
        >
          <span className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md grid place-items-center ring-1 ring-white/15 group-hover:scale-105 transition">
            <Bookmark className={`w-5 h-5 ${saved ? "fill-[#C5E863] text-[#C5E863]" : ""}`} />
          </span>
          <span className="text-[10px] font-semibold">Save</span>
        </button>

        <button
          type="button"
          onClick={() => onShare(item)}
          className="flex flex-col items-center gap-0.5 cursor-pointer group"
          aria-label="Share video"
        >
          <span className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-md grid place-items-center ring-1 ring-white/15 group-hover:scale-105 transition">
            <Share2 className="w-5 h-5" />
          </span>
          <span className="text-[10px] font-semibold">Share</span>
        </button>

        <button
          type="button"
          onClick={() => onAlert(item)}
          className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-md grid place-items-center ring-1 ring-white/15 cursor-pointer hover:bg-[#C5E863] hover:text-black transition"
          title="Notify about this update"
          aria-label="Send News Wire alert"
        >
          <BellRing className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-1 pt-0.5">
          <button
            type="button"
            onClick={() => onHide(item)}
            title="Not interested"
            aria-label="Hide video"
            className="w-7 h-7 rounded-full bg-black/45 grid place-items-center text-white/75 hover:text-white cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onReport(item)}
            title="Report video"
            aria-label="Report video"
            className="w-7 h-7 rounded-full bg-black/45 grid place-items-center text-white/75 hover:text-rose-400 cursor-pointer"
          >
            <Flag className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom creator & caption */}
      <div className="absolute bottom-5 left-4 right-16 z-10 text-white space-y-2">
        <div className="flex items-center gap-2.5">
          {item.creatorId ? (
            <Link
              to={`/u/${encodeURIComponent(item.creatorHandle)}`}
              className="flex items-center gap-2 min-w-0 hover:opacity-90"
            >
              <Avatar url={item.creatorAvatarUrl} name={item.creatorName} size={34} />
              <div className="min-w-0">
                <div className="text-sm font-bold leading-tight truncate">{item.creatorName}</div>
                <div className="text-[11px] text-white/70 truncate">@{item.creatorHandle}</div>
              </div>
            </Link>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <Avatar url={item.creatorAvatarUrl} name={item.creatorName} size={34} />
              <div className="min-w-0">
                <div className="text-sm font-bold leading-tight truncate">{item.creatorName}</div>
                <div className="text-[11px] text-white/70 truncate">
                  {item.licenseNote || item.sourceLabel}
                </div>
              </div>
            </div>
          )}

          {item.creatorId && (
            <button
              type="button"
              onClick={() => onFollow(item)}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold transition cursor-pointer shrink-0 ${
                following
                  ? "bg-white/20 text-white"
                  : "bg-[#C5E863] text-black hover:opacity-90"
              }`}
            >
              <UserPlus className="w-3 h-3" />
              <span>{following ? "Following" : "Follow"}</span>
            </button>
          )}
        </div>

        <p className="text-xs sm:text-sm leading-snug text-white/95 line-clamp-2 font-medium">
          {item.caption}
        </p>

        {item.externalUrl && (
          <a
            href={item.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-[#C5E863] hover:underline"
          >
            <span>Source: {item.sourceLabel}</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      {/* Slim playback progress bar */}
      {item.mediaKind === "direct" && (
        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15 z-20">
          <div
            className="h-full bg-[#C5E863] transition-[width] duration-150"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      )}
    </article>
  );
}

export function NewsWireVideoFeed() {
  const { user } = useAuth();
  const { prefs, update } = useAppPrefs();
  const [category, setCategory] = useState<VideoDiscoveryCategory>("For You");
  const [allVideos, setAllVideos] = useState<NewsWireVideoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [muted, setMuted] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [signals, setSignals] = useState<VideoUserSignals>(() => loadVideoSignals());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const loadVideos = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      else setLoading(true);
      try {
        const list = await fetchNewsWireVideos(30, manual);
        setAllVideos(list);
        if (list.length > 0 && !activeId) {
          setActiveId(list[0].id);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeId],
  );

  useEffect(() => {
    void loadVideos(false);
    // Load local following cache if available
    if (user?.id) {
      try {
        const raw = localStorage.getItem(`flick:flicking:${user.id}`);
        const ids = raw ? (JSON.parse(raw) as string[]) : [];
        setSignals(loadVideoSignals(ids));
      } catch {
        setSignals(loadVideoSignals());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const ranked = useMemo(
    () => rankNewsWireVideos(allVideos, category, signals),
    [allVideos, category, signals],
  );

  useEffect(() => {
    const root = containerRef.current;
    if (!root || ranked.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const vid = entry.target.getAttribute("data-video-id");
            if (vid) {
              setActiveId(vid);
              setSignals((prev) => {
                if (prev.watchedIds.has(vid)) return prev;
                const next: VideoUserSignals = {
                  ...prev,
                  watchedIds: new Set(prev.watchedIds).add(vid),
                };
                saveVideoSignals(next);
                return next;
              });
            }
          }
        }
      },
      { root, threshold: [0.6] },
    );

    const nodes = root.querySelectorAll("article[data-video-id]");
    nodes.forEach((n) => observer.observe(n));
    return () => observer.disconnect();
  }, [ranked]);

  const mutateSignals = (updater: (prev: VideoUserSignals) => VideoUserSignals) => {
    setSignals((prev) => {
      const next = updater(prev);
      saveVideoSignals(next);
      return next;
    });
  };

  const handleToggleLike = (item: NewsWireVideoItem) => {
    mutateSignals((prev) => {
      const likedIds = new Set(prev.likedIds);
      const preferred = { ...prev.preferredCategories };
      if (likedIds.has(item.id)) {
        likedIds.delete(item.id);
      } else {
        likedIds.add(item.id);
        preferred[item.category] = (preferred[item.category] ?? 0) + 1;
      }
      return { ...prev, likedIds, preferredCategories: preferred };
    });
  };

  const handleToggleSave = (item: NewsWireVideoItem) => {
    mutateSignals((prev) => {
      const savedIds = new Set(prev.savedIds);
      if (savedIds.has(item.id)) {
        savedIds.delete(item.id);
        toast.info("Removed from saved videos");
      } else {
        savedIds.add(item.id);
        toast.success("Saved to your video collection");
      }
      return { ...prev, savedIds };
    });
  };

  const handleShare = async (item: NewsWireVideoItem) => {
    const shareUrl = item.externalUrl || `${window.location.origin}/news?tab=videos&video=${encodeURIComponent(item.id)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item.title, text: item.caption, url: shareUrl });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        toast.success("Video link copied");
      }
    } catch {
      /* user cancelled */
    }
  };

  const handleHide = (item: NewsWireVideoItem) => {
    mutateSignals((prev) => ({
      ...prev,
      hiddenIds: new Set(prev.hiddenIds).add(item.id),
    }));
    toast.info("We'll show fewer videos like this.");
  };

  const handleReport = (item: NewsWireVideoItem) => {
    mutateSignals((prev) => ({
      ...prev,
      reportedIds: new Set(prev.reportedIds).add(item.id),
    }));
    toast.success("Thanks — video reported and hidden.");
  };

  const handleFollow = (item: NewsWireVideoItem) => {
    if (!item.creatorId) return;
    mutateSignals((prev) => {
      const next = new Set(prev.followedCreatorIds);
      if (next.has(item.creatorId!)) {
        next.delete(item.creatorId!);
        toast.info(`Unfollowed ${item.creatorName}`);
      } else {
        next.add(item.creatorId!);
        toast.success(`Following ${item.creatorName}`);
      }
      return { ...prev, followedCreatorIds: next };
    });
  };

  const handleAlert = async (item: NewsWireVideoItem) => {
    const ok = await triggerNewsWireAlert({
      type: item.origin === "flick_creator" ? "creator_video" : "news_video",
      id: item.id,
      title: item.title,
      summary: item.caption,
      sourceLabel: item.sourceLabel,
      category: item.category,
      creatorId: item.creatorId ?? undefined,
      creatorName: item.creatorName,
    });
    if (ok) {
      toast.success("News Wire video alert triggered");
    } else {
      toast.info("Enable News Wire video alerts in Settings to receive these.");
    }
  };

  const activeIndex = ranked.findIndex((v) => v.id === activeId);

  return (
    <section className="space-y-3">
      {/* Category & controls bar */}
      <div className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          {VIDEO_DISCOVERY_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(cat);
                  setActiveId(null);
                  containerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
                  active
                    ? "bg-[#C5E863] text-black"
                    : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => update({ dataSavingMode: !prefs.dataSavingMode })}
          title={prefs.dataSavingMode ? "Data saver on" : "Data saver off"}
          className={`p-2 rounded-full border shrink-0 transition cursor-pointer ${
            prefs.dataSavingMode
              ? "bg-[#C5E863]/20 border-[#C5E863]/60 text-[#C5E863]"
              : "bg-secondary/60 border-border text-muted-foreground"
          }`}
        >
          <WifiLow className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => void loadVideos(true)}
          disabled={refreshing}
          aria-label="Refresh videos"
          className="p-2 rounded-full bg-secondary/60 border border-border text-foreground shrink-0 hover:bg-secondary transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* Vertical snap discovery feed */}
      {loading ? (
        <div className="h-[calc(100dvh-210px)] min-h-[460px] rounded-3xl bg-card border border-border animate-pulse" />
      ) : ranked.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card/50 p-10 text-center space-y-2">
          <p className="text-sm font-bold text-foreground">No videos in {category} yet</p>
          <p className="text-xs text-muted-foreground max-w-sm mx-auto">
            {category === "Following"
              ? "Follow creators to see their latest video updates right here."
              : "Try switching categories or refresh for newly published videos."}
          </p>
          <button
            type="button"
            onClick={() => setCategory("For You")}
            className="mt-2 px-4 py-2 rounded-xl bg-[#C5E863] text-black text-xs font-bold cursor-pointer"
          >
            Back to For You
          </button>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="mx-auto max-w-[460px] h-[calc(100dvh-190px)] min-h-[460px] max-h-[820px] overflow-y-auto snap-y snap-mandatory space-y-4 no-scrollbar pb-4"
        >
          {ranked.map((item, idx) => (
            <NewsWireVideoCard
              key={item.id}
              item={item}
              isActive={item.id === (activeId ?? ranked[0]?.id)}
              shouldPreload={activeIndex >= 0 && idx >= activeIndex && idx <= activeIndex + 1}
              muted={muted}
              dataSaving={Boolean(prefs.dataSavingMode)}
              liked={signals.likedIds.has(item.id)}
              saved={signals.savedIds.has(item.id)}
              following={Boolean(item.creatorId && signals.followedCreatorIds.has(item.creatorId))}
              onToggleMute={() => setMuted((m) => !m)}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
              onShare={handleShare}
              onHide={handleHide}
              onReport={handleReport}
              onFollow={handleFollow}
              onAlert={handleAlert}
            />
          ))}
        </div>
      )}
    </section>
  );
}
