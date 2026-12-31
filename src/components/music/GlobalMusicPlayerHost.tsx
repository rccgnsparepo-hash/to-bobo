import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpRight,
  ListMusic,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import {
  AddToPlaylistModal,
  MusicFullPlayer,
  MusicQueueDrawer,
  ShareMusicModal,
} from "@/components/music/MusicOverlays";
import { syncMusicLibraryFromCloud } from "@/lib/music/musicLibraryStore";
import {
  playNextTrack,
  playPreviousTrack,
  setFullPlayerOpen,
  setQueueDrawerOpen,
  stopAndCloseMusicPlayer,
  togglePlayPause,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import type { MusicSharePayload, MusicTrack } from "@/lib/music/types";
import { useAuth } from "@/lib/auth";

const ADD_PLAYLIST_EVENT = "flick:music-open-add-playlist";
const SHARE_MUSIC_EVENT = "flick:music-open-share";

export function openGlobalAddToPlaylist(track: MusicTrack): void {
  window.dispatchEvent(new CustomEvent<MusicTrack>(ADD_PLAYLIST_EVENT, { detail: track }));
}

export function openGlobalShareMusic(payload: MusicSharePayload): void {
  window.dispatchEvent(new CustomEvent<MusicSharePayload>(SHARE_MUSIC_EVENT, { detail: payload }));
}

/**
 * Global persistent Flick Music player host mounted at app root.
 * Keeps playback UI visible everywhere in Flick (Home, Feed, Explore, Messages,
 * DM threads, Group threads, Profile, APK, and EXE) after leaving /music,
 * without covering chat composers or bottom navigation.
 */
export function GlobalMusicPlayerHost() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { session, user } = useAuth();
  const player = useMusicPlayer();

  const [playlistModalTrack, setPlaylistModalTrack] = useState<MusicTrack | null>(null);
  const [sharePayload, setSharePayload] = useState<MusicSharePayload | null>(null);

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
    window.addEventListener(ADD_PLAYLIST_EVENT, onAddPlaylist);
    window.addEventListener(SHARE_MUSIC_EVENT, onShare);
    return () => {
      window.removeEventListener(ADD_PLAYLIST_EVENT, onAddPlaylist);
      window.removeEventListener(SHARE_MUSIC_EVENT, onShare);
    };
  }, []);

  if (!session) return null;

  const track = player.currentTrack;
  const isMusicRoute = pathname.startsWith("/music");
  const isExcludedRoute =
    pathname.startsWith("/auth") ||
    pathname.startsWith("/intro") ||
    pathname.startsWith("/.lovable") ||
    pathname === "/camera";
  const isChatThreadRoute = /^\/messages\/[^/]+/.test(pathname);
  const showFloatingMini = Boolean(track) && !isMusicRoute && !isExcludedRoute && !player.fullPlayerOpen;

  const pct =
    player.duration > 0 ? Math.min(100, Math.max(0, (player.currentTime / player.duration) * 100)) : 0;

  return (
    <>
      <AnimatePresence>
        {showFloatingMini && track && (
          <motion.div
            key="flick-global-mini-player"
            initial={{ opacity: 0, y: isChatThreadRoute ? -16 : 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: isChatThreadRoute ? -14 : 14, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className={
              isChatThreadRoute
                ? "fixed z-[60] top-[calc(4.15rem+env(safe-area-inset-top,0px))] inset-x-2.5 sm:inset-x-4 xl:left-auto xl:right-5 xl:top-[4.75rem] xl:w-[368px] pointer-events-none"
                : "fixed z-[60] bottom-[calc(5.2rem+env(safe-area-inset-bottom,0px))] inset-x-2.5 sm:inset-x-4 xl:left-auto xl:right-5 xl:bottom-5 xl:w-[376px] pointer-events-none"
            }
            role="region"
            aria-label="Flick Music mini player"
          >
            <div className="pointer-events-auto relative rounded-2xl bg-[#12151c]/95 backdrop-blur-2xl border border-white/[0.12] shadow-[0_18px_48px_rgba(0,0,0,0.58)] text-white overflow-hidden">
              {/* Hairline live progress */}
              <div className="absolute top-0 inset-x-0 h-[2.5px] bg-white/10">
                <div
                  className="h-full bg-[#C5E863] transition-[width] duration-150"
                  style={{ width: `${pct}%` }}
                />
              </div>

              <div className="flex items-center gap-2.5 px-2.5 py-2">
                {/* Tap artwork / metadata to open full player */}
                <button
                  type="button"
                  onClick={() => setFullPlayerOpen(true)}
                  className="flex items-center gap-2.5 flex-1 min-w-0 text-left focus-visible:outline-none group"
                  aria-label="Open full-screen music player"
                >
                  <div className="relative w-10 h-10 rounded-xl overflow-hidden shrink-0 bg-[#1b2029]">
                    <MusicArtwork
                      src={track.artworkUrl}
                      alt={track.title}
                      className="w-full h-full"
                    />
                    {player.isPlaying && !player.isBuffering && (
                      <span
                        className="absolute bottom-1 right-1 flex items-end gap-[1.5px] h-2.5 px-0.5 rounded bg-black/65"
                        aria-hidden="true"
                      >
                        <span className="w-[2px] h-full bg-[#C5E863] rounded-full animate-pulse" />
                        <span className="w-[2px] h-2/3 bg-[#C5E863] rounded-full animate-pulse" />
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-white truncate group-hover:text-[#C5E863] transition">
                      {track.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate flex items-center gap-1">
                      <span className="truncate">{track.artist.name}</span>
                      {player.error && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-rose-400 shrink-0">Error</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                {/* Transport & quick actions */}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void playPreviousTrack()}
                    aria-label="Previous track"
                    className="hidden sm:flex w-8 h-8 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 items-center justify-center transition"
                  >
                    <SkipBack className="w-4 h-4 fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void togglePlayPause()}
                    aria-label={player.isPlaying ? "Pause" : "Play"}
                    className="w-9 h-9 rounded-full bg-[#C5E863] text-[#090a0c] flex items-center justify-center hover:opacity-90 active:scale-95 transition shrink-0"
                  >
                    {player.isBuffering ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : player.isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current translate-x-[0.5px]" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void playNextTrack()}
                    aria-label="Next track"
                    className="w-8 h-8 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition"
                  >
                    <SkipForward className="w-4 h-4 fill-current" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setQueueDrawerOpen(true)}
                    aria-label="Open queue"
                    className="hidden md:flex w-8 h-8 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 items-center justify-center transition"
                  >
                    <ListMusic className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => navigate(`/music/track/${track.id}`)}
                    aria-label="Open track in Flick Music"
                    title="Open in Flick Music"
                    className="w-8 h-8 rounded-full text-zinc-400 hover:text-[#C5E863] hover:bg-white/10 flex items-center justify-center transition"
                  >
                    <ArrowUpRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => stopAndCloseMusicPlayer()}
                    aria-label="Close music player"
                    title="Stop & close"
                    className="w-8 h-8 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Single global player overlays shared across all of Flick (including /music) */}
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
