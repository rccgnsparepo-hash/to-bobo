import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Compass,
  Headphones,
  Home,
  Library,
  Plus,
  Radio,
  Search,
} from "lucide-react";
import { MusicMiniPlayer } from "@/components/music/MusicOverlays";
import {
  openGlobalAddToPlaylist,
  openGlobalShareMusic,
} from "@/components/music/GlobalMusicPlayerHost";
import {
  createUserPlaylist,
  useMusicLibrary,
} from "@/lib/music/musicLibraryStore";
import type { MusicSharePayload, MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export interface MusicOutletContext {
  openAddToPlaylist: (track: MusicTrack) => void;
  openShare: (payload: MusicSharePayload) => void;
}

const DESKTOP_NAV = [
  { to: "/music", label: "Home", icon: Home, exact: true },
  { to: "/music/search", label: "Search", icon: Search },
  { to: "/music/explore", label: "Explore", icon: Compass },
  { to: "/music/rooms", label: "Rooms", icon: Radio },
  { to: "/music/library", label: "Library", icon: Library },
] as const;

const MOBILE_PILL_NAV = [
  { to: "/music", label: "Home", icon: Home, exact: true },
  { to: "/music/explore", label: "Explore", icon: Compass },
  { to: "/music/rooms", label: "Rooms", icon: Radio },
  { to: "/music/library", label: "Library", icon: Library },
] as const;

export function MusicShell() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const library = useMusicLibrary();

  const isActive = (item: { to: string; exact?: boolean }) =>
    item.exact ? pathname === item.to : pathname.startsWith(item.to);

  const handleQuickCreatePlaylist = () => {
    const pl = createUserPlaylist(`Playlist ${library.userPlaylists.length + 1}`);
    toast.success(`Created "${pl.name}"`);
    navigate(`/music/playlist/${pl.id}`);
  };

  const outletCtx: MusicOutletContext = {
    openAddToPlaylist: openGlobalAddToPlaylist,
    openShare: openGlobalShareMusic,
  };

  const searchActive = pathname.startsWith("/music/search");

  return (
    <div className="h-full w-full flex flex-col lg:flex-row bg-[#050608] text-white overflow-hidden">
      {/* Desktop Glass Sidebar */}
      <aside className="hidden lg:flex w-[264px] shrink-0 flex-col bg-white/[0.03] backdrop-blur-3xl border-r border-white/[0.08] h-full">
        <div className="px-5 pt-6 pb-5 flex items-center justify-between gap-2">
          <Link to="/music" className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#ff375f] to-[#ff6482] text-white flex items-center justify-center shadow-[0_6px_20px_rgba(255,55,95,0.4)]">
              <Headphones className="w-4 h-4 stroke-[2.5]" />
            </span>
            <span className="text-lg font-extrabold tracking-tight text-white">Flick Music</span>
          </Link>
        </div>

        <nav className="px-3 space-y-1" aria-label="Flick Music navigation">
          {DESKTOP_NAV.map((item) => {
            const active = isActive(item);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-sm font-medium transition whitespace-nowrap ${
                  active
                    ? "bg-white/[0.14] text-white font-semibold border border-white/[0.15] shadow-sm backdrop-blur-xl"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                }`}
              >
                <item.icon className={`w-4 h-4 shrink-0 ${active ? "text-[#ff375f]" : ""}`} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-6 px-4 flex-1 min-h-0 flex flex-col">
          <div className="flex items-center justify-between px-1 mb-2">
            <span className="text-xs font-semibold text-zinc-400">Your Playlists</span>
            <button
              type="button"
              onClick={handleQuickCreatePlaylist}
              aria-label="Create playlist"
              className="w-7 h-7 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition"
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
                  className={`block px-3 py-2 rounded-xl text-sm truncate transition ${
                    pathname === `/music/playlist/${pl.id}`
                      ? "bg-white/[0.12] text-white font-medium"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  {pl.name}
                </Link>
              ))
            )}
          </div>
        </div>

        <div className="p-4 border-t border-white/[0.07]">
          <Link
            to="/"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl text-sm text-zinc-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Flick</span>
          </Link>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative">
        {/* Compact frosted mobile top bar */}
        <header className="lg:hidden shrink-0 flex items-center justify-between px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] bg-[#050608]/80 backdrop-blur-2xl border-b border-white/[0.07] z-20">
          <Link to="/music" className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#ff375f] to-[#ff6482] text-white flex items-center justify-center shadow-[0_4px_14px_rgba(255,55,95,0.4)]">
              <Headphones className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
            <span className="text-base font-extrabold tracking-tight">Flick Music</span>
          </Link>
          <Link
            to="/"
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.1] hover:bg-white/[0.18] backdrop-blur-xl border border-white/[0.12] text-xs font-semibold text-white whitespace-nowrap shrink-0 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Flick</span>
          </Link>
        </header>

        {/* Scrollable Music page viewport (extra bottom padding clears floating dock & mini-player) */}
        <main className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-6 lg:px-10 py-5 lg:py-8">
          <div className="max-w-[1180px] mx-auto pb-40 lg:pb-24">
            <Outlet context={outletCtx} />
          </div>
        </main>

        {/* Desktop docked Mini-Player */}
        <div className="hidden lg:block pointer-events-none fixed bottom-4 right-8 left-[288px] z-40">
          <MusicMiniPlayer />
        </div>

        {/* Mobile Floating Liquid-Glass Mini-Player + Bottom Pill Dock + Detached Search Orb */}
        <div
          className="lg:hidden fixed inset-x-0 bottom-0 z-40 px-3 sm:px-5 pointer-events-none flex flex-col gap-2"
          style={{ paddingBottom: "max(0.7rem, env(safe-area-inset-bottom))" }}
        >
          <MusicMiniPlayer />

          <div className="flex items-center gap-2.5 max-w-md w-full mx-auto">
            <nav
              aria-label="Mobile music navigation"
              className="pointer-events-auto flex-1 h-[58px] rounded-full bg-[#16181f]/75 backdrop-blur-3xl border border-white/20 shadow-[0_14px_40px_rgba(0,0,0,0.65)] px-1.5 grid grid-cols-4 items-center"
            >
              {MOBILE_PILL_NAV.map((item) => {
                const active = isActive(item);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`flex flex-col items-center justify-center gap-0.5 h-11 rounded-full text-[10.5px] font-semibold transition ${
                      active
                        ? "bg-white/[0.15] text-white shadow-inner"
                        : "text-zinc-300/80 hover:text-white"
                    }`}
                  >
                    <item.icon
                      className={`w-[19px] h-[19px] ${active ? "text-[#ff375f]" : ""}`}
                    />
                    <span className="leading-none">{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <Link
              to="/music/search"
              aria-label="Search music"
              className={`pointer-events-auto w-[58px] h-[58px] rounded-full backdrop-blur-3xl border shadow-[0_14px_40px_rgba(0,0,0,0.65)] flex items-center justify-center shrink-0 transition ${
                searchActive
                  ? "bg-white/25 border-white/40 text-[#ff375f]"
                  : "bg-[#16181f]/75 border-white/20 text-white hover:bg-white/15"
              }`}
            >
              <Search className="w-[22px] h-[22px] stroke-[2.3]" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
