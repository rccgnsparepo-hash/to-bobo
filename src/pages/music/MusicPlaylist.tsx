import { useEffect, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Heart,
  Loader2,
  Pencil,
  Play,
  Share2,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { MusicTrackRow } from "@/components/music/MusicTrackRow";
import type { MusicOutletContext } from "@/components/music/MusicShell";
import { fetchPlaylistById, formatTrackDuration } from "@/lib/music/audiusClient";
import {
  deleteUserPlaylist,
  moveTrackInPlaylist,
  removeTrackFromPlaylist,
  renameUserPlaylist,
  toggleSavePlaylist,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import { playTrack, toggleShuffle, useMusicPlayer } from "@/lib/music/musicPlayerEngine";
import type { MusicPlaylist } from "@/lib/music/types";
import { toast } from "sonner";

export default function MusicPlaylist() {
  const { playlistId = "" } = useParams();
  const navigate = useNavigate();
  const { openAddToPlaylist, openShare } = useOutletContext<MusicOutletContext>();
  const library = useMusicLibrary();
  const player = useMusicPlayer();

  const isLocal = playlistId.startsWith("flpl_");
  const localPlaylist = isLocal
    ? library.userPlaylists.find((p) => p.id === playlistId) ?? null
    : null;

  const [remotePlaylist, setRemotePlaylist] = useState<MusicPlaylist | null>(null);
  const [loading, setLoading] = useState(!isLocal);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");

  useEffect(() => {
    if (isLocal || !playlistId) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchPlaylistById(playlistId, controller.signal)
      .then((pl) => {
        if (controller.signal.aborted) return;
        setRemotePlaylist(pl);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load playlist.");
        setLoading(false);
      });

    return () => controller.abort();
  }, [playlistId, isLocal]);

  const playlist: MusicPlaylist | null = isLocal
    ? localPlaylist
      ? {
          id: localPlaylist.id,
          provider: "flick",
          name: localPlaylist.name,
          description: localPlaylist.description,
          isUserCreated: true,
          artworkUrl: localPlaylist.tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
          owner: { id: "me", name: "You", handle: "flick" },
          trackCount: localPlaylist.tracks.length,
          totalDurationSec: localPlaylist.tracks.reduce((s, t) => s + (t.durationSec || 0), 0),
          tracks: localPlaylist.tracks,
        }
      : null
    : remotePlaylist;

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#C5E863]" />
        <span className="text-sm">Loading playlist…</span>
      </div>
    );
  }

  if (error || !playlist) {
    return (
      <div className="rounded-2xl bg-[#13161c] p-8 space-y-3">
        <p className="text-lg font-bold text-white">Playlist not found</p>
        <p className="text-sm text-zinc-400">
          {error || "This playlist may have been deleted or is unavailable."}
        </p>
        <Link
          to="/music/library"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#C5E863]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Library</span>
        </Link>
      </div>
    );
  }

  const tracks = playlist.tracks || [];
  const saved = !isLocal && library.savedPlaylists.some((p) => p.id === playlist.id);

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    renameUserPlaylist(playlist.id, editName, editDesc);
    setEditing(false);
    toast.success("Playlist updated");
  };

  const handleDelete = () => {
    deleteUserPlaylist(playlist.id);
    toast.success("Playlist deleted");
    navigate("/music/library?tab=playlists");
  };

  return (
    <div className="space-y-8">
      <Link
        to={isLocal ? "/music/library?tab=playlists" : "/music"}
        className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </Link>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end gap-6">
        <div className="w-40 h-40 sm:w-48 sm:h-48 rounded-3xl overflow-hidden shadow-2xl ring-1 ring-white/10 shrink-0">
          <MusicArtwork
            src={playlist.artworkUrl}
            alt={playlist.name}
            variant="playlist"
            className="w-full h-full"
          />
        </div>

        <div className="flex-1 min-w-0 space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#C5E863]">
            {isLocal ? "Personal Playlist" : playlist.isAlbum ? "Album · Audius" : "Playlist · Audius"}
          </p>
          {editing ? (
            <form onSubmit={handleSaveEdit} className="space-y-2 max-w-md">
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#13161c] border border-[#C5E863] text-white text-sm"
                autoFocus
              />
              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="Description"
                className="w-full h-10 px-3 rounded-xl bg-[#13161c] border border-white/10 text-white text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-full bg-[#C5E863] text-[#090a0c] text-xs font-bold"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-3 py-1.5 rounded-full bg-white/10 text-xs text-zinc-200"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white">
                {playlist.name}
              </h1>
              {playlist.description && (
                <p className="text-sm text-zinc-400 max-w-2xl">{playlist.description}</p>
              )}
            </>
          )}
          <div className="flex flex-wrap items-center gap-x-2 text-sm text-zinc-400">
            <span className="text-white font-medium">{playlist.owner.name}</span>
            <span>·</span>
            <span className="tabular-nums">
              {tracks.length} {tracks.length === 1 ? "track" : "tracks"}
            </span>
            {playlist.totalDurationSec ? (
              <>
                <span>·</span>
                <span className="tabular-nums">{formatTrackDuration(playlist.totalDurationSec)}</span>
              </>
            ) : null}
          </div>

          <div className="pt-2 flex flex-wrap items-center gap-2.5">
            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void playTrack(tracks[0], { queue: tracks })}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-[#C5E863] hover:bg-[#d2f07b] text-[#090a0c] font-bold text-sm"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Play All</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!player.shuffle) toggleShuffle();
                    const pick = tracks[Math.floor(Math.random() * tracks.length)];
                    void playTrack(pick, { queue: tracks });
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-sm font-semibold"
                >
                  <Shuffle className="w-4 h-4" />
                  <span>Shuffle</span>
                </button>
              </>
            )}

            {!isLocal && (
              <button
                type="button"
                onClick={() => {
                  const next = toggleSavePlaylist(playlist);
                  toast.success(next ? "Saved to Library" : "Removed from Library");
                }}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-sm font-semibold transition ${
                  saved ? "bg-white/15 text-[#C5E863]" : "bg-white/10 hover:bg-white/20 text-white"
                }`}
              >
                <Heart className={`w-4 h-4 ${saved ? "fill-[#C5E863]" : ""}`} />
                <span>{saved ? "Saved" : "Save"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                openShare({
                  kind: "playlist",
                  id: playlist.id,
                  provider: playlist.provider,
                  title: playlist.name,
                  subtitle: `${playlist.owner.name} · ${tracks.length} tracks`,
                  artworkUrl: playlist.artworkUrl,
                })
              }
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
              aria-label="Share playlist"
            >
              <Share2 className="w-4 h-4" />
            </button>

            {isLocal && !editing && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditName(playlist.name);
                    setEditDesc(playlist.description || "");
                    setEditing(true);
                  }}
                  className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                  aria-label="Edit playlist"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="w-10 h-10 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-200 flex items-center justify-center"
                  aria-label="Delete playlist"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Tracks list */}
      {tracks.length === 0 ? (
        <div className="rounded-2xl bg-[#13161c] p-10 text-center space-y-2">
          <p className="text-base font-bold text-white">This playlist is empty</p>
          <p className="text-sm text-zinc-400">
            Search Audius tracks and tap “Add to playlist” to build it out.
          </p>
          <Link
            to="/music/search"
            className="inline-block mt-2 px-5 py-2.5 rounded-full bg-[#C5E863] text-[#090a0c] text-sm font-bold"
          >
            Find Tracks
          </Link>
        </div>
      ) : (
        <div className="space-y-1">
          {tracks.map((track, idx) => (
            <MusicTrackRow
              key={`${track.id}_${idx}`}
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
              trailingExtra={
                isLocal ? (
                  <div className="hidden sm:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveTrackInPlaylist(playlist.id, idx, idx - 1)}
                      aria-label="Move up"
                      className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:text-white disabled:opacity-25"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === tracks.length - 1}
                      onClick={() => moveTrackInPlaylist(playlist.id, idx, idx + 1)}
                      aria-label="Move down"
                      className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:text-white disabled:opacity-25"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTrackFromPlaylist(playlist.id, track.id)}
                      aria-label="Remove from playlist"
                      className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:text-red-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
