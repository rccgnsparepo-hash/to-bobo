import { useState } from "react";
import { Play, Sparkles, Volume2, VolumeX, Share2, Bookmark } from "lucide-react";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import { YouTubePlayerEmbed } from "./YouTubePlayerEmbed";

interface HeroFeaturedProps {
  item: DiscoverVideoItem;
  onShare?: (item: DiscoverVideoItem) => void;
  onOpenPlayer?: (item: DiscoverVideoItem) => void;
}

export function DiscoverHeroFeatured({
  item,
  onShare,
  onOpenPlayer,
}: HeroFeaturedProps) {
  const [playing, setPlaying] = useState(false);

  return (
    <div className="relative w-full rounded-3xl overflow-hidden border border-border/80 bg-black text-white shadow-xl">
      {/* Background Ambient Glow */}
      <div
        className="absolute inset-0 bg-cover bg-center opacity-30 blur-3xl scale-125 pointer-events-none"
        style={{ backgroundImage: `url("${item.posterLargeUrl || item.posterUrl}")` }}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/50 to-black/30 pointer-events-none" />

      {playing ? (
        <div className="relative z-10 w-full aspect-video">
          <YouTubePlayerEmbed item={item} autoPlay />
        </div>
      ) : (
        <div className="relative z-10 p-5 sm:p-8 flex flex-col md:flex-row items-center gap-6">
          {/* Thumbnail / Play Affordance */}
          <div
            onClick={() => {
              if (onOpenPlayer) onOpenPlayer(item);
              else setPlaying(true);
            }}
            className="relative w-full md:w-1/2 aspect-video rounded-2xl overflow-hidden cursor-pointer group shadow-2xl ring-1 ring-white/20"
          >
            <img
              src={item.posterLargeUrl || item.posterUrl}
              alt={item.title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
            <div className="absolute inset-0 bg-black/30 group-hover:bg-black/15 transition-colors" />

            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-14 h-14 rounded-full bg-white/95 text-black flex items-center justify-center shadow-2xl group-hover:scale-110 group-hover:bg-[#ff0033] group-hover:text-white transition-all duration-300">
                <Play className="w-6 h-6 fill-current translate-x-[2px]" />
              </div>
            </div>

            <div className="absolute bottom-3 right-3 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-md text-xs font-mono font-bold text-white">
              {item.durationFormatted}
            </div>

            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md text-[11px] font-semibold text-white/90 border border-white/15 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#ff0033]" />
              <span>Official YouTube</span>
            </div>
          </div>

          {/* Details & Action Hero Column */}
          <div className="w-full md:w-1/2 space-y-4">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-snap text-snap-foreground text-[11px] font-bold tracking-wider uppercase shadow-sm">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Featured Discovery</span>
            </div>

            <h2
              onClick={() => {
                if (onOpenPlayer) onOpenPlayer(item);
                else setPlaying(true);
              }}
              className="text-xl sm:text-2xl font-display font-extrabold text-white leading-tight hover:text-snap transition cursor-pointer line-clamp-3"
            >
              {item.title}
            </h2>

            <p className="text-xs sm:text-sm text-zinc-300 line-clamp-2 leading-relaxed">
              {item.caption}
            </p>

            {/* Creator Row */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/15">
              <div className="flex items-center gap-2.5 min-w-0">
                {item.creator.avatarUrl ? (
                  <img
                    src={item.creator.avatarUrl}
                    alt={item.creator.name}
                    className="w-9 h-9 rounded-full object-cover ring-2 ring-white/20 shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-white/15 ring-2 ring-white/20 grid place-items-center text-sm font-bold text-white shrink-0">
                    {(item.creator.name || "C")[0]?.toUpperCase() || "C"}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate flex items-center gap-1">
                    <span>{item.creator.name}</span>
                    {item.creator.verified && (
                      <span className="w-3.5 h-3.5 rounded-full bg-snap text-snap-foreground text-[9px] font-bold grid place-items-center">
                        ✓
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-zinc-400 truncate">
                    {item.creator.handle} · {item.category}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenPlayer) onOpenPlayer(item);
                    else setPlaying(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-black text-xs font-bold hover:bg-zinc-200 transition shadow-lg cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play</span>
                </button>

                {onShare && (
                  <button
                    type="button"
                    onClick={() => onShare(item)}
                    aria-label="Share video"
                    className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition border border-white/10 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
