import { useEffect, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowLeft,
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

  const [track, setTrack] = useState<MusicTrack | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!trackId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchTrackById(trackId, controller.signal)
      .then((t) => {
        if (controller.signal.aborted) return;
        setTrack(t);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load track details.");
        setLoading(false);
      });

    return () => controller.abort();
  }, [trackId]);

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#C5E863]" />
        <span className="text-sm">Loading track…</span>
      </div>
    );
  }

  if (error || !track) {
    return (
      <div className="rounded-2xl bg-[#13161c] p-8 space-y-3">
        <p className="text-lg font-bold text-white">Track unavailable</p>
        <p className="text-sm text-zinc-400">{error || "We could not find this Audius track."}</p>
        <Link to="/music" className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#C5E863]">
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Music Home</span>
        </Link>
      </div>
    );
  }

  const isCurrent = player.currentTrack?.id === track.id;
  const isPlaying = isCurrent && player.isPlaying;
  const liked = library.likedTracks.some((t) => t.id === track.id);

  return (
    <div className="space-y-8">
      <Link
        to="/music"
        className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </Link>

      <div className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-8 items-start">
        <div className="aspect-square w-full max-w-[280px] rounded-3xl overflow-hidden shadow-2xl ring-1 ring-white/10">
          <MusicArtwork
            src={track.artworkLargeUrl || track.artworkUrl}
            alt={track.title}
            className="w-full h-full"
          />
        </div>

        <div className="space-y-5 min-w-0">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#C5E863]">
              {track.genre || "Track"} · Audius
            </p>
            <h1 className="mt-1.5 text-3xl sm:text-4xl font-black tracking-tight text-white">
              {track.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-300">
              <Link
                to={track.artist.id ? `/music/artist/${track.artist.id}` : "/music"}
                className="font-semibold text-white hover:text-[#C5E863]"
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
                  ? "This track is gated on Audius and cannot be streamed inside Flick."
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
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#C5E863] hover:bg-[#d2f07b] disabled:opacity-40 text-[#090a0c] font-bold text-sm transition"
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
              className={`inline-flex items-center gap-2 px-4 py-3 rounded-full text-sm font-semibold transition ${
                liked ? "bg-white/15 text-[#C5E863]" : "bg-white/10 hover:bg-white/20 text-white"
              }`}
            >
              <Heart className={`w-4 h-4 ${liked ? "fill-[#C5E863]" : ""}`} />
              <span>{liked ? "Liked" : "Like"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                addToQueue(track);
                toast.success("Added to queue");
              }}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold text-white"
            >
              <ListPlus className="w-4 h-4" />
              <span>Queue</span>
            </button>

            <button
              type="button"
              onClick={() => openAddToPlaylist(track)}
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold text-white"
            >
              <ListPlus className="w-4 h-4 text-[#C5E863]" />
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
              className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold text-white"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>

            {track.permalink && (
              <a
                href={track.permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-3 rounded-full bg-white/[0.06] hover:bg-white/15 text-sm text-zinc-300"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Open on Audius</span>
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
                  className="text-xs text-zinc-400 hover:text-[#C5E863] transition"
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
