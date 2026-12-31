import { useEffect, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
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
      <div className="py-20 flex items-center justify-center gap-2 text-zinc-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#ff375f]" />
        <span className="text-sm">Loading playlist…</span>
      </div>
    );
  }

  if (error || !playlist) {
    return (
      <div className="rounded-3xl bg-white/[0.05] backdrop-blur-2xl border border-white/10 p-8 space-y-3">
        <p className="text-lg font-bold text-white">Playlist not found</p>
        <p className="text-sm text-zinc-400">
          {error || "This playlist may have been deleted or is unavailable."}
        </p>
        <Link
          to="/music/library"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#ff375f]"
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
    <div className="relative space-y-7">
      {/* Ambient top artwork halo matching Apple Music Album/Playlist reference */}
      {playlist.artworkUrl && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-x-0 top-0 h-[420px] opacity-30 blur-3xl -z-0"
          style={{
            backgroundImage: `url("${playlist.artworkUrl}")`,
            backgroundSize: "cover",
            backgroundPosition: "center top",
          }}
        />
      )}

      {/* Top Glass Header Controls */}
      <div className="relative z-10 flex items-center justify-between">
        <Link
          to={isLocal ? "/music/library?tab=playlists" : "/music"}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] backdrop-blur-2xl border border-white/15 flex items-center justify-center text-white transition"
        >
          <ArrowLeft className="w-4.5 h-4.5" />
        </Link>

        <div className="flex items-center gap-2">
          {!isLocal && (
            <button
              type="button"
              onClick={() => {
                const next = toggleSavePlaylist(playlist);
                toast.success(next ? "Saved to Library" : "Removed from Library");
              }}
              aria-label={saved ? "Saved to Library" : "Save Playlist"}
              className={`w-10 h-10 rounded-full backdrop-blur-2xl border flex items-center justify-center transition ${
                saved
                  ? "bg-[#ff375f] border-[#ff375f] text-white"
                  : "bg-white/[0.1] hover:bg-white/[0.18] border-white/15 text-white"
              }`}
            >
              {saved ? <Check className="w-4.5 h-4.5 stroke-[2.5]" /> : <Plus className="w-4.5 h-4.5" />}
            </button>
          )}

          {isLocal && !editing && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditName(playlist.name);
                  setEditDesc(playlist.description || "");
                  setEditing(true);
                }}
                className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] backdrop-blur-2xl border border-white/15 text-white flex items-center justify-center transition"
                aria-label="Edit playlist"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="w-10 h-10 rounded-full bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-rose-200 flex items-center justify-center transition"
                aria-label="Delete playlist"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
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
            className="w-10 h-10 rounded-full bg-white/[0.1] hover:bg-white/[0.18] backdrop-blur-2xl border border-white/15 text-white flex items-center justify-center transition"
            aria-label="Share playlist"
          >
            <MoreHorizontal className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Centered Album/Playlist Artwork + Title + Crimson Curator + Dual Glass Play/Shuffle */}
      <div className="relative z-10 flex flex-col items-center text-center space-y-4">
        <div className="w-56 h-56 sm:w-64 sm:h-64 rounded-2xl overflow-hidden shadow-[0_28px_80px_rgba(0,0,0,0.75)] ring-1 ring-white/15">
          <MusicArtwork
            src={playlist.artworkUrl}
            alt={playlist.name}
            variant="playlist"
            className="w-full h-full"
          />
        </div>

        {editing ? (
          <form onSubmit={handleSaveEdit} className="space-y-2 w-full max-w-sm pt-2">
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full h-10 px-3.5 rounded-xl bg-white/10 border border-[#ff375f] text-white text-sm text-center"
              autoFocus
            />
            <input
              type="text"
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              placeholder="Description"
              className="w-full h-10 px-3.5 rounded-xl bg-white/10 border border-white/15 text-white text-sm text-center"
            />
            <div className="flex justify-center gap-2">
              <button
                type="submit"
                className="px-5 py-1.5 rounded-full bg-[#ff375f] text-white text-xs font-bold"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-4 py-1.5 rounded-full bg-white/10 text-xs text-zinc-200"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-1 max-w-lg px-2">
            <h1 className="text-2xl sm:text-4xl font-black tracking-tight text-white">
              {playlist.name}
            </h1>
            <p className="text-base font-semibold text-[#ff375f]">
              {playlist.owner.name}
            </p>
            <p className="text-xs text-zinc-400 tabular-nums">
              {isLocal ? "Personal Playlist" : playlist.isAlbum ? "Album" : "Playlist"} ·{" "}
              {tracks.length} {tracks.length === 1 ? "song" : "songs"}
              {playlist.totalDurationSec ? ` · ${formatTrackDuration(playlist.totalDurationSec)}` : ""}
            </p>
            {playlist.description && (
              <p className="text-xs text-zinc-400 pt-1 line-clamp-2">{playlist.description}</p>
            )}
          </div>
        )}

        {/* Dual Play & Shuffle Glass Pill Buttons */}
        {tracks.length > 0 && (
          <div className="w-full max-w-sm grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={() => void playTrack(tracks[0], { queue: tracks })}
              className="h-12 rounded-2xl bg-white/[0.11] hover:bg-white/[0.17] backdrop-blur-2xl border border-white/15 text-[#ff375f] font-bold text-sm flex items-center justify-center gap-2 transition active:scale-97"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Play</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!player.shuffle) toggleShuffle();
                const pick = tracks[Math.floor(Math.random() * tracks.length)];
                void playTrack(pick, { queue: tracks });
              }}
              className="h-12 rounded-2xl bg-white/[0.11] hover:bg-white/[0.17] backdrop-blur-2xl border border-white/15 text-[#ff375f] font-bold text-sm flex items-center justify-center gap-2 transition active:scale-97"
            >
              <Shuffle className="w-4 h-4" />
              <span>Shuffle</span>
            </button>
          </div>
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
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition"
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>Share in Flick</span>
        </button>
      </div>

      {/* Tracks list */}
      <div className="relative z-10">
        {tracks.length === 0 ? (
          <div className="rounded-3xl bg-white/[0.05] backdrop-blur-2xl border border-white/10 p-10 text-center space-y-2">
            <p className="text-base font-bold text-white">This playlist is empty</p>
            <p className="text-sm text-zinc-400">
              Search Flick Music tracks and tap “Add to playlist” to build it out.
            </p>
            <Link
              to="/music/search"
              className="inline-block mt-2 px-5 py-2.5 rounded-full bg-[#ff375f] text-white text-sm font-bold"
            >
              Find Tracks
            </Link>
          </div>
        ) : (
          <div className="rounded-3xl bg-white/[0.04] backdrop-blur-xl border border-white/[0.09] p-1.5 sm:p-2 divide-y divide-white/[0.05]">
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
                        className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:text-rose-300"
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
    </div>
  );
}
