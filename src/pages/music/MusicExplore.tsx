import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { Compass, Flame, Loader2, RefreshCw } from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import {
  MUSIC_GENRES,
  fetchTrendingPlaylists,
  fetchTrendingTracks,
  fetchUndergroundTracks,
} from "@/lib/music/audiusClient";
import type { MusicPlaylist, MusicTrack } from "@/lib/music/types";

const TIME_WINDOWS = [
  { id: "week", label: "This Week" },
  { id: "month", label: "This Month" },
  { id: "allTime", label: "All Time" },
] as const;

export default function MusicExplore() {
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const [genre, setGenre] = useState<string>("All");
  const [timeWindow, setTimeWindow] = useState<"week" | "month" | "allTime">("week");
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [underground, setUnderground] = useState<MusicTrack[]>([]);
  const [playlists, setPlaylists] = useState<MusicPlaylist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      fetchTrendingTracks({ genre, time: timeWindow, limit: 20, signal: controller.signal }),
      fetchUndergroundTracks(12, controller.signal).catch(() => []),
      fetchTrendingPlaylists(timeWindow, 12, controller.signal).catch(() => []),
    ])
      .then(([tr, ug, pl]) => {
        if (controller.signal.aborted) return;
        setTracks(tr);
        setUnderground(ug);
        setPlaylists(pl);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load explore feed.");
        setLoading(false);
      });

    return () => controller.abort();
  }, [genre, timeWindow, tick]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-[#ff375f] flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5" />
            <span>Discover</span>
          </p>
          <h1 className="mt-1 text-3xl font-black tracking-tight text-white">Explore</h1>
        </div>

        <div className="flex items-center gap-1 bg-white/[0.07] backdrop-blur-xl border border-white/[0.1] p-1 rounded-full self-start sm:self-auto">
          {TIME_WINDOWS.map((tw) => (
            <button
              key={tw.id}
              type="button"
              onClick={() => setTimeWindow(tw.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition whitespace-nowrap ${
                timeWindow === tw.id
                  ? "bg-[#ff375f] text-white"
                  : "text-zinc-300 hover:text-white"
              }`}
            >
              {tw.label}
            </button>
          ))}
        </div>
      </div>

      {/* Genres grid */}
      <div className="flex flex-wrap gap-2">
        {MUSIC_GENRES.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => setGenre(g)}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold backdrop-blur-xl border transition whitespace-nowrap ${
              genre === g
                ? "bg-white text-[#08090c] border-white"
                : "bg-white/[0.07] border-white/[0.1] text-zinc-200 hover:bg-white/15"
            }`}
          >
            {g}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-2xl bg-red-500/10 border border-red-500/20 p-5 flex items-center justify-between gap-4">
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => setTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-red-500/20 text-xs font-semibold text-red-100"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-zinc-400">
          <Loader2 className="w-5 h-5 animate-spin text-[#ff375f]" />
          <span className="text-sm">Loading charts…</span>
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-xl font-extrabold text-white">
              Top {genre !== "All" ? genre : "Tracks"}
            </h2>
            <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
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
          </section>

          {underground.length > 0 && (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-xl font-extrabold text-white">
                <Flame className="w-5 h-5 text-[#ff375f]" />
                <span>Rising Artists</span>
              </h2>
              <p className="text-sm text-zinc-400 -mt-1.5">
                Emerging independent creators gaining momentum on Flick Music.
              </p>
              <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
                {underground.map((track, idx) => (
                  <MusicTrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    queueContext={underground}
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

          {playlists.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-xl font-extrabold text-white">Trending Playlists</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {playlists.map((pl) => (
                  <Link
                    key={pl.id}
                    to={`/music/playlist/${pl.id}`}
                    className="group rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-3 transition"
                  >
                    <div className="aspect-square w-full rounded-2xl overflow-hidden bg-white/[0.05]">
                      <MusicArtwork
                        src={pl.artworkUrl}
                        alt={pl.name}
                        variant="playlist"
                        className="w-full h-full group-hover:scale-105 transition-transform"
                      />
                    </div>
                    <p className="mt-2.5 text-sm font-semibold text-white truncate">{pl.name}</p>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">
                      {pl.owner.name}
                      {pl.trackCount > 0 ? ` · ${pl.trackCount} tracks` : ""}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
