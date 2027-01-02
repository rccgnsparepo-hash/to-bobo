import { useEffect, useState } from "react";
import {
  Bookmark,
  Check,
  EyeOff,
  Flag,
  Heart,
  MoreVertical,
  Play,
  Share2,
  Sparkles,
  ExternalLink,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { toast } from "sonner";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import { YouTubePlayerEmbed } from "./YouTubePlayerEmbed";
import {
  recordCategoryFeedback,
  recordHideCreator,
  recordNotInterested,
  recordVideoLike,
  recordVideoSave,
} from "@/lib/discover/recommendationEngine";

interface VideoCardProps {
  item: DiscoverVideoItem;
  recommendationReason?: string;
  isLiked?: boolean;
  isSaved?: boolean;
  onOpenPlayer?: (item: DiscoverVideoItem) => void;
  onShare?: (item: DiscoverVideoItem) => void;
  onReport?: (item: DiscoverVideoItem) => void;
  onRemoveItem?: (id: string) => void;
}

export function DiscoverVideoCard({
  item,
  recommendationReason,
  isLiked = false,
  isSaved = false,
  onOpenPlayer,
  onShare,
  onReport,
  onRemoveItem,
}: VideoCardProps) {
  const [inlinePlay, setInlinePlay] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [liked, setLiked] = useState(isLiked);
  const [saved, setSaved] = useState(isSaved);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setLiked(isLiked);
  }, [isLiked]);

  useEffect(() => {
    setSaved(isSaved);
  }, [isSaved]);

  const formatViews = (num: number) => {
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(0)}K`;
    return String(num);
  };

  const getRelativeTime = (ms: number) => {
    const diffHours = Math.max(1, Math.floor((Date.now() - ms) / (1000 * 3600)));
    if (diffHours < 24) return `${diffHours}h ago`;
    const days = Math.floor(diffHours / 24);
    if (days < 30) return `${days}d ago`;
    return `${Math.floor(days / 30)}mo ago`;
  };

  const handleToggleLike = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !liked;
    setLiked(next);
    recordVideoLike(item.videoId, item.category, item.creator.id, next);
    toast.success(next ? "Liked! We'll show more like this" : "Unliked");
  };

  const handleToggleSave = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !saved;
    setSaved(next);
    recordVideoSave(item.videoId, item.category, item.creator.id, next, item);
    toast.success(next ? "Saved to your Discover Watchlist" : "Removed from Watchlist");
  };

  const handleShowMore = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    recordCategoryFeedback(item.category, "more");
    toast.success(`We'll show more ${item.category} videos`);
  };

  const handleNotInterested = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    recordNotInterested(item.videoId, item.category);
    onRemoveItem?.(item.id);
    toast("We'll show fewer videos like this");
  };

  const handleHideCreator = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    recordHideCreator(item.creator.id);
    onRemoveItem?.(item.id);
    toast(`Hidden ${item.creator.name} from your recommendations`);
  };

  const initial = (item.creator.name || "C")[0]?.toUpperCase() || "C";
  const showViews = item.statsAvailable !== false && item.views > 0;

  return (
    <div className="group relative flex flex-col rounded-3xl overflow-hidden bg-card border border-border/60 hover:border-border transition-all duration-300 shadow-sm hover:shadow-md">
      {/* 1. Media Preview Area */}
      <div className="relative w-full aspect-video bg-black/40 overflow-hidden">
        {inlinePlay ? (
          <YouTubePlayerEmbed item={item} autoPlay />
        ) : (
          <div
            onClick={() => {
              if (onOpenPlayer) {
                onOpenPlayer(item);
              } else {
                setInlinePlay(true);
              }
            }}
            className="relative w-full h-full cursor-pointer group/thumb"
          >
            <img
              src={item.posterLargeUrl || item.posterUrl}
              alt={item.title}
              loading="lazy"
              className="w-full h-full object-cover transition-transform duration-500 group-hover/thumb:scale-105"
              onError={(e) => {
                const img = e.currentTarget;
                img.src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
              }}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20 group-hover/thumb:from-black/60 transition-opacity" />

            {/* Play Button Overlay */}
            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/thumb:opacity-100 transition-opacity">
              <div className="w-12 h-12 rounded-full bg-white/90 text-black flex items-center justify-center shadow-xl hover:scale-110 transition-transform">
                <Play className="w-5 h-5 fill-current translate-x-[1px]" />
              </div>
            </div>

            {/* Category / Short Tag */}
            <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-[10.5px] font-semibold text-white/95 border border-white/10">
                {item.category}
              </span>
              {item.isShort && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#ff0033] text-[9.5px] font-bold text-white uppercase tracking-wider">
                  Clips
                </span>
              )}
            </div>

            {/* Duration Tag */}
            <div className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/85 backdrop-blur-sm text-[11px] font-mono font-bold text-white tracking-wide">
              {item.durationFormatted}
            </div>

            {/* Source Label Attribution */}
            <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1 text-[10px] text-white/80 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#ff0033]" />
              <span>{item.sourceLabel}</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. Metadata & Interaction Footer */}
      <div className="p-3.5 sm:p-4 flex flex-col flex-1 justify-between gap-3">
        <div className="space-y-2">
          {/* Algorithm Explanation Tag */}
          {recommendationReason && (
            <div className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-snap tracking-tight">
              <Sparkles className="w-3 h-3" />
              <span>{recommendationReason}</span>
            </div>
          )}

          {/* Title */}
          <h3
            onClick={() => (onOpenPlayer ? onOpenPlayer(item) : setInlinePlay(true))}
            className="text-[14.5px] font-bold leading-snug line-clamp-2 text-foreground group-hover:text-snap transition-colors cursor-pointer"
            title={item.title}
          >
            {item.title}
          </h3>
        </div>

        {/* Creator Info & Action Icons */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/40 text-xs">
          {/* Creator Pill */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {item.creator.avatarUrl && !avatarFailed ? (
              <img
                src={item.creator.avatarUrl}
                alt={item.creator.name}
                className="w-7 h-7 rounded-full object-cover shrink-0 ring-1 ring-border"
                onError={() => setAvatarFailed(true)}
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-secondary ring-1 ring-border shrink-0 grid place-items-center text-[11px] font-bold text-foreground">
                {initial}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-foreground truncate flex items-center gap-1">
                <span className="truncate">{item.creator.name}</span>
                {item.creator.verified && (
                  <span className="w-3 h-3 rounded-full bg-snap text-snap-foreground text-[8px] font-bold grid place-items-center shrink-0">
                    ✓
                  </span>
                )}
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {showViews ? `${formatViews(item.views)} views · ` : ""}
                {getRelativeTime(item.createdAtMs)}
              </div>
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleLike}
              aria-label={liked ? "Unlike" : "Like"}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${
                liked
                  ? "text-rose-500 bg-rose-500/10"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${liked ? "fill-rose-500" : ""}`} />
            </button>

            <button
              type="button"
              onClick={handleToggleSave}
              aria-label={saved ? "Remove from watchlist" : "Save video"}
              className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${
                saved
                  ? "text-snap bg-snap/15"
                  : "text-muted-foreground hover:text-foreground hover:bg-secondary"
              }`}
            >
              <Bookmark className={`w-3.5 h-3.5 ${saved ? "fill-current" : ""}`} />
            </button>

            {onShare && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onShare(item);
                }}
                aria-label="Share to Flick chats"
                className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
              </button>
            )}

            {/* More Menu Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen((v) => !v);
                }}
                aria-label="More options"
                className="w-7 h-7 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
              >
                <MoreVertical className="w-3.5 h-3.5" />
              </button>

              {menuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen(false);
                    }}
                  />
                  <div className="absolute right-0 bottom-full mb-1 z-40 w-48 rounded-2xl bg-card border border-border shadow-xl p-1.5 space-y-0.5 text-xs animate-in fade-in zoom-in-95">
                    <button
                      type="button"
                      onClick={handleShowMore}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Show more like this</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleNotInterested}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <ThumbsDown className="w-3.5 h-3.5" />
                      <span>Not interested</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleHideCreator}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Hide creator</span>
                    </button>
                    <a
                      href={item.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-muted-foreground hover:text-foreground hover:bg-secondary transition"
                      onClick={() => setMenuOpen(false)}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Watch on YouTube</span>
                    </a>
                    {onReport && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpen(false);
                          onReport(item);
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>Report video</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
