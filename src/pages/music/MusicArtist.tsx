import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowLeft,
  BadgeCheck,
  ChevronRight,
  Info,
  Loader2,
  MapPin,
  Play,
  Plus,
  Share2,
  Star,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import {
  fetchArtistById,
  fetchArtistPlaylists,
  fetchArtistTracks,
  formatCompactCount,
  formatTrackDuration,
} from "@/lib/music/audiusClient";
import { toggleSaveArtist, useMusicLibrary } from "@/lib/music/musicLibraryStore";
import { addToQueue, playTrack } from "@/lib/music/musicPlayerEngine";
import type { MusicArtist, MusicPlaylist, MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export default function MusicArtist() {
  const { artistId = "" } = useParams();
  const navigate = useNavigate();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const library = useMusicLibrary();

  const [artist, setArtist] = useState<MusicArtist | null>(null);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);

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
      <div className="py-20 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#ff375f]" />
        <span className="text-sm">Loading artist profile…</span>
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div className="rounded-3xl bg-white/[0.05] backdrop-blur-2xl border border-white/10 p-8 space-y-3">
        <p className="text-lg font-bold text-white">Artist not found</p>
        <p className="text-sm text-zinc-400">{error || "We could not load this artist."}</p>
        <Link
          to="/music"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#ff375f]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Music Home</span>
        </Link>
      </div>
    );
  }

  const saved = library.savedArtists.some((a) => a.id === artist.id);
  const heroArt = artist.coverUrl || artist.avatarUrl;
  const latestRelease = tracks[0] ?? null;

  return (
    <div className="space-y-8 -mt-2">
      {/* iOS 27 Full-Bleed Accent Hero Stage */}
      <section className="relative rounded-[32px] overflow-hidden border border-white/15 bg-[#0e1015] min-h-[380px] sm:min-h-[430px] flex flex-col justify-between p-5 sm:p-8 shadow-2xl">
        {/* Ambient blurred full-page backdrop */}
        {heroArt && (
          <div className="absolute inset-0">
            <img
              src={heroArt}
              alt=""
              className="w-full h-full object-cover scale-105 opacity-75"
              referrerPolicy="no-referrer"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-black/45 to-[#08090c]" />
            <div className="absolute inset-x-0 bottom-0 h-2/3 backdrop-blur-2xl [mask-image:linear-gradient(to_top,black_35%,transparent)]" />
          </div>
        )}

        {/* Top floating frosted controls (< Back | Share) */}
        <div className="relative z-10 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-10 h-10 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-2xl border border-white/25 text-white flex items-center justify-center transition"
          >
            <ArrowLeft className="w-4.5 h-4.5" />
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
            aria-label="Share artist"
            className="w-10 h-10 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-2xl border border-white/25 text-white flex items-center justify-center transition"
          >
            <Share2 className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Centered Artist Identity + iOS 27 Frosted Action Triad (i | Play | Star) */}
        <div className="relative z-10 mt-auto pt-10 flex flex-col items-center text-center gap-4">
          <div className="flex items-center justify-center gap-2">
            <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-white drop-shadow-lg">
              {artist.name}
            </h1>
            {artist.isVerified && <BadgeCheck className="w-6 h-6 text-[#ff375f] shrink-0" />}
          </div>

          <p className="text-xs sm:text-sm text-white/80 font-medium flex flex-wrap items-center justify-center gap-x-2">
            <span>@{artist.handle}</span>
            {typeof artist.followerCount === "number" && (
              <>
                <span>·</span>
                <span className="tabular-nums">
                  {formatCompactCount(artist.followerCount)} listeners
                </span>
              </>
            )}
            {typeof artist.trackCount === "number" && (
              <>
                <span>·</span>
                <span className="tabular-nums">{artist.trackCount} songs</span>
              </>
            )}
          </p>

          {/* Centered Triad: [i]  [Play]  [Star] */}
          <div className="flex items-center justify-center gap-4 pt-1">
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              aria-label="Artist info"
              className="w-11 h-11 rounded-full bg-white/18 hover:bg-white/28 backdrop-blur-2xl border border-white/20 text-white flex items-center justify-center transition"
            >
              <Info className="w-4.5 h-4.5" />
            </button>

            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => {
                if (tracks.length > 0) void playTrack(tracks[0], { queue: tracks });
              }}
              aria-label="Play artist top tracks"
              className="w-16 h-16 rounded-full bg-white hover:bg-zinc-100 active:scale-95 text-[#08090c] flex items-center justify-center shadow-[0_14px_40px_rgba(0,0,0,0.55)] disabled:opacity-40 transition"
            >
              <Play className="w-7 h-7 fill-current translate-x-[2px]" />
            </button>

            <button
              type="button"
              onClick={() => {
                const next = toggleSaveArtist(artist);
                toast.success(next ? `Following ${artist.name}` : `Unfollowed ${artist.name}`);
              }}
              aria-label={saved ? "Unfollow artist" : "Follow artist"}
              className={`w-11 h-11 rounded-full backdrop-blur-2xl border flex items-center justify-center transition ${
                saved
                  ? "bg-[#ff375f] border-[#ff375f] text-white"
                  : "bg-white/18 hover:bg-white/28 border-white/20 text-white"
              }`}
            >
              <Star className={`w-4.5 h-4.5 ${saved ? "fill-white" : ""}`} />
            </button>
          </div>
        </div>
      </section>

      {/* Frosted "Latest Release" Glass Card */}
      {latestRelease && (
        <section>
          <div className="rounded-3xl bg-white/[0.08] hover:bg-white/[0.11] backdrop-blur-2xl border border-white/[0.14] p-3.5 sm:p-4 flex items-center gap-4 shadow-xl transition">
            <button
              type="button"
              onClick={() => void playTrack(latestRelease, { queue: tracks })}
              className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden shrink-0 ring-1 ring-white/15"
            >
              <MusicArtwork
                src={latestRelease.artworkUrl}
                alt={latestRelease.title}
                className="w-full h-full"
              />
            </button>
            <div className="flex-1 min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/60">
                Latest Release{latestRelease.genre ? ` · ${latestRelease.genre}` : ""}
              </p>
              <button
                type="button"
                onClick={() => void playTrack(latestRelease, { queue: tracks })}
                className="mt-1 text-base sm:text-lg font-bold text-white hover:text-[#ff375f] transition truncate block max-w-full text-left"
              >
                {latestRelease.title}
              </button>
              <p className="text-xs text-white/60 mt-0.5 tabular-nums">
                {formatTrackDuration(latestRelease.durationSec)}
                {typeof latestRelease.playCount === "number" && latestRelease.playCount > 0
                  ? ` · ${formatCompactCount(latestRelease.playCount)} plays`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                addToQueue(latestRelease);
                toast.success("Added to queue");
              }}
              aria-label="Add latest release to queue"
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>
        </section>
      )}

      {/* Top Songs List */}
      <section className="space-y-3">
        <div className="flex items-center gap-1.5 text-xl font-extrabold text-white">
          <span>Top Songs</span>
          <ChevronRight className="w-5 h-5 text-white/50" />
        </div>
        {tracks.length === 0 ? (
          <p className="text-sm text-zinc-400">No public tracks uploaded by this artist yet.</p>
        ) : (
          <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.09] p-1.5 sm:p-2 space-y-0.5">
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
          <h2 className="text-xl font-extrabold text-white">Playlists & Albums</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {playlists.map((pl) => (
              <Link
                key={pl.id}
                to={`/music/playlist/${pl.id}`}
                className="group rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-3 transition"
              >
                <div className="aspect-square rounded-2xl overflow-hidden">
                  <MusicArtwork
                    src={pl.artworkUrl}
                    alt={pl.name}
                    variant="playlist"
                    className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <p className="mt-2.5 text-sm font-bold text-white truncate">{pl.name}</p>
                <p className="text-xs text-zinc-400 truncate mt-0.5">
                  {pl.isAlbum ? "Album" : "Playlist"}
                  {pl.trackCount > 0 ? ` · ${pl.trackCount} songs` : ""}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Artist Bio Info Sheet */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {infoOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[1150] bg-black/70 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setInfoOpen(false)}
              >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#151821]/95 backdrop-blur-3xl border border-white/15 p-6 space-y-4 text-white shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-full overflow-hidden shrink-0">
                    <MusicArtwork src={artist.avatarUrl} alt={artist.name} variant="artist" className="w-full h-full" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-lg truncate">{artist.name}</h3>
                    <p className="text-xs text-white/60">@{artist.handle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInfoOpen(false)}
                  className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {artist.location && (
                <p className="text-xs text-white/70 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#ff375f]" />
                  <span>{artist.location}</span>
                </p>
              )}
              <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {artist.bio?.trim() || "Independent creator streaming on Flick Music."}
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
    )}
    </div>
  );
}
