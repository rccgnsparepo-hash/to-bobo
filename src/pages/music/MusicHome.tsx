import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useOutletContext } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  Disc3,
  Download,
  Heart,
  History,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Share2,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import { useAppPrefs } from "@/lib/appPrefs";
import {
  MUSIC_GENRES,
  deriveTopArtistsFromTracks,
  fetchTrendingPlaylists,
  fetchTrendingTracks,
  formatCompactCount,
  formatTrackDuration,
} from "@/lib/music/audiusClient";
import { useMusicLibrary } from "@/lib/music/musicLibraryStore";
import { isPlaylistCachedOffline, useMusicOfflineCache } from "@/lib/music/musicOfflineCache";
import { playTrack, togglePlayPause, useMusicPlayer } from "@/lib/music/musicPlayerEngine";
import type { MusicPlaylist, MusicTrack } from "@/lib/music/types";

function getGreeting(): string {
  const hr = new Date().getHours();
  if (hr < 12) return "Good morning";
  if (hr < 18) return "Good afternoon";
  return "Good evening";
}

export default function MusicHome() {
  const navigate = useNavigate();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const player = useMusicPlayer();
  const library = useMusicLibrary();
  const offline = useMusicOfflineCache();
  const { prefs } = useAppPrefs();
  const offlineCount = Object.keys(offline.tracks).length;

  const [selectedGenre, setSelectedGenre] = useState<string>("All");
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchTrendingTracks({
        genre: selectedGenre,
        time: "week",
        limit: 24,
        signal: controller.signal,
      }),
      fetchTrendingPlaylists("week", 10, controller.signal).catch(() => []),
    ])
      .then(([tr, pl]) => {
        if (controller.signal.aborted) return;
        setTracks(tr);
        setPlaylists(pl);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load Audius music feed.");
        setLoading(false);
      });

    return () => controller.abort();
  }, [selectedGenre, reloadTick]);

  const heroTrack = tracks[0] ?? null;
  const popularArtists = useMemo(() => deriveTopArtistsFromTracks(tracks, 10), [tracks]);
  const isHeroPlaying =
    Boolean(heroTrack) && player.currentTrack?.id === heroTrack?.id && player.isPlaying;

  const handlePlayHero = () => {
    if (!heroTrack) return;
    if (player.currentTrack?.id === heroTrack.id) {
      void togglePlayPause();
      return;
    }
    void playTrack(heroTrack, { queue: tracks });
  };

  return (
    <div className="space-y-9">
      {/* Header row with greeting & quick shortcuts */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[#ff375f]">Flick Music</p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-black tracking-tight text-white">
            {getGreeting()}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/music/library?tab=offline"
            className={`flex items-center gap-2 px-4 py-2.5 rounded-full backdrop-blur-xl border text-sm font-medium transition whitespace-nowrap ${
              prefs.dataSavingMode
                ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30"
                : "bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.12] text-zinc-100"
            }`}
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>
              Offline{offlineCount > 0 ? ` (${offlineCount})` : ""}
            </span>
          </Link>
          <Link
            to="/music/search"
            className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] backdrop-blur-xl border border-white/[0.12] text-sm font-medium text-zinc-100 transition whitespace-nowrap"
          >
            <Search className="w-4 h-4 text-zinc-300" />
            <span>Search</span>
          </Link>
          <Link
            to="/music/rooms"
            className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#ff375f]/20 hover:bg-[#ff375f]/30 border border-[#ff375f]/35 text-sm font-semibold text-[#ff6482] transition whitespace-nowrap"
          >
            <Radio className="w-4 h-4" />
            <span>Listening Rooms</span>
          </Link>
        </div>
      </div>

      {/* Hero Featured Track Banner */}
      {loading && !heroTrack ? (
        <div className="h-[260px] sm:h-[300px] rounded-[28px] bg-white/[0.05] animate-pulse" />
      ) : heroTrack ? (
        <section className="relative rounded-[30px] overflow-hidden bg-[#101218] border border-white/[0.14] min-h-[250px] sm:min-h-[300px] flex items-end shadow-2xl">
          {/* Background artwork with soft glass bleed */}
          <div className="absolute inset-0">
            <MusicArtwork
              src={heroTrack.artworkLargeUrl || heroTrack.artworkUrl}
              alt={heroTrack.title}
              className="w-full h-full scale-105 opacity-75"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#050608] via-[#050608]/70 to-black/20" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#050608]/90 via-[#050608]/55 to-transparent" />
          </div>

          <div className="relative z-10 w-full p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-6">
            <div className="flex items-end gap-5 min-w-0">
              <div className="hidden sm:block w-32 h-32 rounded-2xl overflow-hidden shadow-2xl shrink-0 ring-1 ring-white/20">
                <MusicArtwork
                  src={heroTrack.artworkLargeUrl || heroTrack.artworkUrl}
                  alt={heroTrack.title}
                  className="w-full h-full"
                />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-wider uppercase text-[#ff375f]">
                  Featured #1{selectedGenre !== "All" ? ` · ${selectedGenre}` : ""}
                </p>
                <h2 className="mt-1.5 text-2xl sm:text-4xl font-black tracking-tight text-white leading-tight line-clamp-2">
                  {heroTrack.title}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-200">
                  <button
                    type="button"
                    onClick={() => {
                      if (heroTrack.artist.id) navigate(`/music/artist/${heroTrack.artist.id}`);
                    }}
                    className="font-semibold text-white hover:text-[#ff375f] transition"
                  >
                    {heroTrack.artist.name}
                  </button>
                  {heroTrack.genre && (
                    <>
                      <span className="text-zinc-400">·</span>
                      <span>{heroTrack.genre}</span>
                    </>
                  )}
                  <span className="text-zinc-400">·</span>
                  <span className="tabular-nums">{formatTrackDuration(heroTrack.durationSec)}</span>
                  {typeof heroTrack.playCount === "number" && heroTrack.playCount > 0 && (
                    <>
                      <span className="text-zinc-400">·</span>
                      <span className="tabular-nums">
                        {formatCompactCount(heroTrack.playCount)} plays
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handlePlayHero}
                className="flex items-center gap-2 px-6 py-3 rounded-full bg-white hover:bg-zinc-100 text-[#08090c] font-bold text-sm transition active:scale-95 whitespace-nowrap shadow-xl"
              >
                {isHeroPlaying ? (
                  <>
                    <Pause className="w-4 h-4 fill-current" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Play Now</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  openShare({
                    kind: "track",
                    id: heroTrack.id,
                    provider: heroTrack.provider,
                    title: heroTrack.title,
                    subtitle: heroTrack.artist.name,
                    artworkUrl: heroTrack.artworkUrl,
                    durationSec: heroTrack.durationSec,
                  })
                }
                aria-label="Share track in Flick"
                className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-xl border border-white/20 text-white flex items-center justify-center transition"
              >
                <Share2 className="w-4 h-4" />
              </button>
              <Link
                to={`/music/track/${heroTrack.id}`}
                className="px-4 py-3 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-xl border border-white/20 text-white text-sm font-medium transition whitespace-nowrap"
              >
                Details
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {/* Genre filter strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1 no-scrollbar">
        {MUSIC_GENRES.map((genre) => {
          const active = selectedGenre === genre;
          return (
            <button
              key={genre}
              type="button"
              onClick={() => setSelectedGenre(genre)}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 backdrop-blur-xl border transition ${
                active
                  ? "bg-white text-[#08090c] border-white"
                  : "bg-white/[0.07] border-white/[0.1] text-zinc-200 hover:bg-white/15 hover:text-white"
              }`}
            >
              {genre}
            </button>
          );
        })}
      </div>

      {/* Error / Offline state */}
      {error && (
        <div className="rounded-2xl bg-red-500/10 border border-red-500/20 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="font-semibold text-red-200">Unable to load music right now</p>
            <p className="text-sm text-red-300/80 mt-0.5">{error}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/music/library?tab=offline"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-sm font-semibold text-emerald-100 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Play Offline Library</span>
            </Link>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-red-500/20 hover:bg-red-500/30 text-sm font-semibold text-red-100 whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* Recently Played shortcut row */}
      {library.recentlyPlayed.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-white">
              <History className="w-4 h-4 text-[#ff375f]" />
              <span>Jump back in</span>
            </h2>
            <Link
              to="/music/library?tab=history"
              className="text-xs font-medium text-zinc-400 hover:text-white flex items-center gap-1"
            >
              <span>See all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {library.recentlyPlayed.slice(0, 4).map((track) => (
              <button
                key={track.id}
                type="button"
                onClick={() => void playTrack(track, { queue: library.recentlyPlayed })}
                className="group flex items-center gap-3 p-2.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] text-left transition"
              >
                <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0">
                  <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                  <p className="text-xs text-zinc-400 truncate">{track.artist.name}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Trending Tracks */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-extrabold text-white">
            Top {selectedGenre !== "All" ? selectedGenre : "Charts"}
          </h2>
          <Link
            to="/music/explore"
            className="text-xs font-medium text-zinc-400 hover:text-white flex items-center gap-1"
          >
            <span>Explore more</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-16 rounded-2xl bg-white/[0.05] animate-pulse" />
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <div className="rounded-3xl bg-white/[0.05] backdrop-blur-xl border border-white/10 p-8 text-center">
            <Disc3 className="w-8 h-8 mx-auto text-zinc-600 mb-2" />
            <p className="text-sm text-zinc-400">
              No trending tracks found for {selectedGenre}. Try another genre.
            </p>
          </div>
        ) : (
          <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
            {tracks.slice(0, 12).map((track, idx) => (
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

      {/* Popular Artists */}
      {popularArtists.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-extrabold text-white">Artists in this chart</h2>
          <div className="flex gap-4 overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar">
            {popularArtists.map((artist) => (
              <Link
                key={artist.id}
                to={`/music/artist/${artist.id}`}
                className="group w-[124px] shrink-0 text-center"
              >
                <div className="w-[124px] h-[124px] rounded-full overflow-hidden bg-white/[0.05] ring-1 ring-white/[0.1] group-hover:ring-[#ff375f]/70 transition">
                  <MusicArtwork
                    src={artist.avatarUrl}
                    alt={artist.name}
                    variant="artist"
                    className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <p className="mt-2.5 text-sm font-semibold text-white truncate">{artist.name}</p>
                <p className="text-xs text-zinc-500 truncate">@{artist.handle}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Popular Playlists */}
      {playlists.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xl font-extrabold text-white">Popular Playlists</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {playlists.slice(0, 10).map((pl) => {
              const cachedPl = isPlaylistCachedOffline(pl);
              return (
                <Link
                  key={pl.id}
                  to={`/music/playlist/${pl.id}`}
                  className="group relative rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-3 transition"
                >
                  <div className="relative aspect-square w-full rounded-2xl overflow-hidden bg-white/[0.06]">
                    <MusicArtwork
                      src={pl.artworkUrl}
                      alt={pl.name}
                      variant="playlist"
                      className="w-full h-full group-hover:scale-105 transition-transform duration-300"
                    />
                    {cachedPl && (
                      <span
                        title="Available offline"
                        className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/70 backdrop-blur-md flex items-center justify-center text-emerald-400"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </div>
                  <p className="mt-3 text-sm font-semibold text-white truncate">{pl.name}</p>
                  <p className="text-xs text-zinc-400 truncate mt-0.5">
                    {pl.owner.name}
                    {pl.trackCount > 0 ? ` · ${pl.trackCount} tracks` : ""}
                  </p>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Liked Songs Preview */}
      {library.likedTracks.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-xl font-extrabold text-white">
              <Heart className="w-4 h-4 text-[#ff375f] fill-[#ff375f]" />
              <span>Your Liked Songs</span>
            </h2>
            <Link
              to="/music/library?tab=liked"
              className="text-xs font-medium text-zinc-400 hover:text-white flex items-center gap-1"
            >
              <span>Open library</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="space-y-1">
            {library.likedTracks.slice(0, 4).map((track) => (
              <MusicTrackRow
                key={track.id}
                track={track}
                queueContext={library.likedTracks}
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
        </section>
      )}
    </div>
  );
}
