import { useEffect, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Heart,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Share2,
  AlertCircle,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import {
  fetchTrackById,
  formatCompactCount,
  formatTrackDuration,
} from "@/lib/music/audiusClient";
import { toggleLikeTrack, useMusicLibrary } from "@/lib/music/musicLibraryStore";
import {
  downloadTrackOffline,
  getOfflineTrack,
  removeOfflineTrack,
  useMusicOfflineCache,
} from "@/lib/music/musicOfflineCache";
import {
  addToQueue,
  playTrack,
  togglePlayPause,
  useMusicPlayer,
} from "@/lib/music/musicPlayerEngine";
import type { MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export default function MusicTrackPage() {
  const { trackId = "" } = useParams();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const player = useMusicPlayer();
  const library = useMusicLibrary();
  const offline = useMusicOfflineCache();

  const [track, setTrack] = useState<MusicTrack | null>(() =>
    trackId ? getOfflineTrack(trackId) : null,
  );
  const [loading, setLoading] = useState(() => !(trackId && getOfflineTrack(trackId)));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!trackId) return;
    const controller = new AbortController();
    const cached = getOfflineTrack(trackId);
    if (cached) setTrack(cached);
    setLoading(!cached);
    setError(null);

    fetchTrackById(trackId, controller.signal)
      .then((t) => {
        if (controller.signal.aborted) return;
        setTrack(t);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const fallback = getOfflineTrack(trackId);
        if (fallback) {
          setTrack(fallback);
          setError(null);
        } else {
          setError(err instanceof Error ? err.message : "Could not load track details.");
        }
        setLoading(false);
      });

    return () => controller.abort();
  }, [trackId]);

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#ff375f]" />
        <span className="text-sm">Loading track…</span>
      </div>
    );
  }

  if (error || !track) {
    return (
      <div className="rounded-3xl bg-white/[0.05] backdrop-blur-xl border border-white/10 p-8 space-y-3">
        <p className="text-lg font-bold text-white">Track unavailable</p>
        <p className="text-sm text-zinc-400">{error || "We could not find this track."}</p>
        <Link to="/music" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#ff375f]">
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Music Home</span>
        </Link>
      </div>
    );
  }

  const isCurrent = player.currentTrack?.id === track.id;
  const isPlaying = isCurrent && player.isPlaying;
  const liked = library.likedTracks.some((t) => t.id === track.id);
  const isCachedOffline = Boolean(offline.tracks[track.id]);
  const isDownloadingOffline = Boolean(offline.downloadingTrackIds[track.id]);

  const handleToggleOffline = async () => {
    if (!track.streamable || isDownloadingOffline) return;
    if (isCachedOffline) {
      await removeOfflineTrack(track.id);
      toast.success("Removed from offline cache");
      return;
    }
    const ok = await downloadTrackOffline(track);
    if (ok) {
      toast.success(`Downloaded "${track.title}" for Cache Mode & offline play`);
    } else {
      toast.error("Could not download song. Check your connection.");
    }
  };

  return (
    <div className="relative space-y-8">
      {(track.artworkLargeUrl || track.artworkUrl) && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-x-0 top-0 h-[400px] opacity-30 blur-3xl -z-0"
          style={{
            backgroundImage: `url("${track.artworkLargeUrl || track.artworkUrl}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}

      <Link
        to="/music"
        className="relative z-10 inline-flex items-center gap-1.5 text-sm text-zinc-300 hover:text-white transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </Link>

      <div className="relative z-10 grid grid-cols-1 md:grid-cols-[280px_1fr] gap-8 items-start">
        <div className="aspect-square w-full max-w-[280px] rounded-3xl overflow-hidden shadow-[0_28px_80px_rgba(0,0,0,0.75)] ring-1 ring-white/15 mx-auto md:mx-0">
          <MusicArtwork
            src={track.artworkLargeUrl || track.artworkUrl}
            alt={track.title}
            className="w-full h-full"
          />
        </div>

        <div className="space-y-5 min-w-0">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#ff375f]">
              {track.genre || "Single"} · Flick Music
            </p>
            <h1 className="mt-1.5 text-3xl sm:text-4xl font-black tracking-tight text-white">
              {track.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-300">
              <Link
                to={track.artist.id ? `/music/artist/${track.artist.id}` : "/music"}
                className="font-semibold text-white hover:text-[#ff375f]"
              >
                {track.artist.name}
              </Link>
              <span className="text-zinc-500">·</span>
              <span className="tabular-nums">{formatTrackDuration(track.durationSec)}</span>
              {typeof track.playCount === "number" && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="tabular-nums">{formatCompactCount(track.playCount)} plays</span>
                </>
              )}
              {typeof track.favoriteCount === "number" && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="tabular-nums">
                    {formatCompactCount(track.favoriteCount)} likes
                  </span>
                </>
              )}
            </div>
          </div>

          {!track.streamable && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/20 p-4 flex items-center gap-2.5 text-sm text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                {track.isGated
                  ? "This release is gated and cannot be streamed inside Flick."
                  : "This track is currently unavailable for streaming."}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!track.streamable}
              onClick={() => {
                if (isCurrent) void togglePlayPause();
                else void playTrack(track);
              }}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white hover:bg-zinc-100 disabled:opacity-40 text-[#08090c] font-bold text-sm transition shadow-xl"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-4 h-4 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play Track</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                const nowLiked = toggleLikeTrack(track);
                toast.success(nowLiked ? "Added to Liked Songs" : "Removed from Liked Songs");
              }}
              className={`inline-flex items-center gap-2 px-4 py-3 rounded-full backdrop-blur-xl border text-sm font-semibold transition ${
                liked
                  ? "bg-[#ff375f]/20 border-[#ff375f]/40 text-[#ff375f]"
                  : "bg-white/[0.1] border-white/15 hover:bg-white/20 text-white"
              }`}
            >
              <Heart className={`w-4 h-4 ${liked ? "fill-[#ff375f]" : ""}`} />
              <span>{liked ? "Liked" : "Like"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                addToQueue(track);
                toast.success("Added to queue");
              }}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/[0.1] hover:bg-white/20 backdrop-blur-xl border border-white/15 text-sm font-semibold text-white"
            >
              <ListPlus className="w-4 h-4" />
              <span>Queue</span>
            </button>

            {track.streamable && (
              <button
                type="button"
                onClick={() => void handleToggleOffline()}
                className={`inline-flex items-center gap-2 px-4 py-3 rounded-full backdrop-blur-xl border text-sm font-semibold transition ${
                  isCachedOffline
                    ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                    : "bg-white/[0.1] border-white/15 hover:bg-white/20 text-white"
                }`}
              >
                {isDownloadingOffline ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Downloading…</span>
                  </>
                ) : isCachedOffline ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Downloaded</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Download</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => openAddToPlaylist(track)}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/[0.1] hover:bg-white/20 backdrop-blur-xl border border-white/15 text-sm font-semibold text-white"
            >
              <ListPlus className="w-4 h-4 text-[#ff375f]" />
              <span>Add to playlist</span>
            </button>

            <button
              type="button"
              onClick={() =>
                openShare({
                  kind: "track",
                  id: track.id,
                  provider: track.provider,
                  title: track.title,
                  subtitle: track.artist.name,
                  artworkUrl: track.artworkUrl,
                  durationSec: track.durationSec,
                })
              }
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/[0.1] hover:bg-white/20 backdrop-blur-xl border border-white/15 text-sm font-semibold text-white"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>

            {track.permalink && (
              <a
                href={track.permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/10 text-sm text-zinc-300"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Source link</span>
              </a>
            )}
          </div>

          {track.description && (
            <div className="pt-3 border-t border-white/[0.07]">
              <h2 className="text-sm font-semibold text-zinc-400 mb-1.5">About this track</h2>
              <p className="text-sm text-zinc-200 whitespace-pre-wrap leading-relaxed max-w-2xl">
                {track.description}
              </p>
            </div>
          )}

          {track.tags && track.tags.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {track.tags.map((tag) => (
                <Link
                  key={tag}
                  to={`/music/search?q=${encodeURIComponent(tag)}`}
                  className="text-xs text-zinc-400 hover:text-[#ff375f] transition"
                >
                  #{tag}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
