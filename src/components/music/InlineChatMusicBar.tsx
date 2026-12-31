import { useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Loader2,
  Maximize2,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { formatTrackDuration } from "@/lib/music/audiusClient";
import {
  playNextTrack,
  playPreviousTrack,
  seekMusic,
  setFullPlayerOpen,
  stopAndCloseMusicPlayer,
  togglePlayPause,
  toggleShuffle,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";

/**
 * Inline, non-overlaying Flick Music Now Playing bar docked inside chats
 * and across Flick viewports directly beneath the top bar / profile header.
 * Transitions smoothly in flow (`shrink-0`) so it never covers avatars,
 * call buttons, navigation icons, search bars, or scroll content while
 * preserving live ambient artwork glow, animated equalizer bars, duration,
 * and interactive seek & transport controls.
 */
export function InlineChatMusicBar() {
  const player = useMusicPlayer();
  const track = player.currentTrack;
  const barRef = useRef<HTMLDivElement | null>(null);

  const visible = Boolean(track && !player.fullPlayerOpen);
  const dur = track ? (player.duration > 0 ? player.duration : track.durationSec || 0) : 0;
  const cur = Math.min(player.currentTime || 0, dur > 0 ? dur : player.currentTime || 0);
  const progressPct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
  const activePlaying = player.isPlaying && !player.isBuffering;

  const handleScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!barRef.current || dur <= 0) return;
    const rect = barRef.current.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    seekMusic(frac * dur);
  };

  return (
    <AnimatePresence initial={false}>
      {visible && track && (
        <motion.div
          key="flick-inline-now-playing"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          role="region"
          aria-label="Now playing on Flick Music"
          className="shrink-0 relative z-20 border-b border-border/75 bg-[#0b0d12] text-white overflow-hidden select-none"
        >
          {/* Ambient blurred artwork glow effect */}
          {(track.artworkLargeUrl || track.artworkUrl) && (
            <div
              aria-hidden="true"
              className={`absolute inset-0 bg-cover bg-center blur-2xl scale-125 pointer-events-none transition-opacity duration-500 ${
                activePlaying ? "opacity-45" : "opacity-25"
              }`}
              style={{
                backgroundImage: `url("${track.artworkLargeUrl || track.artworkUrl}")`,
              }}
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#090b10]/90 via-[#090b10]/76 to-[#090b10]/92 pointer-events-none"
          />

          <div className="relative z-10 flex items-center gap-2 sm:gap-3 px-2.5 sm:px-4 py-1.5 sm:py-2 min-w-0">
            {/* Artwork + Equalizer Pulse Effect */}
            <button
              type="button"
              onClick={() => setFullPlayerOpen(true)}
              className="relative flex items-center gap-2 min-w-0 flex-1 text-left group cursor-pointer"
              title="Open Flick Music player"
            >
              <div
                className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-lg overflow-hidden shrink-0 ring-1 transition ${
                  activePlaying
                    ? "ring-[#C5E863]/75 shadow-[0_0_14px_rgba(197,232,99,0.35)]"
                    : "ring-white/20"
                }`}
              >
                <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
              </div>

              {/* Animated Live Equalizer Bars */}
              <span
                className="flex items-end gap-[2px] h-3.5 shrink-0"
                aria-hidden="true"
              >
                <span
                  className={`w-[2px] rounded-full bg-emerald-400 transition-all ${
                    activePlaying ? "h-2.5 animate-pulse" : "h-1 opacity-55"
                  }`}
                />
                <span
                  className={`w-[2px] rounded-full bg-[#C5E863] transition-all ${
                    activePlaying ? "h-3.5 animate-pulse" : "h-1.5 opacity-65"
                  }`}
                />
                <span
                  className={`w-[2px] rounded-full bg-emerald-400 transition-all ${
                    activePlaying ? "h-2 animate-pulse" : "h-1 opacity-55"
                  }`}
                />
              </span>

              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate group-hover:text-[#C5E863] transition leading-tight">
                  {track.title}
                </div>
                <div className="flex items-center gap-1.5 text-[10.5px] text-zinc-300/85 truncate leading-tight mt-0.5">
                  <span className="truncate">{track.artist.name}</span>
                  <span aria-hidden="true" className="text-zinc-500">·</span>
                  <span className="font-mono tabular-nums text-[#C5E863] shrink-0">
                    {formatTrackDuration(cur)} / {formatTrackDuration(dur)}
                  </span>
                </div>
              </div>
            </button>

            {/* Inline Transport Controls */}
            <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleShuffle}
                aria-label={player.shuffle ? "Shuffle on" : "Shuffle off"}
                title={player.shuffle ? "Shuffle on" : "Shuffle"}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                  player.shuffle
                    ? "text-[#C5E863] bg-[#C5E863]/15"
                    : "text-zinc-300 hover:text-white hover:bg-white/10"
                }`}
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void playPreviousTrack()}
                aria-label="Previous track"
                title="Previous"
                className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={player.isPlaying ? "Pause music" : "Play music"}
                title={player.isPlaying ? "Pause" : "Play"}
                className="w-8 h-8 rounded-full bg-white text-[#090a0c] flex items-center justify-center hover:scale-105 active:scale-95 transition shadow-md cursor-pointer"
              >
                {player.isBuffering ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : player.isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void playNextTrack()}
                aria-label="Next track"
                title="Next"
                className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => setFullPlayerOpen(true)}
                aria-label="Expand full player"
                title="Full player"
                className="hidden md:flex w-8 h-8 rounded-full items-center justify-center text-zinc-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={stopAndCloseMusicPlayer}
                aria-label="Stop music"
                title="Close music bar"
                className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-rose-300 hover:bg-white/10 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Interactive Progress Scrubber along bottom edge */}
          <div
            ref={barRef}
            onClick={handleScrub}
            title="Click to seek"
            className="relative z-10 h-[3px] w-full bg-white/15 cursor-pointer"
          >
            <div
              className="h-full bg-gradient-to-r from-emerald-400 via-[#C5E863] to-emerald-300 transition-[width] duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
