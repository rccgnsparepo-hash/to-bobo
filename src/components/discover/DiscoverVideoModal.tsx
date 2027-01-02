import { useEffect, useState } from "react";
import {
  Bookmark,
  Check,
  ExternalLink,
  Flag,
  Heart,
  Play,
  Share2,
  ThumbsDown,
  UserPlus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import { YouTubePlayerEmbed } from "./YouTubePlayerEmbed";
import {
  loadDiscoverSignals,
  recordCategoryFeedback,
  recordNotInterested,
  recordVideoLike,
  recordVideoSave,
  recordVideoWatch,
  toggleFollowCreator,
} from "@/lib/discover/recommendationEngine";

interface DiscoverVideoModalProps {
  item: DiscoverVideoItem | null;
  relatedItems?: DiscoverVideoItem[];
  onClose: () => void;
  onSelectRelated?: (item: DiscoverVideoItem) => void;
  onShare?: (item: DiscoverVideoItem) => void;
  onReport?: (item: DiscoverVideoItem) => void;
}

function formatViews(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (num >= 1_000) return `${Math.round(num / 1_000)}K`;
  return String(num);
}

export function DiscoverVideoModal({
  item,
  relatedItems = [],
  onClose,
  onSelectRelated,
  onShare,
  onReport,
}: DiscoverVideoModalProps) {
  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [following, setFollowing] = useState(false);

  useEffect(() => {
    if (!item) return;
    const sig = loadDiscoverSignals();
    setLiked(sig.likedIds.includes(item.videoId));
    setSaved(sig.savedIds.includes(item.videoId));
    setFollowing(sig.followedCreatorIds.includes(item.creator.id));

    const startedAt = Date.now();
    return () => {
      const elapsedSec = (Date.now() - startedAt) / 1000;
      if (elapsedSec > 2) {
        recordVideoWatch(
          item.videoId,
          item.category,
          item.creator.id,
          elapsedSec,
          item.durationSec || 120,
          item,
        );
      }
    };
  }, [item]);

  if (!item) return null;

  const isNative = item.origin === "flick_native";
  const initial = (item.creator.name || "C")[0]?.toUpperCase() || "C";

  return (
    <div
      className="fixed inset-0 z-[1100] bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-3xl bg-card border border-border shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-3 max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Main Compliant Player & Details Column */}
        <div className="lg:col-span-2 flex flex-col min-h-0 overflow-y-auto no-scrollbar">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border/70 shrink-0">
            <div className="flex items-center gap-2 min-w-0 text-xs font-semibold text-muted-foreground">
              <span className="w-2 h-2 rounded-full bg-[#ff0033] shrink-0" />
              <span>{isNative ? "Flick Creator Video" : "YouTube"}</span>
              <span>·</span>
              <span className="truncate text-foreground">{item.category}</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="w-full bg-black shrink-0">
            <YouTubePlayerEmbed item={item} autoPlay className="rounded-none" />
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            <div className="space-y-2">
              <h2 className="text-lg sm:text-xl font-display font-bold text-foreground leading-snug">
                {item.title}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {item.statsAvailable !== false && item.views > 0 && (
                  <>
                    <span className="tabular-nums font-medium">
                      {formatViews(item.views)} views
                    </span>
                    <span>·</span>
                  </>
                )}
                <span>{new Date(item.createdAtMs).toLocaleDateString()}</span>
                {!isNative && (
                  <>
                    <span>·</span>
                    <a
                      href={item.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-foreground hover:text-snap font-medium transition"
                    >
                      Open on YouTube <ExternalLink className="w-3 h-3" />
                    </a>
                  </>
                )}
              </div>
            </div>

            {/* Creator row */}
            <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-y border-border/60">
              <div className="flex items-center gap-3 min-w-0">
                {item.creator.avatarUrl ? (
                  <img
                    src={item.creator.avatarUrl}
                    alt={item.creator.name}
                    className="w-10 h-10 rounded-full object-cover ring-1 ring-border shrink-0"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-secondary border border-border grid place-items-center text-sm font-bold text-foreground shrink-0">
                    {initial}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-foreground truncate">
                    {item.creator.name}
                  </div>
                  <div className="text-xs text-muted-foreground truncate">
                    {item.creator.handle}
                    {item.creator.subscriberCount ? ` · ${item.creator.subscriberCount}` : ""}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = toggleFollowCreator(item.creator.id);
                  setFollowing(next);
                  toast.success(
                    next
                      ? `Following ${item.creator.name} on Flick Discover`
                      : `Unfollowed ${item.creator.name}`,
                  );
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                  following
                    ? "bg-secondary text-foreground border border-border"
                    : "bg-snap text-snap-foreground hover:brightness-105"
                }`}
              >
                {following ? <Check className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>{following ? "Following" : "Follow"}</span>
              </button>
            </div>

            {/* Flick-local social actions (clearly separate from YouTube engagement) */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !liked;
                  setLiked(next);
                  recordVideoLike(item.videoId, item.category, item.creator.id, next);
                  toast.success(next ? "Liked on Flick" : "Removed like");
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                  liked
                    ? "bg-rose-500/15 border-rose-500/30 text-rose-500"
                    : "bg-secondary border-border/60 text-foreground hover:bg-secondary/80"
                }`}
              >
                <Heart className={`w-4 h-4 ${liked ? "fill-rose-500" : ""}`} />
                <span>{liked ? "Liked" : "Like"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !saved;
                  setSaved(next);
                  recordVideoSave(item.videoId, item.category, item.creator.id, next, item);
                  toast.success(next ? "Saved to Watchlist" : "Removed from Watchlist");
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                  saved
                    ? "bg-snap/15 border-snap/40 text-snap"
                    : "bg-secondary border-border/60 text-foreground hover:bg-secondary/80"
                }`}
              >
                <Bookmark className={`w-4 h-4 ${saved ? "fill-current" : ""}`} />
                <span>{saved ? "Saved" : "Save"}</span>
              </button>

              {onShare && (
                <button
                  type="button"
                  onClick={() => onShare(item)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border bg-secondary border-border/60 text-foreground hover:bg-secondary/80 transition cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share in Chat</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  recordCategoryFeedback(item.category, "less");
                  recordNotInterested(item.videoId, item.category);
                  toast("We'll show less content like this");
                  onClose();
                }}
                className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border bg-secondary border-border/60 text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <ThumbsDown className="w-3.5 h-3.5" />
                <span>Less like this</span>
              </button>

              {onReport && (
                <button
                  type="button"
                  onClick={() => onReport(item)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border bg-secondary border-border/60 text-muted-foreground hover:text-rose-500 transition cursor-pointer ml-auto"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Report</span>
                </button>
              )}
            </div>

            {item.caption && item.caption !== item.title && (
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed whitespace-pre-line">
                {item.caption}
              </p>
            )}
          </div>
        </div>

        {/* Related Queue Column */}
        <div className="border-t lg:border-t-0 lg:border-l border-border/70 p-4 overflow-y-auto no-scrollbar max-h-[38vh] lg:max-h-[92vh] space-y-3 bg-secondary/20">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Up Next in Discover
          </h3>
          <div className="space-y-2.5">
            {relatedItems
              .filter((r) => r.videoId !== item.videoId)
              .slice(0, 12)
              .map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => onSelectRelated?.(rel)}
                  className="w-full flex items-start gap-2.5 text-left p-1.5 rounded-2xl hover:bg-secondary/70 transition group cursor-pointer"
                >
                  <div className="relative w-28 aspect-video rounded-xl overflow-hidden bg-black shrink-0">
                    <img
                      src={rel.posterUrl}
                      alt={rel.title}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition"
                    />
                    <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[9.5px] font-mono text-white">
                      {rel.durationFormatted}
                    </div>
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 grid place-items-center transition">
                      <Play className="w-4 h-4 text-white fill-white opacity-0 group-hover:opacity-100 transition" />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-bold text-foreground line-clamp-2 leading-snug group-hover:text-snap transition">
                      {rel.title}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {rel.creator.name}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {rel.category} · {rel.sourceLabel}
                    </div>
                  </div>
                </button>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
