import { useEffect, useRef, useState } from "react";
import { AlignLeft, Loader2, RefreshCw, Sparkles, Volume2 } from "lucide-react";
import {
  fetchLyricsForTrack,
  parseLrcTimestampedLyrics,
  type LyricLine,
  type LrclibResponse,
} from "@/lib/music/lrclibClient";
import { seekMusic, useMusicPlayer } from "@/lib/music/musicPlayerEngine";
import type { MusicTrack } from "@/lib/music/types";

export function SyncedLyricsView({ track }: { track: MusicTrack }) {
  const player = useMusicPlayer();
  const [loading, setLoading] = useState(true);
  const [lyricsData, setLyricsData] = useState<LrclibResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [userScrolledAway, setUserScrolledAway] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLDivElement>(null);
  const scrollTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    if (!track?.id) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setLyricsData(null);
    setUserScrolledAway(false);

    // Also check static fallback lyrics on track object if present
    fetchLyricsForTrack(track, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setLyricsData(res);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (track.lyrics) {
          setLyricsData({
            id: 0,
            name: track.title,
            trackName: track.title,
            artistName: track.artist.name,
            albumName: track.genre || "",
            duration: track.durationSec,
            instrumental: false,
            plainLyrics: track.lyrics,
            syncedLyrics: null,
          });
        } else {
          setError(err instanceof Error ? err.message : "Could not load lyrics.");
        }
        setLoading(false);
      });

    return () => controller.abort();
  }, [track?.id]);

  const syncedLines: LyricLine[] = lyricsData?.syncedLyrics
    ? parseLrcTimestampedLyrics(lyricsData.syncedLyrics)
    : [];

  // Determine active line index based on player.currentTime
  const curTime = player.currentTime || 0;
  let activeIndex = -1;
  if (syncedLines.length > 0) {
    for (let i = 0; i < syncedLines.length; i++) {
      if (curTime >= syncedLines[i].timeSec) {
        activeIndex = i;
      } else {
        break;
      }
    }
  }

  // Auto-scroll to active line unless user manually scrolled away
  useEffect(() => {
    if (userScrolledAway || activeIndex < 0) return;
    const el = activeLineRef.current;
    const container = containerRef.current;
    if (el && container) {
      container.scrollTo({
        top: el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2,
        behavior: "smooth",
      });
    }
  }, [activeIndex, userScrolledAway]);

  const handleScroll = () => {
    setUserScrolledAway(true);
    if (scrollTimeoutRef.current) window.clearTimeout(scrollTimeoutRef.current);
    // Re-enable auto-scroll after 4.5 seconds of inactivity
    scrollTimeoutRef.current = window.setTimeout(() => {
      setUserScrolledAway(false);
    }, 4500);
  };

  if (loading) {
    return (
      <div className="w-full h-full min-h-[320px] flex flex-col items-center justify-center gap-3 text-white/70">
        <Loader2 className="w-6 h-6 animate-spin text-[#ff375f]" />
        <span className="text-sm font-medium">Loading synced lyrics…</span>
      </div>
    );
  }

  if (lyricsData?.instrumental) {
    return (
      <div className="w-full h-full min-h-[320px] flex flex-col items-center justify-center text-center gap-3 p-6">
        <Volume2 className="w-10 h-10 text-[#ff375f] animate-pulse" />
        <p className="text-lg font-bold text-white">Instrumental Track</p>
        <p className="text-sm text-zinc-400 max-w-xs">
          This song is instrumental. Sit back and enjoy the music.
        </p>
      </div>
    );
  }

  if (syncedLines.length > 0) {
    return (
      <div className="relative w-full h-[320px] sm:h-[390px] flex flex-col">
        {userScrolledAway && (
          <button
            type="button"
            onClick={() => setUserScrolledAway(false)}
            className="absolute top-2 right-4 z-20 px-3.5 py-1.5 rounded-full bg-[#ff375f] text-white text-xs font-bold shadow-lg animate-fade-in"
          >
            Return to current line
          </button>
        )}

        <div
          ref={containerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-4 sm:px-8 py-16 space-y-5 text-center no-scrollbar focus:outline-none"
        >
          {syncedLines.map((line, idx) => {
            const isActive = idx === activeIndex;
            return (
              <div
                key={`${line.timeSec}_${idx}`}
                ref={isActive ? activeLineRef : null}
                onClick={() => seekMusic(line.timeSec)}
                className={`transition-all duration-300 cursor-pointer py-1.5 px-3 rounded-2xl ${
                  isActive
                    ? "text-white text-xl sm:text-2xl font-black scale-105 bg-white/[0.12] backdrop-blur-xl shadow-lg"
                    : "text-white/45 hover:text-white/80 text-base sm:text-lg font-semibold"
                }`}
              >
                {line.text}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (lyricsData?.plainLyrics || track.lyrics) {
    const plain = lyricsData?.plainLyrics || track.lyrics || "";
    return (
      <div
        ref={containerRef}
        className="w-full h-[320px] sm:h-[390px] overflow-y-auto px-4 sm:px-8 py-6 rounded-3xl bg-white/[0.06] border border-white/10 backdrop-blur-2xl"
      >
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-white/50 mb-3">
          <Sparkles className="w-3.5 h-3.5 text-[#ff375f]" />
          <span>Plain Lyrics</span>
        </div>
        <p className="whitespace-pre-wrap text-base sm:text-lg leading-relaxed text-zinc-100">
          {plain.trim()}
        </p>
      </div>
    );
  }

  return (
    <div className="w-full h-full min-h-[320px] flex flex-col items-center justify-center text-center gap-3 p-6">
      <AlignLeft className="w-8 h-8 text-zinc-500" />
      <p className="text-base font-bold text-white">No lyrics available</p>
      <p className="text-xs text-zinc-400 max-w-[280px]">
        {error || "We couldn't find synchronized lyrics for this song on LRCLIB."}
      </p>
    </div>
  );
}
