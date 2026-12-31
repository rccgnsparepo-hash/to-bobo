import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
  Compass,
  Headphones,
  Home,
  Library,
  Plus,
  Radio,
  Search,
} from "lucide-react";
import {
  AddToPlaylistModal,
  MusicFullPlayer,
  MusicMiniPlayer,
  MusicQueueDrawer,
  ShareMusicModal,
} from "@/components/music/MusicOverlays";
import {
  createUserPlaylist,
  syncMusicLibraryFromCloud,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import type { MusicSharePayload, MusicTrack } from "@/lib/music/types";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";

export interface MusicOutletContext {
  openAddToPlaylist: (track: MusicTrack) => void;
  openShare: (payload: MusicSharePayload) => void;
}

const MUSIC_NAV = [
  { to: "/music", label: "Home", icon: Home, exact: true },
  { to: "/music/search", label: "Search", icon: Search },
  { to: "/music/explore", label: "Explore", icon: Compass },
  { to: "/music/library", label: "Library", icon: Library },
  { to: "/music/rooms", label: "Rooms", icon: Radio },
] as const;

export function MusicShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const library = useMusicLibrary();

  const [playlistModalTrack, setPlaylistModalTrack] = useState<MusicTrack | null>(null);
  const [sharePayload, setSharePayload] = useState<MusicSharePayload | null>(null);

  useEffect(() => {
    if (user?.id) {
      void syncMusicLibraryFromCloud(user.id);
    }
  }, [user?.id]);

  const isActive = (item: (typeof MUSIC_NAV)[number]) =>
    "exact" in item && item.exact ? pathname === item.to : pathname.startsWith(item.to);

  const handleQuickCreatePlaylist = () => {
    const pl = createUserPlaylist(`Playlist ${library.userPlaylists.length + 1}`);
    toast.success(`Created "${pl.name}"`);
    navigate(`/music/playlist/${pl.id}`);
  };

  const outletCtx: MusicOutletContext = {
    openAddToPlaylist: (track) => setPlaylistModalTrack(track),
    openShare: (payload) => setSharePayload(payload),
  };

  return (
    <div className="h-full w-full flex flex-col lg:flex-row bg-[#090a0c] text-white overflow-hidden">
      {/* Desktop dedicated Music Sidebar */}
      <aside className="hidden lg:flex w-[256px] shrink-0 flex-col bg-[#0e1015] border-r border-white/[0.06] h-full">
        <div className="px-5 pt-6 pb-5 flex items-center justify-between gap-2">
          <Link to="/music" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-8 h-8 rounded-lg bg-[#C5E863] text-[#090a0c] flex items-center justify-center">
              <Headphones className="w-4 h-4 stroke-[2.5]" />
            </span>
            <span className="text-lg font-bold tracking-tight text-white">Flick Music</span>
          </Link>
        </div>

        <nav className="px-3 space-y-1" aria-label="Flick Music navigation">
          {MUSIC_NAV.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition whitespace-nowrap ${
                  active
                    ? "bg-[#C5E863] text-[#090a0c] font-semibold"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-6 px-4 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between px-1 mb-2">
            <span className="text-xs font-medium text-zinc-500">Your Playlists</span>
            <button
              type="button"
              onClick={handleQuickCreatePlaylist}
              aria-label="Create playlist"
              className="w-7 h-7 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto space-y-0.5 pr-1">
            {library.userPlaylists.length === 0 ? (
              <p className="text-xs text-zinc-600 px-1 py-2">
                No playlists yet. Create one to organize your favorite tracks.
              </p>
            ) : (
              library.userPlaylists.map((pl) => (
                <Link
                  key={pl.id}
                  to={`/music/playlist/${pl.id}`}
                  className={`block px-2.5 py-2 rounded-lg text-sm truncate transition ${
                    pathname === `/music/playlist/${pl.id}`
                      ? "bg-white/10 text-white font-medium"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
                  }`}
                >
                  {pl.name}
                </Link>
              ))
            )}
          </div>
        </div>

        <div className="p-4 border-t border-white/[0.06] space-y-1">
          {import.meta.env.DEV && (
            <Link
              to="/music/dev-compare"
              className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs transition ${
                pathname === "/music/dev-compare"
                  ? "bg-amber-400/20 text-amber-200 font-semibold"
                  : "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.05]"
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Compare (Dev)</span>
            </Link>
          )}
          <Link
            to="/"
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-zinc-400 hover:text-white hover:bg-white/[0.06] transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Flick</span>
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative">
        {/* Compact mobile top bar */}
        <header className="lg:hidden shrink-0 flex items-center justify-between px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] bg-[#090a0c]/95 backdrop-blur-md border-b border-white/[0.06]">
          <Link to="/music" className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span className="w-7 h-7 rounded-lg bg-[#C5E863] text-[#090a0c] flex items-center justify-center">
              <Headphones className="w-4 h-4 stroke-[2.5]" />
            </span>
            <span className="text-base font-bold tracking-tight">Flick Music</span>
          </Link>
          <Link
            to="/"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] text-xs font-medium text-zinc-200 hover:bg-white/15 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Flick</span>
          </Link>
        </header>

        {/* Scrollable Music page viewport */}
        <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-6 lg:px-10 py-5 lg:py-8">
          <div className="max-w-[1180px] mx-auto pb-8">
            <Outlet context={outletCtx} />
          </div>
        </main>

        {/* Persistent Mini-Player across all Music routes */}
        <MusicMiniPlayer />

        {/* Mobile Music Bottom Navigation */}
        <nav
          aria-label="Mobile music navigation"
          className="lg:hidden shrink-0 bg-[#0e1015]/95 backdrop-blur-xl border-t border-white/[0.08] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5"
        >
          {MUSIC_NAV.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] rounded-xl text-[11px] font-medium transition ${
                  active ? "text-[#C5E863]" : "text-zinc-500 hover:text-zinc-200"
                }`}
              >
                <item.icon className="w-5 h-5" />
                <span className="whitespace-nowrap">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Global Music Overlays */}
      <MusicFullPlayer
        onAddToPlaylist={(track) => setPlaylistModalTrack(track)}
        onShare={(track) =>
          setSharePayload({
            kind: "track",
            id: track.id,
            provider: track.provider,
            title: track.title,
            subtitle: track.artist.name,
            artworkUrl: track.artworkUrl,
            durationSec: track.durationSec,
          })
        }
      />
      <MusicQueueDrawer />
      <AddToPlaylistModal
        track={playlistModalTrack}
        onClose={() => setPlaylistModalTrack(null)}
      />
      <ShareMusicModal
        payload={sharePayload}
        onClose={() => setSharePayload(null)}
      />
    </div>
  );
}
