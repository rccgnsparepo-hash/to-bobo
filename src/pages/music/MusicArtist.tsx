import { useEffect, useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BadgeCheck,
  Heart,
  Loader2,
  MapPin,
  Play,
  Share2,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import {
  fetchArtistById,
  fetchArtistPlaylists,
  fetchArtistTracks,
  formatCompactCount,
} from "@/lib/music/audiusClient";
import { toggleSaveArtist, useMusicLibrary } from "@/lib/music/musicLibraryStore";
import { playTrack } from "@/lib/music/musicPlayerEngine";
import type { MusicArtist, MusicPlaylist, MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export default function MusicArtist() {
  const { artistId = "" } = useParams();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const library = useMusicLibrary();

  const [artist, setArtist] = useState<MusicArtist | null>(null);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!artistId) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchArtistById(artistId, controller.signal),
      fetchArtistTracks(artistId, 30, controller.signal).catch(() => []),
      fetchArtistPlaylists(artistId, 16, controller.signal).catch(() => []),
    ])
      .then(([a, tr, pl]) => {
        if (controller.signal.aborted) return;
        setArtist(a);
        setTracks(tr);
        setPlaylists(pl);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load artist profile.");
        setLoading(false);
      });

    return () => controller.abort();
  }, [artistId]);

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#C5E863]" />
        <span className="text-sm">Loading artist profile…</span>
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div className="rounded-2xl bg-[#13161c] p-8 space-y-3">
        <p className="text-lg font-bold text-white">Artist not found</p>
        <p className="text-sm text-zinc-400">{error || "We could not load this Audius artist."}</p>
        <Link
          to="/music"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#C5E863]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Music Home</span>
        </Link>
      </div>
    );
  }

  const saved = library.savedArtists.some((a) => a.id === artist.id);

  return (
    <div className="space-y-8">
      <Link
        to="/music"
        className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </Link>

      {/* Hero banner */}
      <section className="relative rounded-[28px] overflow-hidden bg-[#13161c]">
        {artist.coverUrl && (
          <div className="absolute inset-0">
            <img
              src={artist.coverUrl}
              alt=""
              className="w-full h-full object-cover opacity-35"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#13161c] via-[#13161c]/75 to-transparent" />
          </div>
        )}

        <div className="relative z-10 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end gap-6">
          <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-full overflow-hidden ring-2 ring-white/15 shrink-0 bg-[#1a1f28]">
            <MusicArtwork
              src={artist.avatarUrl}
              alt={artist.name}
              variant="artist"
              className="w-full h-full"
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white truncate">
                {artist.name}
              </h1>
              {artist.isVerified && <BadgeCheck className="w-6 h-6 text-[#C5E863] shrink-0" />}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-300">
              <span>@{artist.handle}</span>
              {typeof artist.followerCount === "number" && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="tabular-nums">
                    {formatCompactCount(artist.followerCount)} followers
                  </span>
                </>
              )}
              {typeof artist.trackCount === "number" && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="tabular-nums">{artist.trackCount} tracks</span>
                </>
              )}
              {artist.location && (
                <>
                  <span className="text-zinc-500">·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />
                    {artist.location}
                  </span>
                </>
              )}
            </div>
            {artist.bio && (
              <p className="mt-3 text-sm text-zinc-300/90 max-w-2xl line-clamp-3">{artist.bio}</p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              {tracks.length > 0 && (
                <button
                  type="button"
                  onClick={() => void playTrack(tracks[0], { queue: tracks })}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#C5E863] hover:bg-[#d2f07b] text-[#090a0c] font-bold text-sm"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = toggleSaveArtist(artist);
                  toast.success(next ? `Following ${artist.name}` : `Unfollowed ${artist.name}`);
                }}
                className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold transition ${
                  saved
                    ? "bg-white/15 text-[#C5E863]"
                    : "bg-white/10 hover:bg-white/20 text-white"
                }`}
              >
                <Heart className={`w-4 h-4 ${saved ? "fill-[#C5E863]" : ""}`} />
                <span>{saved ? "Following" : "Follow"}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openShare({
                    kind: "artist",
                    id: artist.id,
                    provider: artist.provider,
                    title: artist.name,
                    subtitle: `@${artist.handle}`,
                    artworkUrl: artist.avatarUrl,
                  })
                }
                className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                aria-label="Share artist"
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Tracks */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-white">Tracks</h2>
        {tracks.length === 0 ? (
          <p className="text-sm text-zinc-400">No public tracks uploaded by this artist yet.</p>
        ) : (
          <div className="space-y-1">
            {tracks.map((track, idx) => (
              <MusicTrackRow
                key={track.id}
                track={track}
                index={idx}
                queueContext={tracks}
                onAddToPlaylist={openAddToPlaylist}
                onShare={(t) =>
                  openShare({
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
            ))}
          </div>
        )}
      </section>

      {/* Playlists & Albums */}
      {playlists.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold text-white">Playlists & Albums</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {playlists.map((pl) => (
              <Link
                key={pl.id}
                to={`/music/playlist/${pl.id}`}
                className="rounded-2xl bg-[#13161c] hover:bg-[#191d26] p-3 transition"
              >
                <div className="aspect-square rounded-xl overflow-hidden">
                  <MusicArtwork
                    src={pl.artworkUrl}
                    alt={pl.name}
                    variant="playlist"
                    className="w-full h-full"
                  />
                </div>
                <p className="mt-2.5 text-sm font-semibold text-white truncate">{pl.name}</p>
                <p className="text-xs text-zinc-400 truncate mt-0.5">
                  {pl.isAlbum ? "Album" : "Playlist"}
                  {pl.trackCount > 0 ? ` · ${pl.trackCount} tracks` : ""}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
