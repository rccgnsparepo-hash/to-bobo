import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  LayoutGrid,
  Search,
  Radio,
  PhoneCall,
  Mic,
  Gamepad2,
  Trophy,
  VenetianMask,
  Newspaper,
  Fingerprint,
  Bookmark,
  ShieldCheck,
  BarChart3,
  Info,
  Lock,
  ShieldAlert,
  ChevronRight,
  Compass,
  MapPin,
  Headphones,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { openNearbyDiscovery } from "@/lib/location/userLocation";
import { loadFyopWatchlist, WATCHLIST_EVENT } from "@/lib/fyop/watchlists";

interface HubTile {
  title: string;
  description: string;
  to?: string;
  onClick?: () => void;
  icon: typeof LayoutGrid;
  accent: string;
  badge?: string;
}

interface HubSection {
  title: string;
  items: HubTile[];
}

export default function HubPage() {
  const { profile } = useAuth();
  const [query, setQuery] = useState("");
  const [watchlistCount, setWatchlistCount] = useState(() => {
    try {
      return loadFyopWatchlist().length;
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    const sync = () => {
      try {
        setWatchlistCount(loadFyopWatchlist().length);
      } catch {
        setWatchlistCount(0);
      }
    };
    window.addEventListener(WATCHLIST_EVENT, sync);
    return () => window.removeEventListener(WATCHLIST_EVENT, sync);
  }, []);

  const isAdmin =
    (profile as { role?: string } | null)?.role === "admin" ||
    (profile as { is_admin?: boolean } | null)?.is_admin === true;

  const sections: HubSection[] = useMemo(() => {
    const list: HubSection[] = [
      {
        title: "Intelligence & Discovery",
        items: [
          {
            title: "FYOP Pattern Finder",
            description: "Find where posts and photos come from across Flick and the web.",
            to: "/explore?tab=fyop",
            icon: Fingerprint,
            accent: "text-snap bg-snap/15 border-snap/30",
            badge: watchlistCount > 0 ? `${watchlistCount} saved` : undefined,
          },
          {
            title: "Explore Flicks",
            description: "Trending flicks, tags, creators, and live verified search.",
            to: "/explore",
            icon: Compass,
            accent: "text-sky-400 bg-sky-500/15 border-sky-500/30",
          },
          {
            title: "Around You",
            description: "Nearby hangouts, events, and local spots powered by OpenStreetMap.",
            onClick: () => openNearbyDiscovery(),
            icon: MapPin,
            accent: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
          },
          {
            title: "News Wire",
            description: "Live headlines and institutional bulletins inside Flick.",
            to: "/explore?tab=news",
            icon: Newspaper,
            accent: "text-amber-400 bg-amber-500/15 border-amber-500/30",
          },
        ],
      },
      {
        title: "Spaces, Calls & Live",
        items: [
          {
            title: "Flick Music",
            description: "Full-length Audius streaming, personal playlists, and synced listening rooms.",
            to: "/music",
            icon: Headphones,
            accent: "text-[#C5E863] bg-[#C5E863]/15 border-[#C5E863]/30",
            badge: "New",
          },
          {
            title: "Go Live & Spaces",
            description: "Widescreen video broadcasts, screen share, and viewer chat.",
            to: "/space?tab=live",
            icon: Radio,
            accent: "text-rose-400 bg-rose-500/15 border-rose-500/30",
          },
          {
            title: "Audio Rooms",
            description: "Drop-in voice lounges and live speaker panels.",
            to: "/space?tab=rooms",
            icon: Mic,
            accent: "text-cyan-300 bg-cyan-500/15 border-cyan-500/30",
          },
          {
            title: "Call History",
            description: "Missed, answered, and outgoing audio/video call logs.",
            to: "/space?tab=calls",
            icon: PhoneCall,
            accent: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
          },
        ],
      },
      {
        title: "Community & Play",
        items: [
          {
            title: "Flick Games",
            description: "Fast arcade mini-games with leaderboards and challenges.",
            to: "/games",
            icon: Gamepad2,
            accent: "text-amber-400 bg-amber-500/15 border-amber-500/30",
          },
          {
            title: "Arena & Challenges",
            description: "Weekly creative prompts, duels, and streak boards.",
            to: "/challenges",
            icon: Trophy,
            accent: "text-snap bg-snap/15 border-snap/30",
          },
          {
            title: "Anonymous Vault",
            description: "Send and read anonymous notes safely without leaking identity.",
            to: "/anonymous",
            icon: VenetianMask,
            accent: "text-purple-400 bg-purple-500/15 border-purple-500/30",
          },
        ],
      },
      {
        title: "Creator, Saved & Safety",
        items: [
          {
            title: "About Creator",
            description: "The story, engineering vision, and roadmap behind Flick.",
            to: "/creator",
            icon: Info,
            accent: "text-snap bg-snap/15 border-snap/30",
          },
          {
            title: "Creator Insights",
            description: "Reach, engagement velocity, and audience trends for your flicks.",
            to: "/creator-insights",
            icon: BarChart3,
            accent: "text-sky-400 bg-sky-500/15 border-sky-500/30",
          },
          {
            title: "Saved Bookmarks",
            description: "Your saved flicks, threads, and references in one place.",
            to: "/bookmarks",
            icon: Bookmark,
            accent: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
          },
          {
            title: "Verification",
            description: "Verify your creator identity and earn the Flick badge.",
            to: "/verification",
            icon: ShieldCheck,
            accent: "text-snap bg-snap/15 border-snap/30",
          },
          {
            title: "Privacy Center",
            description: "Online status, read receipts, muted words, and safety controls.",
            to: "/settings/privacy",
            icon: Lock,
            accent: "text-muted-foreground bg-secondary border-border",
          },
        ],
      },
    ];

    if (isAdmin) {
      list[list.length - 1].items.push({
        title: "Admin Moderation",
        description: "Review reports, security clusters, and account standing.",
        to: "/admin/moderation",
        icon: ShieldAlert,
        accent: "text-rose-400 bg-rose-500/15 border-rose-500/30",
      });
    }

    return list;
  }, [isAdmin, watchlistCount]);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q),
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [query, sections]);

  return (
    <div className="w-full max-w-4xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-24 xl:pb-8 space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-snap/15 border border-snap/35 text-snap grid place-items-center shrink-0">
            <LayoutGrid className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl font-bold text-foreground leading-tight">
              Flick Hub
            </h1>
            <p className="text-xs text-muted-foreground">
              Every tool, space, game, and intelligence feature grouped cleanly in one place.
            </p>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a feature (FYOP, Calls, About Creator, Live, Games…)"
            className="w-full h-11 rounded-2xl bg-card border border-border pl-10 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-snap/40"
          />
        </div>
      </header>

      <div className="space-y-6">
        {filteredSections.map((section) => (
          <section key={section.title} className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground px-1">
              {section.title}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {section.items.map((item) => {
                const Icon = item.icon;
                const inner = (
                  <>
                    <div
                      className={`w-11 h-11 rounded-xl border grid place-items-center shrink-0 ${item.accent}`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[15px] text-foreground truncate">
                          {item.title}
                        </span>
                        {item.badge && (
                          <span className="px-2 py-0.5 rounded-full bg-snap/15 text-snap text-[10.5px] font-mono font-bold shrink-0">
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-[12.5px] text-muted-foreground line-clamp-2 mt-0.5 leading-snug">
                        {item.description}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-snap group-hover:translate-x-0.5 transition shrink-0" />
                  </>
                );

                const cls =
                  "group w-full text-left rounded-2xl border border-border bg-card hover:border-snap/40 hover:bg-secondary/40 p-4 sm:p-4.5 flex items-center gap-3.5 transition cursor-pointer";

                return item.to ? (
                  <Link key={item.title} to={item.to} className={cls}>
                    {inner}
                  </Link>
                ) : (
                  <button
                    key={item.title}
                    type="button"
                    onClick={item.onClick}
                    className={cls}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          </section>
        ))}

        {filteredSections.length === 0 && (
          <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
            No Flick features match “{query}”.
          </div>
        )}
      </div>
    </div>
  );
}
