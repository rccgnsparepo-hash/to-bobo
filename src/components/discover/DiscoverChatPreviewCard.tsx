import { useState } from "react";
import { ExternalLink, Play, Sparkles, X } from "lucide-react";
import type { DiscoverSharePayload } from "@/lib/discover/discoverShare";
import { YouTubePlayerEmbed } from "./YouTubePlayerEmbed";
import type { DiscoverVideoItem } from "@/lib/discover/types";

interface ChatPreviewCardProps {
  payload: DiscoverSharePayload;
  isSender?: boolean;
}

export function DiscoverChatPreviewCard({
  payload,
  isSender = false,
}: ChatPreviewCardProps) {
  const [modalOpen, setModalOpen] = useState(false);

  const videoItem: DiscoverVideoItem = {
    id: payload.id || `yt_${payload.videoId}`,
    videoId: payload.videoId,
    title: payload.title,
    caption: payload.title,
    category: payload.category || "Entertainment",
    origin: payload.origin || "youtube",
    sourceLabel: payload.sourceLabel || "YouTube",
    embedUrl: `https://www.youtube.com/embed/${payload.videoId}?enablejsapi=1&origin=https://itzflick.vercel.app&modestbranding=1&rel=0&playsinline=1`,
    externalUrl: `https://www.youtube.com/watch?v=${payload.videoId}`,
    posterUrl: payload.posterUrl,
    posterLargeUrl: payload.posterUrl,
    creator: {
      id: "unknown",
      name: payload.creatorName,
      handle: payload.creatorHandle || `@${payload.creatorName.toLowerCase().replace(/\s+/g, "")}`,
      avatarUrl: payload.creatorAvatar || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=80",
    },
    durationSec: 180,
    durationFormatted: payload.durationFormatted || "Video",
    views: 0,
    likes: 0,
    comments: 0,
    isShort: false,
    publishedAtIso: new Date().toISOString(),
    createdAtMs: Date.now(),
  };

  return (
    <>
      <div
        onClick={() => setModalOpen(true)}
        className="w-full max-w-[280px] sm:max-w-[320px] rounded-2xl overflow-hidden border border-white/15 bg-black/85 text-white shadow-xl cursor-pointer group hover:border-snap/80 transition-all select-none"
      >
        {/* Poster Thumbnail with Play affordance */}
        <div className="relative w-full aspect-video bg-black/60 overflow-hidden">
          <img
            src={payload.posterUrl}
            alt={payload.title}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            onError={(e) => {
              const img = e.currentTarget;
              img.src = `https://i.ytimg.com/vi/${payload.videoId}/hqdefault.jpg`;
            }}
          />
          <div className="absolute inset-0 bg-black/30 group-hover:bg-black/15 transition-colors" />

          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-10 h-10 rounded-full bg-white/95 text-black flex items-center justify-center shadow-lg group-hover:scale-110 group-hover:bg-[#ff0033] group-hover:text-white transition-all">
              <Play className="w-4 h-4 fill-current translate-x-[1px]" />
            </div>
          </div>

          <div className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-[10px] font-semibold text-white/90 border border-white/10 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-[#ff0033]" />
            <span>{payload.sourceLabel || "YouTube"}</span>
          </div>

          {payload.durationFormatted && (
            <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono font-bold text-white">
              {payload.durationFormatted}
            </div>
          )}
        </div>

        {/* Video & Creator Details */}
        <div className="p-2.5 sm:p-3 space-y-1.5">
          <h4 className="text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-snap transition-colors">
            {payload.title}
          </h4>

          <div className="flex items-center justify-between text-[11px] text-zinc-300 pt-1 border-t border-white/10">
            <span className="font-medium truncate">{payload.creatorName}</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/10 text-white/80 shrink-0">
              {payload.category}
            </span>
          </div>
        </div>
      </div>

      {/* Modal Playback for In-Chat viewing */}
      {modalOpen && (
        <div className="fixed inset-0 z-[1300] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in">
          <div className="relative w-full max-w-2xl rounded-3xl bg-card border border-border shadow-2xl overflow-hidden flex flex-col">
            <div className="flex items-center justify-between p-3.5 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[#ff0033] shrink-0" />
                <h3 className="text-sm font-bold text-foreground truncate">{payload.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="w-full aspect-video bg-black">
              <YouTubePlayerEmbed item={videoItem} autoPlay />
            </div>

            <div className="p-4 flex items-center justify-between gap-3 text-xs bg-secondary/30">
              <div className="text-muted-foreground">
                Shared by friend · Channel: <strong className="text-foreground">{payload.creatorName}</strong>
              </div>
              <a
                href={`https://www.youtube.com/watch?v=${payload.videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-foreground font-semibold transition"
              >
                <span>YouTube</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
