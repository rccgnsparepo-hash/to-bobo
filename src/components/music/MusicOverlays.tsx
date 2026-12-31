import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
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
import { formatTrackDuration } from "@/lib/music/audiusClient";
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
    <div className="shrink-0 z-40 px-2.5 sm:px-4 pb-2 lg:pb-3 pointer-events-none">
      <div className="pointer-events-auto relative rounded-2xl bg-[#161920]/95 backdrop-blur-xl border border-white/[0.08] shadow-2xl overflow-hidden">
        {/* Progress bar hairline */}
        <div className="absolute top-0 inset-x-0 h-[2px] bg-white/10">
          <div
            className="h-full bg-[#C5E863] transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="flex items-center gap-3 px-3 py-2.5">
          <button
            type="button"
            onClick={() => setFullPlayerOpen(true)}
            className="flex items-center gap-3 flex-1 min-w-0 text-left focus-visible:outline-none"
            aria-label="Open full-screen music player"
          >
            <MusicArtwork
              src={track.artworkUrl}
              alt={track.title}
              className="w-11 h-11 rounded-xl shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-white truncate">{track.title}</div>
              <div className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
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

          <div className="flex items-center gap-1 shrink-0">
            <span className="hidden md:inline text-xs tabular-nums text-zinc-500 mr-2">
              {formatTrackDuration(player.currentTime)} / {formatTrackDuration(player.duration)}
            </span>
            <button
              type="button"
              onClick={() => void togglePlayPause()}
              aria-label={player.isPlaying ? "Pause" : "Play"}
              className="w-11 h-11 rounded-full bg-[#C5E863] text-[#090a0c] flex items-center justify-center hover:opacity-90 active:scale-95 transition"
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
              className="w-10 h-10 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition"
            >
              <SkipForward className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => setQueueDrawerOpen(true)}
              aria-label="Open playback queue"
              className="hidden sm:flex w-10 h-10 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 items-center justify-center transition"
            >
              <ListMusic className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => stopAndCloseMusicPlayer()}
              aria-label="Stop and close player"
              className="w-9 h-9 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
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
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const track = player.currentTrack;

  useEffect(() => {
    setLyricsOpen(false);
  }, [track?.id]);

  if (!track || !player.fullPlayerOpen) return null;

  const liked = library.likedTracks.some((t) => t.id === track.id);
  const dur = player.duration > 0 ? player.duration : track.durationSec || 0;

  return (
    <AnimatePresence>
      <motion.div
        key="flick-music-full-player"
        initial={{ y: "100%", opacity: 0.6 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: "100%", opacity: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="fixed inset-0 z-[90] bg-[#090a0c] text-white flex flex-col overflow-hidden"
        role="dialog"
        aria-label="Now playing"
      >
        {/* Ambient blurred artwork backdrop */}
        {track.artworkLargeUrl || track.artworkUrl ? (
          <div
            className="absolute inset-0 opacity-30 blur-3xl scale-125 pointer-events-none"
            style={{
              backgroundImage: `url("${track.artworkLargeUrl || track.artworkUrl}")`,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-b from-[#090a0c]/75 via-[#090a0c]/88 to-[#090a0c] pointer-events-none" />

        {/* Header */}
        <div className="relative z-10 flex items-center justify-between px-4 sm:px-8 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            onClick={() => setFullPlayerOpen(false)}
            aria-label="Collapse player"
            className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center transition"
          >
            <ChevronDown className="w-6 h-6" />
          </button>

          <div className="text-center min-w-0 px-3">
            <div className="text-xs text-zinc-400">Now Playing</div>
            <div className="text-sm font-semibold truncate">{track.genre || "Flick Music"}</div>
          </div>

          <button
            type="button"
            onClick={() => setQueueDrawerOpen(true)}
            aria-label="Open queue"
            className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center transition"
          >
            <ListMusic className="w-5 h-5" />
          </button>
        </div>

        {/* Main content */}
        <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 sm:px-10 gap-6 sm:gap-8 min-h-0">
          {lyricsOpen ? (
            <div className="w-full max-w-[460px] h-[300px] sm:h-[360px] rounded-3xl bg-white/[0.06] border border-white/10 backdrop-blur-xl p-6 overflow-y-auto flex flex-col">
              <div className="flex items-center justify-between mb-4">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Lyrics
                </span>
                <button
                  type="button"
                  onClick={() => setLyricsOpen(false)}
                  className="text-xs text-[#C5E863] hover:underline"
                >
                  Show artwork
                </button>
              </div>
              {track.lyrics?.trim() ? (
                <p className="whitespace-pre-wrap text-base leading-relaxed text-zinc-100">
                  {track.lyrics.trim()}
                </p>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2">
                  <AlignLeft className="w-7 h-7 text-zinc-500" />
                  <p className="text-sm font-semibold text-zinc-200">
                    Lyrics aren&apos;t provided for this track
                  </p>
                  <p className="text-xs text-zinc-400 max-w-[260px]">
                    No licensed lyrics metadata was included with this song.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <motion.div
              key={track.id}
              initial={{ scale: 0.94, opacity: 0.5 }}
              animate={{ scale: player.isPlaying ? 1 : 0.96, opacity: 1 }}
              transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-[320px] sm:max-w-[380px] aspect-square rounded-3xl overflow-hidden shadow-[0_30px_80px_rgba(0,0,0,0.65)]"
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
                  <h2 className="text-xl sm:text-2xl font-bold tracking-tight truncate group-hover:text-[#C5E863] transition">
                    {track.title}
                  </h2>
                  <ArrowUpRight className="w-4 h-4 shrink-0 text-zinc-500 group-hover:text-[#C5E863] transition" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (track.artist.id) {
                      setFullPlayerOpen(false);
                      navigate(`/music/artist/${track.artist.id}`);
                    }
                  }}
                  className="mt-1 text-sm sm:text-base text-zinc-400 hover:text-white transition truncate block"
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
                  liked ? "text-[#C5E863]" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Heart className={`w-6 h-6 ${liked ? "fill-[#C5E863]" : ""}`} />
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
                className="w-full h-1.5 accent-[#C5E863] cursor-pointer bg-white/15 rounded-full"
              />
              <div className="flex items-center justify-between text-xs text-zinc-400 tabular-nums">
                <span>{formatTrackDuration(player.currentTime)}</span>
                <span>{formatTrackDuration(dur)}</span>
              </div>
            </div>

            {/* Primary transport controls */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={toggleShuffle}
                aria-label="Toggle shuffle"
                className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
                  player.shuffle ? "text-[#C5E863]" : "text-zinc-400 hover:text-white"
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
                className="w-16 h-16 rounded-full bg-[#C5E863] text-[#090a0c] flex items-center justify-center shadow-lg shadow-[#C5E863]/20 hover:opacity-95 active:scale-95 transition"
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
                  player.repeat !== "off" ? "text-[#C5E863]" : "text-zinc-400 hover:text-white"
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
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition ${
                    lyricsOpen
                      ? "bg-[#C5E863]/20 text-[#C5E863]"
                      : "text-zinc-300 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <AlignLeft className="w-4 h-4" />
                  <span>Lyrics</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAddToPlaylist(track)}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition"
                >
                  <ListPlus className="w-4 h-4" />
                  <span>Playlist</span>
                </button>
                <button
                  type="button"
                  onClick={() => onShare(track)}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition"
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
                  className="text-zinc-400 hover:text-white"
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
                  className="w-full h-1 accent-[#C5E863] cursor-pointer"
                />
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}

export function MusicQueueDrawer() {
  const player = useMusicPlayer();
  if (!player.queueDrawerOpen) return null;

  return (
    <div className="fixed inset-0 z-[95] flex justify-end">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => setQueueDrawerOpen(false)}
      />
      <aside className="relative w-full max-w-md bg-[#111318] text-white h-full flex flex-col border-l border-white/10 shadow-2xl">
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

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#14171d] border border-white/10 text-white p-5 space-y-4 shadow-2xl">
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
            className="flex-1 px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#C5E863]/60"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="px-4 py-2.5 rounded-xl bg-[#C5E863] text-[#090a0c] text-sm font-semibold disabled:opacity-40 flex items-center gap-1.5"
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
                  {hasTrack && <Check className="w-4 h-4 text-[#C5E863] shrink-0" />}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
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
      const { error } = await supabase.from("messages").insert({
        sender_id: user.id,
        recipient_id: recipientId,
        content: encoded,
        media_type: "none",
      });
      if (error) throw error;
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
        groupId: group.id,
        senderId: user.id,
        senderName: profile?.display_name || "Member",
        senderHandle: profile?.handle || "member",
        senderAvatarUrl: profile?.avatar_url ?? null,
        content: encoded,
        mediaType: "none",
      });
      toast.success(`Shared in ${group.name}`);
      onClose();
    } catch {
      toast.error("Could not share to group.");
    } finally {
      setSendingTo(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4">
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
}
