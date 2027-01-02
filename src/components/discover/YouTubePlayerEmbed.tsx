import { useEffect, useRef, useState } from "react";
import { ExternalLink, Loader2, Play, Volume2, VolumeX, AlertTriangle } from "lucide-react";
import type { DiscoverVideoItem } from "@/lib/discover/types";

// Global single-player registry so only ONE video plays across the entire app
let currentActivePlayerId: string | null = null;
const playerRegistry = new Map<string, () => void>();

export function stopAllDiscoverPlayersExcept(exceptId: string | null) {
  currentActivePlayerId = exceptId;
  playerRegistry.forEach((stopFn, id) => {
    if (id !== exceptId) {
      stopFn();
    }
  });
}

interface YouTubePlayerEmbedProps {
  item: DiscoverVideoItem;
  autoPlay?: boolean;
  aspectRatio?: "16/9" | "9/16";
  className?: string;
  onEnded?: () => void;
  onTimeUpdate?: (currentSec: number, totalSec: number) => void;
}

export function YouTubePlayerEmbed({
  item,
  autoPlay = false,
  aspectRatio = "16/9",
  className = "",
  onEnded,
  onTimeUpdate,
}: YouTubePlayerEmbedProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasLoadedPlayer, setHasLoadedPlayer] = useState(autoPlay);
  const [playerError, setPlayerError] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Register player stop handler
  useEffect(() => {
    const stopFn = () => {
      setIsPlaying(false);
      if (iframeRef.current) {
        // Send pause command via postMessage to official YouTube iframe
        iframeRef.current.contentWindow?.postMessage(
          JSON.stringify({ event: "command", func: "pauseVideo", args: [] }),
          "*",
        );
      }
    };

    playerRegistry.set(item.id, stopFn);
    return () => {
      playerRegistry.delete(item.id);
      if (currentActivePlayerId === item.id) {
        currentActivePlayerId = null;
      }
    };
  }, [item.id]);

  const handleStartPlay = () => {
    stopAllDiscoverPlayersExcept(item.id);
    setHasLoadedPlayer(true);
    setIsPlaying(true);
  };

  const isNative = item.origin === "flick_native";
  const videoSrc = isNative
    ? item.embedUrl
    : `https://www.youtube-nocookie.com/embed/${item.videoId}?enablejsapi=1&autoplay=1&modestbranding=1&rel=0&playsinline=1&origin=${encodeURIComponent(typeof window !== "undefined" ? window.location.origin : "https://itzflick.vercel.app")}`;

  return (
    <div
      ref={containerRef}
      className={`relative w-full overflow-hidden bg-black rounded-2xl select-none group ${className}`}
      style={{ aspectRatio: aspectRatio === "9/16" ? "9/16" : "16/9" }}
    >
      {/* 1. Compliant Native YouTube Embed or HTML5 Video */}
      {hasLoadedPlayer ? (
        isNative ? (
          <video
            src={videoSrc}
            controls
            autoPlay
            playsInline
            className="w-full h-full object-contain"
            onEnded={onEnded}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              onTimeUpdate?.(el.currentTime, el.duration);
            }}
          />
        ) : (
          <iframe
            ref={iframeRef}
            src={videoSrc}
            title={item.title}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            className="w-full h-full border-0"
            onError={() => setPlayerError(true)}
          />
        )
      ) : (
        /* 2. Optimized Thumbnail Poster & One-Tap Play Initiation */
        <div
          onClick={handleStartPlay}
          className="relative w-full h-full cursor-pointer overflow-hidden group"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") handleStartPlay();
          }}
          aria-label={`Play ${item.title}`}
        >
          <img
            src={item.posterLargeUrl || item.posterUrl}
            alt={item.title}
            loading="lazy"
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
            onError={(e) => {
              // Fallback to standard YouTube thumbnail
              const img = e.currentTarget;
              img.src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
            }}
          />
          {/* Subtle Ambient Vignette */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/30 group-hover:via-black/15 transition-opacity" />

          {/* Central Pulsing Play Button */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/60 group-hover:bg-[#ff0033] group-hover:scale-110 text-white backdrop-blur-md border border-white/25 flex items-center justify-center shadow-2xl transition-all duration-300">
              <Play className="w-6 h-6 sm:w-7 sm:h-7 fill-current translate-x-[2px]" />
            </div>
          </div>

          {/* Duration Badge */}
          {item.durationFormatted && (
            <div className="absolute bottom-3 right-3 px-2 py-0.5 rounded-md bg-black/80 backdrop-blur-sm text-[11px] font-mono font-semibold text-white tracking-wider">
              {item.isShort ? "SHORT" : item.durationFormatted}
            </div>
          )}

          {/* Official YouTube Source Badge (Compliant Attribution) */}
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/15 text-[10.5px] font-medium text-white/90 flex items-center gap-1.5 shadow-md">
            <span className="w-2 h-2 rounded-full bg-[#ff0033]" />
            <span>{isNative ? "Flick Original" : "YouTube"}</span>
          </div>
        </div>
      )}

      {/* Error Fallback */}
      {playerError && (
        <div className="absolute inset-0 bg-black/95 flex flex-col items-center justify-center p-6 text-center text-white space-y-3">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p className="text-sm font-semibold">Video unavailable for embed</p>
          <a
            href={item.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition"
          >
            Watch on YouTube
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}
    </div>
  );
}
