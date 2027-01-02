import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import {
  AddToPlaylistModal,
  MusicFullPlayer,
  MusicQueueDrawer,
  ShareMusicModal,
} from "@/components/music/MusicOverlays";
import { formatTrackDuration } from "@/lib/music/audiusClient";
import {
  fetchLyricsForTrack,
  parseLrcTimestampedLyrics,
  type LyricLine,
} from "@/lib/music/lrclibClient";
import { syncNativeMusicLyricLine } from "@/lib/music/musicNotifications";
import {
  syncMusicLibraryFromCloud,
  toggleLikeTrack,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import {
  cycleRepeat,
  playNextTrack,
  playPreviousTrack,
  seekMusic,
  setFullPlayerOpen,
  setQueueDrawerOpen,
  stopAndCloseMusicPlayer,
  togglePlayPause,
  toggleShuffle,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import type { MusicSharePayload, MusicTrack } from "@/lib/music/types";
import { useAuth } from "@/lib/auth";
import { useCallSession } from "@/lib/callSessionManager";

const ADD_PLAYLIST_EVENT = "flick:music-open-add-playlist";
const SHARE_MUSIC_EVENT = "flick:music-open-share";

export function openGlobalAddToPlaylist(track: MusicTrack): void {
  window.dispatchEvent(new CustomEvent<MusicTrack>(ADD_PLAYLIST_EVENT, { detail: track }));
}

export function openGlobalShareMusic(payload: MusicSharePayload): void {
  window.dispatchEvent(new CustomEvent<MusicSharePayload>(SHARE_MUSIC_EVENT, { detail: payload }));
}

/**
 * Global persistent Flick Music Dynamic Island host.
 *
 * - On general routes: sits centered in the top notch/status zone as a sleek capsule
 *   with rotating/crisp album art and live green waveform bars.
 * - Inside DM / Group chat threads (`/messages/:id`, `/groups/:id`): docks cleanly below
 *   the top header on the right edge (`top-[64px] right-3`) so back arrows, user info,
 *   Watch Live, and call buttons are NEVER obscured.
 * - Tapping expands into the dark ambient artwork Dynamic Island card with scrubber,
 *   elapsed/remaining timestamps, shuffle, prev, play/pause, next, repeat, and like (+).
 */
export function GlobalMusicPlayerHost() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, user } = useAuth();
  const player = useMusicPlayer();
  const library = useMusicLibrary();
  const callSession = useCallSession();

  const [playlistModalTrack, setPlaylistModalTrack] = useState<MusicTrack | null>(null);
  const [sharePayload, setSharePayload] = useState<MusicSharePayload | null>(null);
  const [expandedIsland, setExpandedIsland] = useState(false);

  const syncedLinesRef = useRef<{ trackId: string; lines: LyricLine[] }>({
    trackId: "",
    lines: [],
  });
  const lastLockScreenLyricRef = useRef<string>("");

  const activeTrackId = player.currentTrack?.id || "";

  // Fetch & cache LRCLIB synced lyrics once per track for silent Android lock-screen display
  useEffect(() => {
    const activeTrack = player.currentTrack;
    syncedLinesRef.current = { trackId: activeTrack?.id || "", lines: [] };
    lastLockScreenLyricRef.current = "";

    if (!activeTrack) {
      syncNativeMusicLyricLine(null, false, "");
      return;
    }

    syncNativeMusicLyricLine(activeTrack, player.isPlaying, "");

    const controller = new AbortController();
    void fetchLyricsForTrack(activeTrack, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (!res || res.instrumental || !res.syncedLyrics) {
          syncedLinesRef.current = { trackId: activeTrack.id, lines: [] };
          return;
        }
        const parsed = parseLrcTimestampedLyrics(res.syncedLyrics).filter((l) => l.text.length > 0);
        syncedLinesRef.current = { trackId: activeTrack.id, lines: parsed };
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          syncedLinesRef.current = { trackId: activeTrack.id, lines: [] };
        }
      });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrackId]);

  // Silently push only active-line changes to the native Android MediaSession card
  useEffect(() => {
    const activeTrack = player.currentTrack;
    if (!activeTrack) return;

    if (!player.isPlaying) {
      if (lastLockScreenLyricRef.current !== "") {
        lastLockScreenLyricRef.current = "";
        syncNativeMusicLyricLine(activeTrack, false, "", player.currentTime);
      }
      return;
    }

    const cache = syncedLinesRef.current;
    if (cache.trackId !== activeTrack.id || cache.lines.length === 0) return;

    const pos = Math.max(0, player.currentTime || 0);
    let activeText = "";
    for (let i = 0; i < cache.lines.length; i += 1) {
      if (cache.lines[i].timeSec <= pos + 0.15) {
        activeText = cache.lines[i].text;
      } else {
        break;
      }
    }

    if (activeText !== lastLockScreenLyricRef.current) {
      lastLockScreenLyricRef.current = activeText;
      syncNativeMusicLyricLine(activeTrack, true, activeText, pos);
    }
  }, [activeTrackId, player.currentTrack, player.isPlaying, player.currentTime]);

  useEffect(() => {
    if (user?.id) {
      void syncMusicLibraryFromCloud(user.id);
    }
  }, [user?.id]);

  useEffect(() => {
    const onAddPlaylist = (e: Event) => {
      const detail = (e as CustomEvent<MusicTrack>).detail;
      if (detail) setPlaylistModalTrack(detail);
    };
    const onShare = (e: Event) => {
      const detail = (e as CustomEvent<MusicSharePayload>).detail;
      if (detail) setSharePayload(detail);
    };
    const onDeepLink = (e: Event) => {
      const url = (e as CustomEvent<{ url?: string }>).detail?.url;
      if (url) navigate(url);
    };
    window.addEventListener(ADD_PLAYLIST_EVENT, onAddPlaylist);
    window.addEventListener(SHARE_MUSIC_EVENT, onShare);
    window.addEventListener("flick:open-deep-link", onDeepLink);
    return () => {
      window.removeEventListener(ADD_PLAYLIST_EVENT, onAddPlaylist);
      window.removeEventListener(SHARE_MUSIC_EVENT, onShare);
      window.removeEventListener("flick:open-deep-link", onDeepLink);
    };
  }, [navigate]);

  const lowerPath = pathname.toLowerCase();
  const isMusicRoute = lowerPath.startsWith("/music");
  const isChatRoute =
    lowerPath.startsWith("/messages") ||
    lowerPath.startsWith("/group") ||
    lowerPath.includes("/chat") ||
    lowerPath.includes("/thread") ||
    lowerPath.startsWith("/calls");

  // Collapse island cleanly on route changes into /music, chats, or screens with the inline bar
  useEffect(() => {
    if (pathname.startsWith("/music") || isChatRoute) {
      setExpandedIsland(false);
    }
  }, [pathname, isChatRoute]);

  if (!session) return null;

  const track = player.currentTrack;
  const hasAppShellInlineBar =
    lowerPath === "/" ||
    lowerPath.startsWith("/explore") ||
    lowerPath.startsWith("/hub") ||
    lowerPath.startsWith("/discover") ||
    lowerPath.startsWith("/news") ||
    lowerPath.startsWith("/profile") ||
    lowerPath.startsWith("/u/") ||
    lowerPath.startsWith("/post/") ||
    lowerPath.startsWith("/flick/") ||
    lowerPath.startsWith("/space") ||
    lowerPath.startsWith("/games") ||
    lowerPath.startsWith("/challenges") ||
    lowerPath.startsWith("/bookmarks") ||
    lowerPath.startsWith("/anonymous") ||
    lowerPath.startsWith("/anon") ||
    lowerPath.startsWith("/creator") ||
    lowerPath.startsWith("/about") ||
    lowerPath.startsWith("/verification") ||
    lowerPath.startsWith("/creator-insights") ||
    lowerPath.startsWith("/insights") ||
    lowerPath.startsWith("/settings") ||
    lowerPath.startsWith("/privacy") ||
    lowerPath.startsWith("/admin") ||
    lowerPath === "/me" ||
    lowerPath.startsWith("/live") ||
    lowerPath.startsWith("/go-live") ||
    lowerPath.startsWith("/rooms") ||
    lowerPath.startsWith("/calls") ||
    lowerPath.startsWith("/prep") ||
    lowerPath.startsWith("/fashion") ||
    lowerPath.startsWith("/wallpapers") ||
    lowerPath.startsWith("/comics") ||
    lowerPath.startsWith("/world") ||
    lowerPath.startsWith("/class");
  const isExcludedRoute =
    lowerPath.startsWith("/auth") ||
    lowerPath.startsWith("/intro") ||
    lowerPath.startsWith("/.lovable") ||
    lowerPath.startsWith("/stories/new") ||
    lowerPath === "/camera";
  const inFullscreenCall = callSession.active && !callSession.minimized;

  const showIsland =
    Boolean(track) &&
    !isMusicRoute &&
    !isChatRoute &&
    !hasAppShellInlineBar &&
    !isExcludedRoute &&
    !player.fullPlayerOpen &&
    !inFullscreenCall;

  const dur = player.duration > 0 ? player.duration : track?.durationSec || 0;
  const cur = Math.min(player.currentTime || 0, dur > 0 ? dur : player.currentTime || 0);
  const remaining = Math.max(0, dur - cur);
  const liked = Boolean(track && library.likedTracks.some((t) => t.id === track.id));

  return (
    <>
      <AnimatePresence>
        {showIsland && track && (
          <motion.div
            key="flick-dynamic-island-music"
            initial={{ opacity: 0, y: -18, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
            className="fixed z-[65] pointer-events-none px-3 top-[max(0.5rem,env(safe-area-inset-top))] inset-x-0 flex justify-center"
            role="region"
            aria-label="Flick Music Dynamic Island"
          >
            {expandedIsland && (
              <div
                className="fixed inset-0 pointer-events-auto bg-black/25 backdrop-blur-[1px]"
                onClick={() => setExpandedIsland(false)}
                aria-hidden="true"
              />
            )}

            <motion.div
              layout
              className={`pointer-events-auto relative text-white overflow-hidden border border-white/15 shadow-[0_18px_48px_rgba(0,0,0,0.72)] backdrop-blur-3xl ${
                expandedIsland
                  ? "rounded-[28px] bg-[#090a0e]/96 w-[min(392px,calc(100vw-1.5rem))]"
                  : "rounded-full bg-[#060709]/92"
              }`}
            >
              {!expandedIsland ? (
                /* Compact Non-Blocking Dynamic Island Capsule */
                <div
                  onClick={() => setExpandedIsland(true)}
                  className="flex items-center gap-2 cursor-pointer group px-2.5 py-1.5"
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") setExpandedIsland(true);
                  }}
                  aria-label="Expand music player widget"
                >
                  <div className="relative w-7 h-7 rounded-full overflow-hidden shrink-0 ring-1 ring-white/15">
                    <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
                  </div>

                  <div className="min-w-0 max-w-[136px] sm:max-w-[180px] pr-0.5">
                    <div className="text-[11.5px] font-bold text-white truncate leading-tight group-hover:text-[#C5E863] transition">
                      {track.title}
                    </div>
                    <div className="text-[10px] text-zinc-400 truncate leading-tight">
                      {track.artist.name}
                    </div>
                  </div>

                  {/* Green Dynamic Waveform Bars */}
                  <span className="flex items-center gap-[2px] h-3.5 px-1 shrink-0" aria-hidden="true">
                    <span
                      className={`w-[2px] rounded-full bg-emerald-400 ${
                        player.isPlaying && !player.isBuffering ? "h-2 animate-pulse" : "h-1 opacity-55"
                      }`}
                    />
                    <span
                      className={`w-[2px] rounded-full bg-[#C5E863] ${
                        player.isPlaying && !player.isBuffering ? "h-3.5 animate-pulse" : "h-1.5 opacity-65"
                      }`}
                    />
                    <span
                      className={`w-[2px] rounded-full bg-emerald-400 ${
                        player.isPlaying && !player.isBuffering ? "h-2.5 animate-pulse" : "h-1 opacity-55"
                      }`}
                    />
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void togglePlayPause();
                    }}
                    aria-label={player.isPlaying ? "Pause" : "Play"}
                    className="w-7 h-7 rounded-full bg-white text-[#090a0c] flex items-center justify-center hover:scale-105 active:scale-95 transition shrink-0"
                  >
                    {player.isBuffering ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : player.isPlaying ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                    )}
                  </button>
                </div>
              ) : (
                /* Expanded Dark Ambient Artwork Dynamic Island Widget */
                <div className="relative p-4 space-y-3.5 overflow-hidden">
                  {/* Ambient artwork color glow at bottom edge */}
                  {track.artworkUrl && (
                    <div
                      className="absolute -bottom-10 inset-x-0 h-32 opacity-40 blur-2xl scale-125 pointer-events-none"
                      style={{
                        backgroundImage: `url("${track.artworkLargeUrl || track.artworkUrl}")`,
                        backgroundSize: "cover",
                        backgroundPosition: "center",
                      }}
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-b from-black/75 via-black/60 to-black/75 pointer-events-none" />

                  <div className="relative z-10 space-y-3.5">
                    {/* Top row: artwork, track meta, + save & quick utility actions */}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedIsland(false);
                          navigate(`/music/track/${track.id}`);
                        }}
                        className="w-12 h-12 rounded-2xl overflow-hidden shrink-0 shadow-lg ring-1 ring-white/15 hover:opacity-90 transition"
                        aria-label="Open track page"
                      >
                        <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
                      </button>

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedIsland(false);
                            setFullPlayerOpen(true);
                          }}
                          className="block max-w-full text-left text-[15px] font-bold text-white truncate hover:text-[#C5E863] transition"
                        >
                          {track.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedIsland(false);
                            if (track.artist.id) navigate(`/music/artist/${track.artist.id}`);
                          }}
                          className="block max-w-full text-left text-xs text-zinc-400 hover:text-white truncate transition"
                        >
                          {track.artist.name}
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const nextLiked = toggleLikeTrack(track);
                            toast.success(
                              nextLiked ? "Saved to Liked Songs" : "Removed from Liked Songs",
                            );
                          }}
                          aria-label={liked ? "Saved to Liked Songs" : "Save to Liked Songs"}
                          className={`w-8 h-8 rounded-full border flex items-center justify-center transition ${
                            liked
                              ? "border-[#C5E863] bg-[#C5E863]/20 text-[#C5E863]"
                              : "border-white/30 bg-white/5 hover:bg-white/15 text-white"
                          }`}
                        >
                          {liked ? <Check className="w-4 h-4 stroke-[2.5]" /> : <Plus className="w-4 h-4" />}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setExpandedIsland(false);
                            setFullPlayerOpen(true);
                          }}
                          aria-label="Open full music player"
                          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition"
                          title="Full player"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedIsland(false)}
                          aria-label="Collapse island"
                          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition"
                          title="Collapse"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Interactive Scrubber with elapsed and remaining times */}
                    <div className="space-y-1">
                      <input
                        type="range"
                        min={0}
                        max={dur > 0 ? dur : 1}
                        step={0.5}
                        value={cur}
                        onChange={(e) => seekMusic(Number(e.target.value))}
                        aria-label="Seek position"
                        className="w-full h-1.5 accent-white cursor-pointer bg-white/20 rounded-full"
                      />
                      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400 tabular-nums">
                        <span>{formatTrackDuration(cur)}</span>
                        <span>-{formatTrackDuration(remaining)}</span>
                      </div>
                    </div>

                    {/* Transport row matching Dynamic Island layout */}
                    <div className="flex items-center justify-between px-1">
                      <button
                        type="button"
                        onClick={toggleShuffle}
                        aria-label="Toggle shuffle"
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                          player.shuffle ? "text-[#C5E863]" : "text-zinc-300 hover:text-white"
                        }`}
                      >
                        <Shuffle className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void playPreviousTrack()}
                        aria-label="Previous track"
                        className="w-10 h-10 rounded-full text-white hover:bg-white/10 flex items-center justify-center transition"
                      >
                        <SkipBack className="w-5 h-5 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void togglePlayPause()}
                        aria-label={player.isPlaying ? "Pause" : "Play"}
                        className="w-12 h-12 rounded-full bg-white text-[#090a0c] flex items-center justify-center shadow-lg hover:scale-105 active:scale-95 transition"
                      >
                        {player.isBuffering ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : player.isPlaying ? (
                          <Pause className="w-5 h-5 fill-current" />
                        ) : (
                          <Play className="w-5 h-5 fill-current translate-x-[1px]" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void playNextTrack()}
                        aria-label="Next track"
                        className="w-10 h-10 rounded-full text-white hover:bg-white/10 flex items-center justify-center transition"
                      >
                        <SkipForward className="w-5 h-5 fill-current" />
                      </button>

                      <button
                        type="button"
                        onClick={() => cycleRepeat()}
                        aria-label={`Repeat: ${player.repeat}`}
                        className={`w-9 h-9 rounded-full flex items-center justify-center transition ${
                          player.repeat !== "off" ? "text-[#C5E863]" : "text-zinc-300 hover:text-white"
                        }`}
                      >
                        {player.repeat === "one" ? (
                          <Repeat1 className="w-4 h-4" />
                        ) : (
                          <Repeat className="w-4 h-4" />
                        )}
                      </button>
                    </div>

                    {/* Subtle queue & stop row */}
                    <div className="flex items-center justify-between pt-1 border-t border-white/10 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedIsland(false);
                          setQueueDrawerOpen(true);
                        }}
                        className="flex items-center gap-1.5 text-zinc-300 hover:text-white transition"
                      >
                        <ListMusic className="w-3.5 h-3.5 text-[#C5E863]" />
                        <span>Queue ({player.queue.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedIsland(false);
                          stopAndCloseMusicPlayer();
                        }}
                        className="text-zinc-400 hover:text-rose-300 transition"
                      >
                        Stop &amp; close
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <MusicFullPlayer
        onAddToPlaylist={(t) => setPlaylistModalTrack(t)}
        onShare={(t) =>
          setSharePayload({
            kind: "track",
            id: t.id,
            provider: t.provider,
            title: t.title,
            subtitle: t.artist.name,
            artworkUrl: t.artworkUrl,
            durationSec: t.durationSec,
          })
        }
      />
      <MusicQueueDrawer />
      <AddToPlaylistModal
        track={playlistModalTrack}
        onClose={() => setPlaylistModalTrack(null)}
      />
      <ShareMusicModal
        payload={sharePayload}
        onClose={() => setSharePayload(null)}
      />
    </>
  );
}
