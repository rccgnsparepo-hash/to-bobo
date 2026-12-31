import { useEffect, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { Clock, Loader2, Search, Trash2, X } from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import {
  MUSIC_SEARCH_SUGGESTIONS,
  formatCompactCount,
  searchAudiusCatalog,
} from "@/lib/music/audiusClient";
import {
  addRecentSearch,
  clearRecentSearches,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import type { MusicSearchResults } from "@/lib/music/types";

type SearchTab = "all" | "tracks" | "artists" | "playlists";

export default function MusicSearch() {
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const library = useMusicLibrary();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialQ = searchParams.get("q") || "";
  const [query, setQuery] = useState(initialQ);
  const [tab, setTab] = useState<SearchTab>("all");
  const [results, setResults] = useState<MusicSearchResults>({
    tracks: [],
    artists: [],
    playlists: [],
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults({ tracks: [], artists: [], playlists: [] });
      setLoading(false);
      setError(null);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      setSearchParams({ q: trimmed }, { replace: true });

      searchAudiusCatalog(trimmed, controller.signal)
        .then((res) => {
          if (controller.signal.aborted) return;
          setResults({
            tracks: res.tracks,
            artists: res.artists,
            playlists: res.playlists,
          });
          setHasSearched(true);
          setLoading(false);
          addRecentSearch(trimmed);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "Search failed. Please try again.");
          setLoading(false);
          setHasSearched(true);
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, setSearchParams]);

  const totalCount =
    results.tracks.length + results.artists.length + results.playlists.length;

  const tabs: { id: SearchTab; label: string; count: number }[] = [
    { id: "all", label: "All", count: totalCount },
    { id: "tracks", label: "Tracks", count: results.tracks.length },
    { id: "artists", label: "Artists", count: results.artists.length },
    { id: "playlists", label: "Playlists", count: results.playlists.length },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-black tracking-tight text-white">Search</h1>
        <p className="text-sm text-zinc-400 mt-1">
          Discover songs, artists, albums, and playlists on Flick Music.
        </p>
      </div>

      {/* Search bar */}
      <div className="relative">
        <Search className="w-5 h-5 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Songs, artists, moods, or playlists..."
          autoFocus
          className="w-full h-12 pl-12 pr-11 rounded-full bg-white/[0.08] backdrop-blur-2xl border border-white/[0.15] focus:border-[#ff375f] focus:outline-none text-white placeholder:text-zinc-400 text-sm sm:text-base transition"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSearchParams({}, { replace: true });
            }}
            aria-label="Clear search"
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white absolute right-2 top-1/2 -translate-y-1/2"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Empty query state: Recent searches & Suggestions */}
      {!query.trim() && (
        <div className="space-y-8 pt-2">
          {library.recentSearches.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-300 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-zinc-500" />
                  <span>Recent searches</span>
                </h2>
                <button
                  type="button"
                  onClick={clearRecentSearches}
                  className="text-xs text-zinc-500 hover:text-white flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {library.recentSearches.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setQuery(item)}
                    className="px-4 py-2 rounded-full bg-white/[0.07] hover:bg-white/15 backdrop-blur-xl border border-white/[0.1] text-sm text-zinc-100 transition"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-zinc-300">Browse moods & genres</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {MUSIC_SEARCH_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setQuery(s)}
                  className="h-20 rounded-3xl bg-white/[0.07] hover:bg-white/[0.12] backdrop-blur-xl border border-white/[0.12] px-4 text-left font-bold text-white transition flex items-end pb-3"
                >
                  {s}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Active query states */}
      {query.trim() && (
        <>
          <div className="flex items-center gap-2 border-b border-white/[0.07] overflow-x-auto no-scrollbar">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={`px-3.5 py-2.5 text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                    active
                      ? "border-[#ff375f] text-[#ff375f]"
                      : "border-transparent text-zinc-400 hover:text-white"
                  }`}
                >
                  {t.label}
                  {hasSearched && !loading ? (
                    <span className="ml-1.5 text-xs tabular-nums opacity-70">{t.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2.5 text-zinc-400">
              <Loader2 className="w-5 h-5 animate-spin text-[#ff375f]" />
              <span className="text-sm">Searching music…</span>
            </div>
          ) : error ? (
            <div className="rounded-3xl bg-red-500/10 border border-red-500/20 p-5 text-sm text-red-200">
              {error}
            </div>
          ) : hasSearched && totalCount === 0 ? (
            <div className="rounded-3xl bg-white/[0.05] backdrop-blur-xl border border-white/10 p-10 text-center">
              <p className="text-base font-semibold text-white">No results for “{query.trim()}”</p>
              <p className="text-sm text-zinc-400 mt-1">
                Try checking your spelling or searching a broader genre or artist name.
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {(tab === "all" || tab === "artists") && results.artists.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-lg font-bold text-white">Artists</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                    {(tab === "all" ? results.artists.slice(0, 6) : results.artists).map(
                      (artist) => (
                        <Link
                          key={artist.id}
                          to={`/music/artist/${artist.id}`}
                          className="group rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-3 text-center transition"
                        >
                          <div className="w-20 h-20 mx-auto rounded-full overflow-hidden bg-white/[0.05]">
                            <MusicArtwork
                              src={artist.avatarUrl}
                              alt={artist.name}
                              variant="artist"
                              className="w-full h-full group-hover:scale-105 transition-transform"
                            />
                          </div>
                          <p className="mt-2.5 text-sm font-semibold text-white truncate">
                            {artist.name}
                          </p>
                          <p className="text-xs text-zinc-500 truncate tabular-nums">
                            {artist.followerCount
                              ? `${formatCompactCount(artist.followerCount)} followers`
                              : `@${artist.handle}`}
                          </p>
                        </Link>
                      ),
                    )}
                  </div>
                </section>
              )}

              {(tab === "all" || tab === "tracks") && results.tracks.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-lg font-bold text-white">Tracks</h2>
                  <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
                    {results.tracks.map((track, idx) => (
                      <MusicTrackRow
                        key={track.id}
                        track={track}
                        index={idx}
                        queueContext={results.tracks}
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

              {(tab === "all" || tab === "playlists") && results.playlists.length > 0 && (
                <section className="space-y-3">
                  <h2 className="text-lg font-bold text-white">Playlists & Albums</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                    {results.playlists.map((pl) => (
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
                        <p className="mt-2.5 text-sm font-semibold text-white truncate">
                          {pl.name}
                        </p>
                        <p className="text-xs text-zinc-400 truncate mt-0.5">
                          {pl.isAlbum ? "Album" : "Playlist"} · {pl.owner.name}
                        </p>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
