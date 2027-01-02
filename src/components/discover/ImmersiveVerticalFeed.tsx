import { useEffect, useRef, useState, useCallback } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  MessageCircle,
  Play,
  Pause,
  Share2,
  Volume2,
  VolumeX,
  Sparkles,
  UserPlus,
  Check,
} from "lucide-react";
import { toast } from "sonner";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import {
  loadDiscoverSignals,
  recordVideoLike,
  recordVideoSave,
  recordVideoWatch,
  toggleFollowCreator,
} from "@/lib/discover/recommendationEngine";

interface ImmersiveVerticalFeedProps {
  items: DiscoverVideoItem[];
  initialIndex?: number;
  onShare?: (item: DiscoverVideoItem) => void;
  onOpenComments?: (item: DiscoverVideoItem) => void;
  onClose?: () => void;
}

export function ImmersiveVerticalFeed({
  items,
  initialIndex = 0,
  onShare,
  onOpenComments,
  onClose,
}: ImmersiveVerticalFeedProps) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [likedIds, setLikedIds] = useState<string[]>(() => loadDiscoverSignals().likedIds);
  const [savedIds, setSavedIds] = useState<string[]>(() => loadDiscoverSignals().savedIds);
  const [followedIds, setFollowedIds] = useState<string[]>(
    () => loadDiscoverSignals().followedCreatorIds,
  );
  const [expandedCaption, setExpandedCaption] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const currentItem = items[activeIndex];

  useEffect(() => {
    const onUpdate = () => {
      const s = loadDiscoverSignals();
      setLikedIds([...s.likedIds]);
      setSavedIds([...s.savedIds]);
      setFollowedIds([...s.followedCreatorIds]);
    };
    window.addEventListener("flick:discover-signals-updated", onUpdate);
    return () => window.removeEventListener("flick:discover-signals-updated", onUpdate);
  }, []);

  // Watch signal tracking
  useEffect(() => {
    if (!currentItem) return;
    const startTime = Date.now();
    return () => {
      const elapsedSec = (Date.now() - startTime) / 1000;
      if (elapsedSec > 2) {
        recordVideoWatch(
          currentItem.videoId,
          currentItem.category,
          currentItem.creator.id,
          elapsedSec,
          currentItem.durationSec || 60,
          currentItem,
        );
      }
    };
  }, [currentItem]);

  // Scroll to initial index on mount
  useEffect(() => {
    if (initialIndex > 0 && itemRefs.current[initialIndex]) {
      itemRefs.current[initialIndex]?.scrollIntoView({ behavior: "instant" });
    }
  }, [initialIndex]);

  // Handle vertical scroll snapping with IntersectionObserver
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const index = Number(entry.target.getAttribute("data-index"));
            if (Number.isFinite(index)) {
              setActiveIndex(index);
              setExpandedCaption(false);
            }
          }
        });
      },
      { threshold: 0.6 },
    );

    itemRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [items]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.min(items.length - 1, activeIndex + 1);
        itemRefs.current[next]?.scrollIntoView({ behavior: "smooth" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = Math.max(0, activeIndex - 1);
        itemRefs.current[prev]?.scrollIntoView({ behavior: "smooth" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, items.length]);

  const handleToggleLike = (item: DiscoverVideoItem) => {
    const next = !likedIds.includes(item.videoId);
    setLikedIds((prev) =>
      next ? (prev.includes(item.videoId) ? prev : [...prev, item.videoId]) : prev.filter((id) => id !== item.videoId),
    );
    recordVideoLike(item.videoId, item.category, item.creator.id, next);
    toast.success(next ? "Liked!" : "Unliked");
  };

  const handleToggleSave = (item: DiscoverVideoItem) => {
    const next = !savedIds.includes(item.videoId);
    setSavedIds((prev) =>
      next ? (prev.includes(item.videoId) ? prev : [...prev, item.videoId]) : prev.filter((id) => id !== item.videoId),
    );
    recordVideoSave(item.videoId, item.category, item.creator.id, next, item);
    toast.success(next ? "Saved to Watchlist" : "Removed from Watchlist");
  };

  const handleToggleFollow = (creatorId: string, name: string) => {
    const nowFollowing = toggleFollowCreator(creatorId);
    setFollowedIds((prev) =>
      nowFollowing ? (prev.includes(creatorId) ? prev : [...prev, creatorId]) : prev.filter((id) => id !== creatorId),
    );
    toast.success(nowFollowing ? `Following ${name}` : `Unfollowed ${name}`);
  };

  return (
    <div className="relative w-full h-[calc(100vh-170px)] sm:h-[82vh] max-w-2xl mx-auto bg-black rounded-3xl overflow-hidden shadow-2xl border border-border/80 flex flex-col select-none">
      {/* Scrollable vertical snap feed */}
      <div
        ref={containerRef}
        className="w-full h-full overflow-y-scroll snap-y snap-mandatory no-scrollbar scroll-smooth"
      >
        {items.map((item, idx) => {
          const isActive = idx === activeIndex;
          const isNative = item.origin === "flick_native";
          const isLiked = likedIds.includes(item.videoId);
          const isSaved = savedIds.includes(item.videoId);
          const isFollowed = followedIds.includes(item.creator.id);

          // Only render active player iframe; offscreen items render static poster to save resources
          const videoSrc = isNative
            ? item.embedUrl
            : `https://www.youtube-nocookie.com/embed/${item.videoId}?enablejsapi=1&autoplay=1&modestbranding=1&rel=0&playsinline=1&origin=${encodeURIComponent(typeof window !== "undefined" ? window.location.origin : "https://itzflick.vercel.app")}`;

          return (
            <div
              key={item.id}
              ref={(el) => { itemRefs.current[idx] = el; }}
              data-index={idx}
              className="relative w-full h-full snap-start snap-always shrink-0 overflow-hidden bg-zinc-950 flex items-center justify-center"
            >
              {/* Split layout so native YouTube iframe controls are NEVER obscured */}
              <div className="w-full h-full flex flex-col bg-zinc-950">
                <div className="relative flex-1 min-h-0 bg-black flex items-center justify-center">
                  {isActive ? (
                    isNative ? (
                      <video
                        src={videoSrc}
                        autoPlay
                        controls
                        playsInline
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <iframe
                        src={videoSrc}
                        title={item.title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    )
                  ) : (
                    <div className="relative w-full h-full">
                      <img
                        src={item.posterLargeUrl || item.posterUrl}
                        alt={item.title}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <div className="w-12 h-12 rounded-full bg-white/30 backdrop-blur-md flex items-center justify-center text-white">
                          <Play className="w-5 h-5 fill-current translate-x-[1px]" />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Quick Next/Prev arrows pinned top-right */}
                  <div className="absolute right-3 top-3 flex flex-col gap-1.5 z-20 pointer-events-none">
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          itemRefs.current[idx - 1]?.scrollIntoView({ behavior: "smooth" })
                        }
                        className="pointer-events-auto w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85 transition cursor-pointer"
                        aria-label="Previous video"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                    )}
                    {idx < items.length - 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          itemRefs.current[idx + 1]?.scrollIntoView({ behavior: "smooth" })
                        }
                        className="pointer-events-auto w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85 transition cursor-pointer"
                        aria-label="Next video"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Unobstructed metadata + actions footer strip */}
                <div className="shrink-0 bg-zinc-950 border-t border-white/10 px-4 py-3 text-white flex items-end justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2.5">
                      {item.creator.avatarUrl ? (
                        <img
                          src={item.creator.avatarUrl}
                          alt={item.creator.name}
                          className="w-9 h-9 rounded-full object-cover ring-2 ring-white/25 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-white/15 ring-2 ring-white/25 grid place-items-center text-xs font-bold text-white shrink-0">
                          {(item.creator.name || "C")[0]?.toUpperCase() || "C"}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold truncate flex items-center gap-1">
                          <span className="truncate">{item.creator.name}</span>
                          {item.creator.verified && (
                            <span className="w-3.5 h-3.5 rounded-full bg-snap text-snap-foreground text-[9px] font-bold grid place-items-center shrink-0">
                              ✓
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {item.creator.handle}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleFollow(item.creator.id, item.creator.name)}
                        className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1 transition cursor-pointer shrink-0 ${
                          isFollowed
                            ? "bg-white/15 text-white hover:bg-white/25"
                            : "bg-snap text-snap-foreground hover:brightness-105"
                        }`}
                      >
                        {isFollowed ? <Check className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
                        <span>{isFollowed ? "Following" : "Follow"}</span>
                      </button>
                    </div>

                    <div className="space-y-0.5">
                      <h4 className="text-sm font-bold line-clamp-2 leading-snug">
                        {item.title}
                      </h4>
                      {item.caption && item.caption !== item.title && (
                        <p
                          onClick={() => setExpandedCaption((v) => !v)}
                          className={`text-xs text-zinc-400 cursor-pointer ${
                            expandedCaption ? "" : "line-clamp-1"
                          }`}
                        >
                          {item.caption}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded-full bg-white/15 text-white/95 font-medium">
                        {item.category}
                      </span>
                      <span className="text-zinc-500">·</span>
                      <span className="flex items-center gap-1 text-zinc-300 font-medium">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#ff0033]" />
                        <span>{isNative ? "Flick Original" : "Official YouTube"}</span>
                      </span>
                    </div>
                  </div>

                  {/* Right Action Cluster */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleLike(item)}
                      className="flex flex-col items-center gap-0.5 cursor-pointer"
                      aria-label={isLiked ? "Unlike" : "Like"}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition ${
                          isLiked ? "bg-rose-500 text-white" : "bg-white/10 text-white hover:bg-white/20"
                        }`}
                      >
                        <Heart className={`w-4.5 h-4.5 ${isLiked ? "fill-current" : ""}`} />
                      </div>
                      <span className="text-[10px] font-medium text-zinc-300">
                        {item.statsAvailable !== false && item.likes >= 1000
                          ? `${(item.likes / 1000).toFixed(0)}k`
                          : "Like"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSave(item)}
                      className="flex flex-col items-center gap-0.5 cursor-pointer"
                      aria-label={isSaved ? "Unsave" : "Save"}
                    >
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition ${
                          isSaved ? "bg-snap text-snap-foreground" : "bg-white/10 text-white hover:bg-white/20"
                        }`}
                      >
                        <Bookmark className={`w-4.5 h-4.5 ${isSaved ? "fill-current" : ""}`} />
                      </div>
                      <span className="text-[10px] font-medium text-zinc-300">Save</span>
                    </button>

                    {onOpenComments && (
                      <button
                        type="button"
                        onClick={() => onOpenComments(item)}
                        className="flex flex-col items-center gap-0.5 cursor-pointer"
                        aria-label="Discuss"
                      >
                        <div className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition">
                          <MessageCircle className="w-4.5 h-4.5" />
                        </div>
                        <span className="text-[10px] font-medium text-zinc-300">Discuss</span>
                      </button>
                    )}

                    {onShare && (
                      <button
                        type="button"
                        onClick={() => onShare(item)}
                        className="flex flex-col items-center gap-0.5 cursor-pointer"
                        aria-label="Share"
                      >
                        <div className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition">
                          <Share2 className="w-4.5 h-4.5" />
                        </div>
                        <span className="text-[10px] font-medium text-zinc-300">Share</span>
                      </button>
                    )}

                    {!isNative && (
                      <a
                        href={item.externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col items-center gap-0.5"
                        title="Watch on official YouTube"
                      >
                        <div className="w-10 h-10 rounded-full bg-white/10 hover:bg-[#ff0033] text-white flex items-center justify-center transition">
                          <ExternalLink className="w-4.5 h-4.5" />
                        </div>
                        <span className="text-[10px] font-medium text-zinc-300">YouTube</span>
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
