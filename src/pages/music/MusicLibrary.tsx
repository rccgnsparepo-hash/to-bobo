import { useState } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  Download,
  Heart,
  History,
  ListMusic,
  Play,
  Plus,
  Trash2,
  Users,
  WifiOff,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import { useAppPrefs } from "@/lib/appPrefs";
import {
  createUserPlaylist,
  deleteUserPlaylist,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import {
  clearAllOfflineMusic,
  formatOfflineBytes,
  removeOfflinePlaylist,
  useMusicOfflineCache,
} from "@/lib/music/musicOfflineCache";
import { playTrack } from "@/lib/music/musicPlayerEngine";
import { toast } from "sonner";

type LibraryTab = "liked" | "playlists" | "offline" | "history" | "artists" | "saved";

export default function MusicLibrary() {
  const navigate = useNavigate();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const library = useMusicLibrary();
  const offline = useMusicOfflineCache();
  const { prefs, update: updatePrefs } = useAppPrefs();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = (searchParams.get("tab") as LibraryTab | null) || "liked";
  const [tab, setTab] = useState<LibraryTab>(
    ["liked", "playlists", "offline", "history", "artists", "saved"].includes(rawTab)
      ? rawTab
      : "liked",
  );
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");

  const selectTab = (next: LibraryTab) => {
    setTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      toast.error("Enter a playlist name");
      return;
    }
    const pl = createUserPlaylist(newName, newDesc);
    setNewName("");
    setNewDesc("");
    setCreating(false);
    toast.success(`Created "${pl.name}"`);
    navigate(`/music/playlist/${pl.id}`);
  };

  const offlineTracks = Object.values(offline.tracks)
    .sort((a, b) => b.cachedAtMs - a.cachedAtMs)
    .map((entry) => entry.track);
  const offlinePlaylists = Object.values(offline.playlists).sort(
    (a, b) => b.cachedAtMs - a.cachedAtMs,
  );

  const tabs: { id: LibraryTab; label: string; count: number; icon: React.ReactNode }[] = [
    {
      id: "liked",
      label: "Liked Songs",
      count: library.likedTracks.length,
      icon: <Heart className="w-4 h-4" />,
    },
    {
      id: "playlists",
      label: "My Playlists",
      count: library.userPlaylists.length,
      icon: <ListMusic className="w-4 h-4" />,
    },
    {
      id: "offline",
      label: "Offline",
      count: offlineTracks.length,
      icon: <Download className="w-4 h-4" />,
    },
    {
      id: "history",
      label: "History",
      count: library.recentlyPlayed.length,
      icon: <History className="w-4 h-4" />,
    },
    {
      id: "artists",
      label: "Artists",
      count: library.savedArtists.length,
      icon: <Users className="w-4 h-4" />,
    },
    {
      id: "saved",
      label: "Saved Playlists",
      count: library.savedPlaylists.length,
      icon: <ListMusic className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-white">Your Library</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Liked songs, personal playlists, and synced playback across all your devices.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            selectTab("playlists");
            setCreating(true);
          }}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#ff375f] hover:bg-[#ff4f73] text-white text-sm font-bold transition self-start sm:self-auto whitespace-nowrap shadow-lg shadow-[#ff375f]/25"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>New Playlist</span>
        </button>
      </div>

      {/* Underline tabs */}
      <div className="flex items-center gap-1 border-b border-white/[0.08] overflow-x-auto no-scrollbar">
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => selectTab(t.id)}
              className={`flex items-center gap-2 px-3.5 py-2.5 text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                active
                  ? "border-[#ff375f] text-[#ff375f]"
                  : "border-transparent text-zinc-400 hover:text-white"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              <span className="text-xs tabular-nums opacity-70">{t.count}</span>
            </button>
          );
        })}
      </div>

      {/* Create playlist inline card */}
      {creating && (
        <form
          onSubmit={handleCreatePlaylist}
          className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/15 p-5 space-y-3"
        >
          <h2 className="text-base font-bold text-white">Create a personal playlist</h2>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Playlist name"
            maxLength={80}
            autoFocus
            className="w-full h-11 px-4 rounded-xl bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white"
          />
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Optional description"
            maxLength={240}
            className="w-full h-11 px-4 rounded-xl bg-white/[0.06] border border-white/10 focus:border-[#ff375f] focus:outline-none text-sm text-white"
          />
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              className="px-5 py-2 rounded-full bg-[#ff375f] text-white text-sm font-bold"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-4 py-2 rounded-full bg-white/10 text-sm text-zinc-200 hover:bg-white/15"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Tab content */}
      {tab === "liked" && (
        <div className="space-y-3">
          {library.likedTracks.length > 0 && (
            <div className="flex items-center justify-between">
              <p className="text-sm text-zinc-400 tabular-nums">
                {library.likedTracks.length} saved{" "}
                {library.likedTracks.length === 1 ? "track" : "tracks"}
              </p>
              <button
                type="button"
                onClick={() =>
                  void playTrack(library.likedTracks[0], { queue: library.likedTracks })
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Play all</span>
              </button>
            </div>
          )}
          {library.likedTracks.length === 0 ? (
            <EmptyBox
              title="No liked songs yet"
              subtitle="Tap the heart icon on any song to save it here."
              ctaLabel="Discover Music"
              ctaTo="/music"
            />
          ) : (
            <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
              {library.likedTracks.map((track, idx) => (
                <MusicTrackRow
                  key={track.id}
                  track={track}
                  index={idx}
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
          )}
        </div>
      )}

      {tab === "offline" && (
        <div className="space-y-6">
          {/* Cache Mode & Storage Summary */}
          <div className="rounded-3xl bg-white/[0.06] backdrop-blur-2xl border border-white/[0.12] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <WifiOff className="w-4 h-4 text-emerald-400" />
                <h2 className="text-base font-bold text-white">Offline &amp; Cache Mode</h2>
                {prefs.dataSavingMode && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300">
                    Cache Mode On
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {offlinePlaylists.length} downloaded{" "}
                {offlinePlaylists.length === 1 ? "playlist" : "playlists"} ·{" "}
                {offlineTracks.length} {offlineTracks.length === 1 ? "song" : "songs"} cached ·{" "}
                {formatOfflineBytes(offline.totalBytes)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !prefs.dataSavingMode;
                  updatePrefs({ dataSavingMode: next });
                  toast.success(
                    next
                      ? "Cache Mode enabled — cached songs play with zero data"
                      : "Cache Mode disabled",
                  );
                }}
                className={`px-4 py-2 rounded-full text-xs font-bold border transition ${
                  prefs.dataSavingMode
                    ? "bg-emerald-500/25 border-emerald-400/50 text-emerald-200"
                    : "bg-white/10 hover:bg-white/15 border-white/15 text-zinc-200"
                }`}
              >
                {prefs.dataSavingMode ? "Cache Mode: ON" : "Enable Cache Mode"}
              </button>

              {offlineTracks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void clearAllOfflineMusic().then(() =>
                      toast.success("Cleared all offline music downloads"),
                    );
                  }}
                  className="px-3.5 py-2 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/25 text-xs font-semibold text-rose-200 transition"
                >
                  Clear Cache
                </button>
              )}
            </div>
          </div>

          {/* Downloaded Playlists */}
          {offlinePlaylists.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                Downloaded Playlists
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {offlinePlaylists.map(({ playlist }) => (
                  <div
                    key={playlist.id}
                    className="group rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-4 flex items-center gap-4 transition"
                  >
                    <Link
                      to={`/music/playlist/${playlist.id}`}
                      className="flex items-center gap-4 flex-1 min-w-0"
                    >
                      <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0">
                        <MusicArtwork
                          src={playlist.artworkUrl}
                          alt={playlist.name}
                          variant="playlist"
                          className="w-full h-full"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <p className="font-bold text-white truncate">{playlist.name}</p>
                        </div>
                        <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                          {playlist.owner.name} · {playlist.tracks.length}{" "}
                          {playlist.tracks.length === 1 ? "song" : "songs"}
                        </p>
                      </div>
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        void removeOfflinePlaylist(playlist.id).then(() =>
                          toast.success(`Removed offline copy of "${playlist.name}"`),
                        );
                      }}
                      aria-label={`Remove offline download for ${playlist.name}`}
                      className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-rose-300 hover:bg-rose-500/10 transition shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Downloaded Songs */}
          {offlineTracks.length === 0 ? (
            <EmptyBox
              title="No offline downloads yet"
              subtitle="Tap the Download button on any playlist or song to listen in Cache Mode or without internet."
              ctaLabel="Browse Music"
              ctaTo="/music"
            />
          ) : (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">
                  Downloaded Songs
                </h3>
                <button
                  type="button"
                  onClick={() => void playTrack(offlineTracks[0], { queue: offlineTracks })}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/15 text-sm font-semibold text-white"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play offline</span>
                </button>
              </div>
              <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
                {offlineTracks.map((track, idx) => (
                  <MusicTrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    queueContext={offlineTracks}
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
      )}

      {tab === "playlists" && (
        <div>
          {library.userPlaylists.length === 0 ? (
            <EmptyBox
              title="No personal playlists yet"
              subtitle="Create custom playlists for workouts, late nights, or road trips."
              onAction={() => setCreating(true)}
              ctaLabel="Create Playlist"
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {library.userPlaylists.map((pl) => {
                const cover = pl.tracks.find((t) => t.artworkUrl)?.artworkUrl;
                return (
                  <div
                    key={pl.id}
                    className="group relative rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-4 flex items-center gap-4 transition"
                  >
                    <Link
                      to={`/music/playlist/${pl.id}`}
                      className="flex items-center gap-4 flex-1 min-w-0"
                    >
                      <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0">
                        <MusicArtwork
                          src={cover}
                          alt={pl.name}
                          variant="playlist"
                          className="w-full h-full"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{pl.name}</p>
                        <p className="text-xs text-zinc-400 tabular-nums mt-0.5">
                          {pl.tracks.length} {pl.tracks.length === 1 ? "track" : "tracks"}
                        </p>
                      </div>
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        deleteUserPlaylist(pl.id);
                        toast.success(`Deleted "${pl.name}"`);
                      }}
                      aria-label={`Delete ${pl.name}`}
                      className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-red-300 hover:bg-red-500/10 transition shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "history" && (
        <div>
          {library.recentlyPlayed.length === 0 ? (
            <EmptyBox
              title="Listening history is empty"
              subtitle="Tracks you stream on Flick Music will appear here automatically."
              ctaLabel="Start Listening"
              ctaTo="/music"
            />
          ) : (
            <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.08] p-1.5 sm:p-2 space-y-0.5">
              {library.recentlyPlayed.map((track, idx) => (
                <MusicTrackRow
                  key={track.id}
                  track={track}
                  index={idx}
                  queueContext={library.recentlyPlayed}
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
        </div>
      )}

      {tab === "artists" && (
        <div>
          {library.savedArtists.length === 0 ? (
            <EmptyBox
              title="No saved artists yet"
              subtitle="Follow artists from their profile page to keep them close."
              ctaLabel="Explore Artists"
              ctaTo="/music/search"
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {library.savedArtists.map((artist) => (
                <Link
                  key={artist.id}
                  to={`/music/artist/${artist.id}`}
                  className="rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-4 text-center transition"
                >
                  <div className="w-24 h-24 mx-auto rounded-full overflow-hidden">
                    <MusicArtwork
                      src={artist.avatarUrl}
                      alt={artist.name}
                      variant="artist"
                      className="w-full h-full"
                    />
                  </div>
                  <p className="mt-3 text-sm font-bold text-white truncate">{artist.name}</p>
                  <p className="text-xs text-zinc-500 truncate">@{artist.handle}</p>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "saved" && (
        <div>
          {library.savedPlaylists.length === 0 ? (
            <EmptyBox
              title="No saved playlists"
              subtitle="Bookmark any playlist or album to access it here."
              ctaLabel="Browse Playlists"
              ctaTo="/music/explore"
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {library.savedPlaylists.map((pl) => (
                <Link
                  key={pl.id}
                  to={`/music/playlist/${pl.id}`}
                  className="rounded-3xl bg-white/[0.06] hover:bg-white/[0.1] backdrop-blur-xl border border-white/[0.1] p-3 transition"
                >
                  <div className="aspect-square rounded-2xl overflow-hidden">
                    <MusicArtwork
                      src={pl.artworkUrl}
                      alt={pl.name}
                      variant="playlist"
                      className="w-full h-full"
                    />
                  </div>
                  <p className="mt-2.5 text-sm font-semibold text-white truncate">{pl.name}</p>
                  <p className="text-xs text-zinc-400 truncate mt-0.5">{pl.owner.name}</p>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function EmptyBox({
  title,
  subtitle,
  ctaLabel,
  ctaTo,
  onAction,
}: {
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaTo?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-3xl bg-white/[0.05] backdrop-blur-xl border border-white/10 p-10 text-center space-y-3">
      <p className="text-base font-bold text-white">{title}</p>
      <p className="text-sm text-zinc-400 max-w-md mx-auto">{subtitle}</p>
      {ctaTo ? (
        <Link
          to={ctaTo}
          className="inline-block mt-2 px-5 py-2.5 rounded-full bg-[#ff375f] text-white text-sm font-bold"
        >
          {ctaLabel}
        </Link>
      ) : onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-2 px-5 py-2.5 rounded-full bg-[#ff375f] text-white text-sm font-bold"
        >
          {ctaLabel}
        </button>
      ) : null}
    </div>
  );
}
