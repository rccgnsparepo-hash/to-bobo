import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { SyncedLyricsView } from "@/components/music/SyncedLyricsView";
import { formatTrackDuration } from "@/lib/music/audiusClient";
import {
  downloadTrackOffline,
  removeOfflineTrack,
  useMusicOfflineCache,
} from "@/lib/music/musicOfflineCache";
import {
  addTrackToPlaylist,
  createUserPlaylist,
  toggleLikeTrack,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import {
  clearQueue,
  cycleRepeat,
  moveInQueue,
  playNextTrack,
  playPreviousTrack,
  playTrack,
  removeFromQueue,
  seekMusic,
  setFullPlayerOpen,
  setMusicVolume,
  setQueueDrawerOpen,
  stopAndCloseMusicPlayer,
  toggleMusicMute,
  togglePlayPause,
  toggleShuffle,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import { encodeMusicShareMessage } from "@/lib/music/musicShare";
import type { MusicSharePayload, MusicTrack } from "@/lib/music/types";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { listUserGroups, sendGroupMessage, type GroupRecord } from "@/lib/groupsService";
import { Avatar } from "@/components/Avatar";

export function MusicMiniPlayer() {
  const player = useMusicPlayer();
  const track = player.currentTrack;
  if (!track) return null;

  const pct =
    player.duration > 0 ? Math.min(100, Math.max(0, (player.currentTime / player.duration) * 100)) : 0;

  return (
    <div className="w-full max-w-md lg:max-w-2xl mx-auto pointer-events-none">
      <div className="pointer-events-auto relative rounded-full bg-[#191b23]/78 backdrop-blur-3xl border border-white/20 shadow-[0_12px_36px_rgba(0,0,0,0.62)] overflow-hidden">
        {/* Hairline bottom progress glow */}
        <div className="absolute bottom-0 inset-x-4 h-[2px] bg-white/10 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#ff375f] transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex items-center gap-2.5 pl-2.5 pr-2 py-1.5">
          <button
            type="button"
            onClick={() => setFullPlayerOpen(true)}
            className="flex items-center gap-2.5 flex-1 min-w-0 text-left focus-visible:outline-none"
            aria-label="Open full-screen music player"
          >
            <MusicArtwork
              src={track.artworkUrl}
              alt={track.title}
              className="w-10 h-10 rounded-xl shrink-0 ring-1 ring-white/15"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-bold text-white truncate leading-tight">
                {track.title}
              </div>
              <div className="text-[11.5px] text-zinc-300/80 truncate flex items-center gap-1.5">
                <span className="truncate">{track.artist.name}</span>
                {player.error && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-rose-400 truncate">Stream error</span>
                  </>
                )}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-0.5 shrink-0">
            <span className="hidden md:inline text-xs tabular-nums text-zinc-400 mr-2">
              {formatTrackDuration(player.currentTime)} / {formatTrackDuration(player.duration)}
            </span>
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              aria-label={player.isPlaying ? "Pause" : "Play"}
              className="w-10 h-10 rounded-full text-white hover:bg-white/15 flex items-center justify-center active:scale-90 transition"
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
              className="w-9 h-9 rounded-full text-white/90 hover:text-white hover:bg-white/15 flex items-center justify-center transition"
            >
              <SkipForward className="w-[18px] h-[18px] fill-current" />
            </button>
            <button
              type="button"
              onClick={() => setQueueDrawerOpen(true)}
              aria-label="Open playback queue"
              className="hidden sm:flex w-9 h-9 rounded-full text-zinc-300 hover:text-white hover:bg-white/15 items-center justify-center transition"
            >
              <ListMusic className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => stopAndCloseMusicPlayer()}
              aria-label="Stop and close player"
              className="w-8 h-8 rounded-full text-zinc-400 hover:text-white hover:bg-white/15 flex items-center justify-center transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MusicFullPlayer({
  onAddToPlaylist,
  onShare,
}: {
  onAddToPlaylist: (track: MusicTrack) => void;
  onShare: (track: MusicTrack) => void;
}) {
  const navigate = useNavigate();
  const player = useMusicPlayer();
  const library = useMusicLibrary();
  const offline = useMusicOfflineCache();
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const track = player.currentTrack;

  useEffect(() => {
    setLyricsOpen(false);
  }, [track?.id]);

  if (!track || !player.fullPlayerOpen) return null;

  const liked = library.likedTracks.some((t) => t.id === track.id);
  const dur = player.duration > 0 ? player.duration : track.durationSec || 0;
  const isCachedOffline = Boolean(offline.tracks[track.id]);
  const isDownloadingOffline = Boolean(offline.downloadingTrackIds[track.id]);

  const overlay = (
    <AnimatePresence>
      <motion.div
        key="flick-music-full-player"
        initial={{ y: "100%", opacity: 0.6 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: "100%", opacity: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="fixed inset-0 z-[1000] bg-[#06070a] text-white flex flex-col overflow-hidden"
        role="dialog"
        aria-label="Now playing"
      >
        {/* Ambient blurred artwork backdrop */}
        {track.artworkLargeUrl || track.artworkUrl ? (
          <div
            className="absolute inset-0 opacity-45 blur-3xl scale-125 pointer-events-none"
            style={{
              backgroundImage: `url("${track.artworkLargeUrl || track.artworkUrl}")`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-[#07080c]/75 to-[#050608] pointer-events-none" />

        {/* Header */}
        <div className="relative z-10 flex items-center justify-between px-4 sm:px-8 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            onClick={() => setFullPlayerOpen(false)}
            aria-label="Collapse player"
            className="w-11 h-11 rounded-full bg-white/[0.12] backdrop-blur-2xl border border-white/15 hover:bg-white/20 flex items-center justify-center transition"
          >
            <ChevronDown className="w-6 h-6" />
          </button>

          <div className="text-center min-w-0 px-3">
            <div className="text-[11px] uppercase tracking-widest text-white/60 font-semibold">
              Now Playing
            </div>
            <div className="text-sm font-bold truncate">{track.genre || "Flick Music"}</div>
          </div>

          <button
            type="button"
            onClick={() => setQueueDrawerOpen(true)}
            aria-label="Open queue"
            className="w-11 h-11 rounded-full bg-white/[0.12] backdrop-blur-2xl border border-white/15 hover:bg-white/20 flex items-center justify-center transition"
          >
            <ListMusic className="w-5 h-5" />
          </button>
        </div>

        {/* Main content */}
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 sm:px-10 gap-6 sm:gap-8 min-h-0">
          {lyricsOpen ? (
            <div className="w-full max-w-[460px] h-[320px] sm:h-[390px] rounded-3xl bg-white/[0.08] border border-white/15 backdrop-blur-2xl p-4 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between px-3 pt-1 pb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-white/60">
                  LRCLIB Synced Lyrics
                </span>
                <button
                  type="button"
                  onClick={() => setLyricsOpen(false)}
                  className="text-xs font-semibold text-[#ff375f] hover:underline"
                >
                  Show artwork
                </button>
              </div>
              <SyncedLyricsView track={track} />
            </div>
          ) : (
            <motion.div
              key={track.id}
              initial={{ scale: 0.94, opacity: 0.5 }}
              animate={{ scale: player.isPlaying ? 1 : 0.94, opacity: 1 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-[320px] sm:max-w-[380px] aspect-square rounded-3xl overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.75)] ring-1 ring-white/15"
            >
              <MusicArtwork
                src={track.artworkLargeUrl || track.artworkUrl}
                alt={track.title}
                className="w-full h-full"
              />
            </motion.div>
          )}

          <div className="w-full max-w-[460px] space-y-5">
            {/* Title + Artist + Like */}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setFullPlayerOpen(false);
                    navigate(`/music/track/${track.id}`);
                  }}
                  className="text-left max-w-full flex items-center gap-1.5 group"
                >
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight truncate group-hover:text-[#ff375f] transition">
                    {track.title}
                  </h2>
                  <ArrowUpRight className="w-4 h-4 shrink-0 text-zinc-500 group-hover:text-[#ff375f] transition" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (track.artist.id) {
                      setFullPlayerOpen(false);
                      navigate(`/music/artist/${track.artist.id}`);
                    }
                  }}
                  className="mt-1 text-sm sm:text-base text-zinc-300 hover:text-white transition truncate block"
                >
                  {track.artist.name}
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  const nowLiked = toggleLikeTrack(track);
                  toast.success(nowLiked ? "Saved to Liked Songs" : "Removed from Liked Songs");
                }}
                aria-label={liked ? "Unlike track" : "Like track"}
                className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 transition ${
                  liked ? "text-[#ff375f]" : "text-zinc-300 hover:text-white"
                }`}
              >
                <Heart className={`w-6 h-6 ${liked ? "fill-[#ff375f]" : ""}`} />
              </button>
            </div>

            {player.error && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
                {player.error}
              </div>
            )}

            {/* Scrubber */}
            <div className="space-y-1.5">
              <input
                type="range"
                min={0}
                max={dur > 0 ? dur : 1}
                step={0.5}
                value={Math.min(player.currentTime, dur > 0 ? dur : 1)}
                onChange={(e) => seekMusic(Number(e.target.value))}
                aria-label="Seek track position"
                className="w-full h-1.5 accent-white cursor-pointer bg-white/20 rounded-full"
              />
              <div className="flex items-center justify-between text-xs text-white/60 tabular-nums">
                <span>{formatTrackDuration(player.currentTime)}</span>
                <span>-{formatTrackDuration(Math.max(0, dur - player.currentTime))}</span>
              </div>
            </div>

            {/* Primary transport controls */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={toggleShuffle}
                aria-label="Toggle shuffle"
                className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
                  player.shuffle ? "text-[#ff375f]" : "text-white/65 hover:text-white"
                }`}
              >
                <Shuffle className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => void playPreviousTrack()}
                aria-label="Previous track"
                className="w-12 h-12 rounded-full flex items-center justify-center text-white hover:bg-white/10 transition"
              >
                <SkipBack className="w-6 h-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={player.isPlaying ? "Pause" : "Play"}
                className="w-16 h-16 rounded-full bg-white text-black flex items-center justify-center shadow-[0_12px_36px_rgba(255,255,255,0.28)] hover:opacity-95 active:scale-95 transition"
              >
                {player.isBuffering ? (
                  <Loader2 className="w-7 h-7 animate-spin" />
                ) : player.isPlaying ? (
                  <Pause className="w-7 h-7 fill-current" />
                ) : (
                  <Play className="w-7 h-7 fill-current translate-x-[2px]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void playNextTrack()}
                aria-label="Next track"
                className="w-12 h-12 rounded-full flex items-center justify-center text-white hover:bg-white/10 transition"
              >
                <SkipForward className="w-6 h-6 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => cycleRepeat()}
                aria-label={`Repeat mode: ${player.repeat}`}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
                  player.repeat !== "off" ? "text-[#ff375f]" : "text-white/65 hover:text-white"
                }`}
              >
                {player.repeat === "one" ? (
                  <Repeat1 className="w-5 h-5" />
                ) : (
                  <Repeat className="w-5 h-5" />
                )}
              </button>
            </div>

            {/* Secondary actions & desktop volume */}
            <div className="flex items-center justify-between pt-2 border-t border-white/10 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLyricsOpen((v) => !v)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium transition ${
                    lyricsOpen
                      ? "bg-[#ff375f]/20 text-[#ff375f]"
                      : "text-white/75 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <AlignLeft className="w-4 h-4" />
                  <span>Lyrics</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAddToPlaylist(track)}
                  className="flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium text-white/75 hover:text-white hover:bg-white/10 transition"
                >
                  <ListPlus className="w-4 h-4" />
                  <span>Playlist</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!track.streamable) {
                      toast.error("This track is unavailable for offline download.");
                      return;
                    }
                    if (isDownloadingOffline) return;
                    if (isCachedOffline) {
                      await removeOfflineTrack(track.id);
                      toast.success("Removed from offline downloads");
                      return;
                    }
                    toast(`Downloading "${track.title}" for offline play…`);
                    const ok = await downloadTrackOffline(track);
                    if (ok) {
                      toast.success(`Downloaded "${track.title}" for offline & Cache Mode`);
                    } else {
                      toast.error("Could not download track. Check connection and retry.");
                    }
                  }}
                  aria-label={isCachedOffline ? "Downloaded offline" : "Download offline"}
                  title={
                    isCachedOffline
                      ? "Saved for offline / Cache Mode (tap to remove)"
                      : "Download for offline / Cache Mode"
                  }
                  className={`flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium transition ${
                    isCachedOffline
                      ? "bg-emerald-500/20 text-emerald-300"
                      : isDownloadingOffline
                        ? "bg-[#ff375f]/20 text-[#ff375f]"
                        : "text-white/75 hover:text-white hover:bg-white/10"
                  }`}
                >
                  {isDownloadingOffline ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#ff375f]" />
                  ) : isCachedOffline ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>
                    {isDownloadingOffline
                      ? "Downloading…"
                      : isCachedOffline
                        ? "Downloaded"
                        : "Download"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onShare(track)}
                  className="flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium text-white/75 hover:text-white hover:bg-white/10 transition"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share</span>
                </button>
              </div>

              <div className="hidden sm:flex items-center gap-2 w-32">
                <button
                  type="button"
                  onClick={toggleMusicMute}
                  aria-label={player.muted ? "Unmute" : "Mute"}
                  className="text-white/70 hover:text-white"
                >
                  {player.muted || player.volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={player.muted ? 0 : player.volume}
                  onChange={(e) => setMusicVolume(Number(e.target.value))}
                  aria-label="Volume"
                  className="w-full h-1 accent-white cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );

  return typeof document !== "undefined" ? createPortal(overlay, document.body) : overlay;
}

export function MusicQueueDrawer() {
  const player = useMusicPlayer();
  if (!player.queueDrawerOpen) return null;

  const drawer = (
    <div className="fixed inset-0 z-[1010] flex justify-end">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => setQueueDrawerOpen(false)}
      />
      <aside className="relative w-full max-w-md bg-[#111319]/90 backdrop-blur-3xl text-white h-full flex flex-col border-l border-white/15 shadow-2xl">
        <div className="flex items-center justify-between px-4 py-4 border-b border-white/10">
          <div>
            <h3 className="text-base font-bold">Playback Queue</h3>
            <p className="text-xs text-zinc-400 tabular-nums">
              {player.queue.length} track{player.queue.length === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleShuffle}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                player.shuffle ? "bg-[#C5E863]/20 text-[#C5E863]" : "text-zinc-400 hover:bg-white/10"
              }`}
            >
              Shuffle
            </button>
            <button
              type="button"
              onClick={() => {
                clearQueue();
                toast.info("Queue cleared");
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/10"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => setQueueDrawerOpen(false)}
              aria-label="Close queue"
              className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          {player.queue.length === 0 ? (
            <div className="py-16 text-center text-sm text-zinc-500">
              Your queue is empty. Play a song to get started.
            </div>
          ) : (
            player.queue.map((t, i) => {
              const isCurrent = i === player.queueIndex;
              return (
                <div
                  key={`${t.id}-${i}`}
                  className={`flex items-center gap-2.5 p-2 rounded-xl transition ${
                    isCurrent ? "bg-white/10" : "hover:bg-white/[0.05]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void playTrack(t)}
                    className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                  >
                    <MusicArtwork src={t.artworkUrl} alt={t.title} className="w-10 h-10 rounded-lg shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-sm font-medium truncate ${
                          isCurrent ? "text-[#C5E863]" : "text-white"
                        }`}
                      >
                        {t.title}
                      </div>
                      <div className="text-xs text-zinc-400 truncate">{t.artist.name}</div>
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={i === 0}
                      onClick={() => moveInQueue(i, i - 1)}
                      aria-label="Move up"
                      className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400 disabled:opacity-25"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={i === player.queue.length - 1}
                      onClick={() => moveInQueue(i, i + 1)}
                      aria-label="Move down"
                      className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-zinc-400 disabled:opacity-25"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => removeFromQueue(t.id)}
                        aria-label="Remove from queue"
                        className="w-8 h-8 rounded-lg hover:bg-rose-500/20 flex items-center justify-center text-zinc-400 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(drawer, document.body) : drawer;
}

export function AddToPlaylistModal({
  track,
  onClose,
}: {
  track: MusicTrack | null;
  onClose: () => void;
}) {
  const library = useMusicLibrary();
  const [newName, setNewName] = useState("");
  if (!track) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const pl = createUserPlaylist(newName);
    addTrackToPlaylist(pl.id, track);
    toast.success(`Added to "${pl.name}"`);
    setNewName("");
    onClose();
  };

  const modal = (
    <div className="fixed inset-0 z-[1020] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#14171f]/95 backdrop-blur-2xl border border-white/15 text-white p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="text-base font-bold">Add to playlist</h3>
            <p className="text-xs text-zinc-400 truncate">{track.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name"
            maxLength={80}
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#ff375f]/60"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="px-4 py-2.5 rounded-xl bg-[#ff375f] text-white text-sm font-semibold disabled:opacity-40 flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Create
          </button>
        </form>

        <div className="max-h-60 overflow-y-auto space-y-1">
          {library.userPlaylists.length === 0 ? (
            <p className="text-xs text-zinc-500 text-center py-6">
              Create your first personal playlist above.
            </p>
          ) : (
            library.userPlaylists.map((pl) => {
              const hasTrack = pl.tracks.some((t) => t.id === track.id);
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    if (hasTrack) {
                      toast.info(`Already in "${pl.name}"`);
                      return;
                    }
                    addTrackToPlaylist(pl.id, track);
                    toast.success(`Added to "${pl.name}"`);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-white/[0.06] text-left transition"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{pl.name}</div>
                    <div className="text-xs text-zinc-500 tabular-nums">
                      {pl.tracks.length} track{pl.tracks.length === 1 ? "" : "s"}
                    </div>
                  </div>
                  {hasTrack && <Check className="w-4 h-4 text-[#ff375f] shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

export function ShareMusicModal({
  payload,
  onClose,
}: {
  payload: MusicSharePayload | null;
  onClose: () => void;
}) {
  const { user, profile } = useAuth();
  const [friends, setFriends] = useState<Array<{ id: string; display_name: string; handle: string; avatar_url: string | null }>>([]);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  useEffect(() => {
    if (!payload || !user) return;
    setLoading(true);
    let active = true;
    void Promise.all([
      supabase
        .from("profiles")
        .select("id, display_name, handle, avatar_url")
        .neq("id", user.id)
        .limit(30),
      listUserGroups(user.id).catch(() => [] as GroupRecord[]),
    ]).then(([profRes, grpRes]) => {
      if (!active) return;
      setFriends((profRes.data || []) as Array<{ id: string; display_name: string; handle: string; avatar_url: string | null }>);
      setGroups(grpRes || []);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [payload, user]);

  if (!payload) return null;

  const encoded = encodeMusicShareMessage(payload);

  const shareToDm = async (recipientId: string, name: string) => {
    if (!user) return;
    setSendingTo(`dm:${recipientId}`);
    try {
      const { data: inserted, error } = await supabase
        .from("messages")
        .insert({
          sender_id: user.id,
          recipient_id: recipientId,
          content: encoded,
          media_type: "none",
        })
        .select("id, sender_id, recipient_id, content, created_at, media_type, media_url")
        .single();
      if (error) throw error;
      try {
        const ch = supabase.channel(`flick-user-stream-${recipientId}`);
        await ch.send({
          type: "broadcast",
          event: "new-message",
          payload: {
            ...(inserted || {
              id: `music-${Date.now()}`,
              sender_id: user.id,
              recipient_id: recipientId,
              content: encoded,
              media_type: "none",
              created_at: new Date().toISOString(),
            }),
            senderName: profile?.display_name || "Flick User",
            senderHandle: profile?.handle || "user",
            senderAvatar: profile?.avatar_url ?? null,
          },
        });
      } catch {
        /* fallback: Supabase postgres_changes/poll still delivers */
      }
      toast.success(`Shared with ${name}`);
      onClose();
    } catch {
      toast.error("Could not send music preview.");
    } finally {
      setSendingTo(null);
    }
  };

  const shareToGroup = async (group: GroupRecord) => {
    if (!user) return;
    setSendingTo(`grp:${group.id}`);
    try {
      await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || "Member",
        senderHandle: profile?.handle || "member",
        senderAvatarUrl: profile?.avatar_url ?? null,
        content: encoded,
        mediaType: null,
      });
      toast.success(`Shared in ${group.name}`);
      onClose();
    } catch {
      toast.error("Could not share to group.");
    } finally {
      setSendingTo(null);
    }
  };

  const shareModal = (
    <div className="fixed inset-0 z-[1020] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#14171d] border border-white/10 text-white p-5 space-y-4 shadow-2xl max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">Share in Flick</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.05]">
          <MusicArtwork
            src={payload.artworkUrl}
            alt={payload.title}
            className="w-12 h-12 rounded-xl shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold truncate">{payload.title}</div>
            <div className="text-xs text-zinc-400 truncate">{payload.subtitle}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              const path =
                payload.kind === "artist"
                  ? `/music/artist/${payload.id}`
                  : payload.kind === "playlist"
                    ? `/music/playlist/${payload.id}`
                    : payload.kind === "room"
                      ? `/music/rooms?room=${encodeURIComponent(payload.id)}`
                      : `/music/track/${payload.id}`;
              const origin =
                typeof window !== "undefined" && window.location.origin.startsWith("http")
                  ? window.location.origin
                  : "https://itzflick.vercel.app";
              const url = `${origin}${path}`;
              void navigator.clipboard
                ?.writeText(url)
                .then(() => toast.success("Deep link copied!"))
                .catch(() => toast.error("Could not copy link."));
            }}
            aria-label="Copy deep link"
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy link</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-4">
          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#C5E863]" />
            </div>
          ) : (
            <>
              {groups.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-zinc-400 px-1">Groups</div>
                  {groups.map((g) => (
                    <div key={g.id} className="flex items-center justify-between gap-3 px-2 py-2 rounded-xl hover:bg-white/[0.05]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-[#C5E863]/15 grid place-items-center text-base shrink-0">
                          {g.avatarEmoji || "👥"}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{g.name}</div>
                          <div className="text-xs text-zinc-500 tabular-nums">
                            {g.memberIds.length} members
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={sendingTo !== null}
                        onClick={() => void shareToGroup(g)}
                        className="px-3.5 py-1.5 rounded-full bg-[#C5E863] text-[#090a0c] text-xs font-semibold shrink-0 disabled:opacity-50"
                      >
                        {sendingTo === `grp:${g.id}` ? "Sending…" : "Send"}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-zinc-400 px-1">People on Flick</div>
                {friends.map((f) => (
                  <div key={f.id} className="flex items-center justify-between gap-3 px-2 py-2 rounded-xl hover:bg-white/[0.05]">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar url={f.avatar_url} name={f.display_name} size={36} />
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{f.display_name}</div>
                        <div className="text-xs text-zinc-500 truncate">@{f.handle}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={sendingTo !== null}
                      onClick={() => void shareToDm(f.id, f.display_name)}
                      className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-[#C5E863] hover:text-[#090a0c] text-xs font-semibold shrink-0 transition disabled:opacity-50"
                    >
                      {sendingTo === `dm:${f.id}` ? "Sending…" : "Send"}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(shareModal, document.body) : shareModal;
}
