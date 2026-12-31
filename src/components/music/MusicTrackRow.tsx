import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Download,
  Heart,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Share2,
  Trash2,
  UserRound,
  ListEnd,
  Info,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { formatCompactCount, formatTrackDuration } from "@/lib/music/audiusClient";
import { toggleLikeTrack, useMusicLibrary } from "@/lib/music/musicLibraryStore";
import {
  downloadTrackOffline,
  removeOfflineTrack,
  useMusicOfflineCache,
} from "@/lib/music/musicOfflineCache";
import {
  addToQueue,
  playTrack,
  playTrackNext,
  togglePlayPause,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import type { MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export function MusicTrackRow({
  track,
  index,
  queueContext,
  onAddToPlaylist,
  onShare,
  trailingExtra,
}: {
  track: MusicTrack;
  index?: number;
  queueContext?: MusicTrack[];
  onAddToPlaylist?: (track: MusicTrack) => void;
  onShare?: (track: MusicTrack) => void;
  trailingExtra?: React.ReactNode;
}) {
  const navigate = useNavigate();
  const player = useMusicPlayer();
  const library = useMusicLibrary();
  const offline = useMusicOfflineCache();
  const [menuOpen, setMenuOpen] = useState(false);

  const isCurrent = player.currentTrack?.id === track.id;
  const isPlayingCurrent = isCurrent && player.isPlaying;
  const liked = library.likedTracks.some((t) => t.id === track.id);
  const isCachedOffline = Boolean(offline.tracks[track.id]);
  const isDownloadingOffline = Boolean(offline.downloadingTrackIds[track.id]);

  const handleToggleOffline = async () => {
    if (!track.streamable) {
      toast.error("This track cannot be downloaded for offline listening.");
      return;
    }
    if (isDownloadingOffline) return;
    if (isCachedOffline) {
      await removeOfflineTrack(track.id);
      toast.success("Removed from offline cache");
      return;
    }
    const ok = await downloadTrackOffline(track);
    if (ok) {
      toast.success(`Downloaded "${track.title}" for Cache Mode & offline play`);
    } else {
      toast.error("Could not download song. Check your connection and try again.");
    }
  };

  const handlePlay = () => {
    if (isCurrent) {
      void togglePlayPause();
      return;
    }
    void playTrack(track, { queue: queueContext });
  };

  return (
    <div
      className={`group relative flex items-center gap-3 px-2.5 sm:px-3 py-2.5 rounded-2xl transition-colors ${
        isCurrent
          ? "bg-white/[0.11] backdrop-blur-xl border border-white/[0.12]"
          : "hover:bg-white/[0.06] border border-transparent"
      }`}
    >
      {/* Optional index or play affordance */}
      {typeof index === "number" && (
        <span className="hidden sm:flex w-6 shrink-0 items-center justify-center text-xs tabular-nums text-zinc-500">
          {isPlayingCurrent ? (
            <span className="inline-flex items-end gap-[2px] h-3" aria-label="Playing">
              <span className="w-[2px] h-full bg-[#ff375f] rounded-full animate-pulse" />
              <span className="w-[2px] h-2/3 bg-[#ff375f] rounded-full" />
              <span className="w-[2px] h-4/5 bg-[#ff375f] rounded-full animate-pulse" />
            </span>
          ) : (
            index + 1
          )}
        </span>
      )}

      {/* Artwork + play button */}
      <button
        type="button"
        onClick={handlePlay}
        aria-label={isPlayingCurrent ? `Pause ${track.title}` : `Play ${track.title}`}
        className="relative w-12 h-12 rounded-lg overflow-hidden shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C5E863]"
      >
        <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
        <span
          className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
            isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          {isPlayingCurrent ? (
            <Pause className="w-5 h-5 text-[#ff375f] fill-[#ff375f]" />
          ) : (
            <Play className="w-5 h-5 text-white fill-white translate-x-[1px]" />
          )}
        </span>
      </button>

      {/* Track info */}
      <div className="flex-1 min-w-0">
        <button
          type="button"
          onClick={handlePlay}
          className={`block max-w-full truncate text-left text-[14.5px] font-semibold leading-tight transition ${
            isCurrent ? "text-[#ff375f]" : "text-white hover:text-[#ff6482]"
          }`}
        >
          {track.title}
        </button>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400 truncate">
          <button
            type="button"
            onClick={() => {
              if (track.artist.id) navigate(`/music/artist/${track.artist.id}`);
            }}
            className="hover:text-white hover:underline truncate"
          >
            {track.artist.name}
          </button>
          {track.genre && (
            <>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="truncate hidden sm:inline">{track.genre}</span>
            </>
          )}
          {typeof track.playCount === "number" && track.playCount > 0 && (
            <>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="tabular-nums hidden md:inline">
                {formatCompactCount(track.playCount)} plays
              </span>
            </>
          )}
          {track.isGated || track.playbackStatus === "gated" ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300 shrink-0">Gated</span>
            </>
          ) : !track.streamable ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-300 shrink-0">Unavailable</span>
            </>
          ) : null}
        </div>
      </div>

      {trailingExtra}

      {/* Duration */}
      <span className="text-xs text-zinc-500 tabular-nums shrink-0 hidden sm:inline w-11 text-right">
        {formatTrackDuration(track.durationSec)}
      </span>

      {/* Offline Download */}
      {track.streamable && (
        <button
          type="button"
          onClick={() => void handleToggleOffline()}
          aria-label={
            isDownloadingOffline
              ? `Downloading ${track.title}`
              : isCachedOffline
                ? `Remove offline download for ${track.title}`
                : `Download ${track.title} for offline listening`
          }
          title={
            isCachedOffline
              ? "Downloaded for offline / Cache Mode (tap to remove)"
              : "Download for offline / Cache Mode"
          }
          className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition ${
            isCachedOffline
              ? "text-emerald-400 hover:bg-emerald-500/10"
              : isDownloadingOffline
                ? "text-[#ff375f]"
                : "text-zinc-500 hover:text-white"
          }`}
        >
          {isDownloadingOffline ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isCachedOffline ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <Download className="w-4 h-4" />
          )}
        </button>
      )}

      {/* Like */}
      <button
        type="button"
        onClick={() => {
          const nowLiked = toggleLikeTrack(track);
          toast.success(nowLiked ? "Added to Liked Songs" : "Removed from Liked Songs");
        }}
        aria-label={liked ? "Unlike song" : "Like song"}
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition ${
          liked ? "text-[#ff375f]" : "text-zinc-500 hover:text-white"
        }`}
      >
        <Heart className={`w-4 h-4 ${liked ? "fill-[#ff375f]" : ""}`} />
      </button>

      {/* More actions */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={`More actions for ${track.title}`}
          className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {menuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setMenuOpen(false)}
              aria-hidden="true"
            />
            <div className="absolute right-0 top-11 z-50 w-52 rounded-2xl bg-[#161922]/95 backdrop-blur-2xl border border-white/15 shadow-2xl p-1.5 text-sm text-zinc-200">
              <button
                type="button"
                onClick={() => {
                  playTrackNext(track);
                  toast.success("Playing next");
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
              >
                <ListEnd className="w-4 h-4 text-zinc-400" />
                <span>Play next</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  addToQueue(track);
                  toast.success("Added to queue");
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
              >
                <ListPlus className="w-4 h-4 text-zinc-400" />
                <span>Add to queue</span>
              </button>
              {onAddToPlaylist && (
                <button
                  type="button"
                  onClick={() => {
                    onAddToPlaylist(track);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
                >
                  <ListPlus className="w-4 h-4 text-[#C5E863]" />
                  <span>Add to playlist</span>
                </button>
              )}
              {track.streamable && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void handleToggleOffline();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
                >
                  {isCachedOffline ? (
                    <>
                      <Trash2 className="w-4 h-4 text-emerald-400" />
                      <span>Remove offline copy</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 text-zinc-400" />
                      <span>{isDownloadingOffline ? "Downloading…" : "Download offline"}</span>
                    </>
                  )}
                </button>
              )}
              {onShare && (
                <button
                  type="button"
                  onClick={() => {
                    onShare(track);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
                >
                  <Share2 className="w-4 h-4 text-zinc-400" />
                  <span>Share in Flick</span>
                </button>
              )}
              {track.artist.id && (
                <button
                  type="button"
                  onClick={() => {
                    navigate(`/music/artist/${track.artist.id}`);
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
                >
                  <UserRound className="w-4 h-4 text-zinc-400" />
                  <span>View artist</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  navigate(`/music/track/${track.id}`);
                  setMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-white/10 text-left"
              >
                <Info className="w-4 h-4 text-zinc-400" />
                <span>Track details</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
