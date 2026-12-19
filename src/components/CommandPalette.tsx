import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Search,
  Home,
  Compass,
  MessageCircle,
  User,
  Bell,
  Gamepad2,
  BarChart3,
  Bookmark,
  Shield,
  BadgeCheck,
  Radio,
  Plus,
  Building2,
  Volume2,
  VolumeX,
  BellRing,
  CornerDownLeft,
  X,
  VenetianMask,
} from "lucide-react";
import { INSTITUTION_NEWS_CATEGORIES } from "@/lib/institutionalNews";
import { soundEngine } from "@/lib/soundEngine";
import { sendSmartNativeNotification } from "@/lib/notifications/smartPush";
import { toast } from "sonner";

interface CommandItem {
  id: string;
  label: string;
  subtitle: string;
  group: "Actions" | "Navigate" | "Institutional News";
  keywords: string;
  icon: typeof Home;
  run: () => void;
}

interface CommandPaletteProps {
  onOpenNotifications: () => void;
}

export function CommandPalette({ onOpenNotifications }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(() => soundEngine.isSoundEnabled());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onSoundPref = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === "boolean") setSoundEnabled(detail.enabled);
    };
    const onOpenEvent = () => {
      setOpen(true);
      setQuery("");
      setActiveIndex(0);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const isModifierK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (isModifierK || (e.key === "/" && !isEditable && !open)) {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            setQuery("");
            setActiveIndex(0);
          }
          return next;
        });
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("flick:open-command-palette", onOpenEvent);
    window.addEventListener("flick:sound-pref-updated", onSoundPref);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("flick:open-command-palette", onOpenEvent);
      window.removeEventListener("flick:sound-pref-updated", onSoundPref);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(t);
    }
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };

    const base: CommandItem[] = [
      {
        id: "action-new-flick",
        label: "Create New Flick",
        subtitle: "Open composer for a standard post, media or poll",
        group: "Actions",
        keywords: "post write compose create flick status",
        icon: Plus,
        run: closeAnd(() =>
          window.dispatchEvent(
            new CustomEvent("flick:open-post-modal", { detail: { mode: "flick" } })
          )
        ),
      },
      {
        id: "action-publish-news",
        label: "Publish Institutional News",
        subtitle: "Post a categorized bulletin as an institution",
        group: "Actions",
        keywords: "institution news campus press notice publish announce bulletin",
        icon: Building2,
        run: closeAnd(() =>
          window.dispatchEvent(
            new CustomEvent("flick:open-post-modal", { detail: { mode: "institution" } })
          )
        ),
      },
      {
        id: "action-notifications",
        label: "Open Notifications Inbox",
        subtitle: "View recent mentions, likes & alerts",
        group: "Actions",
        keywords: "alerts bell inbox notifications",
        icon: Bell,
        run: closeAnd(onOpenNotifications),
      },
      {
        id: "action-news-drawer",
        label: "Open Institutional News Drawer",
        subtitle: "View live official & campus bulletins separately",
        group: "Actions",
        keywords: "institutional news drawer wire bulletins alerts",
        icon: Building2,
        run: closeAnd(() => window.dispatchEvent(new CustomEvent("flick:open-news-drawer"))),
      },
      {
        id: "action-test-push",
        label: "Send Test Native Push",
        subtitle: "Verify Web Service Worker or Electron .exe notification delivery",
        group: "Actions",
        keywords: "push native desktop notification test exe alert",
        icon: BellRing,
        run: closeAnd(async () => {
          const res = await sendSmartNativeNotification({
            title: "Flick Native Push Ready",
            body: "Smart coalescing & native delivery confirmed.",
            kind: "system",
            url: "/settings/privacy",
            urgency: "normal",
            forceEvenIfFocused: true,
          });
          if (res.delivered) {
            toast.success(`Delivered via ${res.channel}`);
          } else {
            toast.info("Enable push permission in Privacy Center to receive OS banners");
          }
        }),
      },
      {
        id: "action-toggle-sound",
        label: soundEnabled ? "Mute App Sound Effects" : "Enable App Sound Effects",
        subtitle: "Toggle chime & interaction sound feedback",
        group: "Actions",
        keywords: "audio sound mute chime volume",
        icon: soundEnabled ? Volume2 : VolumeX,
        run: closeAnd(() => {
          const next = !soundEngine.isSoundEnabled();
          soundEngine.setSoundEnabled(next);
          setSoundEnabled(next);
          toast.info(next ? "App sounds enabled" : "App sounds muted");
        }),
      },
      {
        id: "nav-home",
        label: "Home Feed",
        subtitle: "For You & Following timeline",
        group: "Navigate",
        keywords: "home feed timeline",
        icon: Home,
        run: closeAnd(() => navigate("/")),
      },
      {
        id: "nav-explore",
        label: "Explore & Live Trends",
        subtitle: "Search, Trend Dashboard & suggested creators",
        group: "Navigate",
        keywords: "explore search trends hashtags discover",
        icon: Compass,
        run: closeAnd(() => navigate("/explore")),
      },
      {
        id: "nav-dms",
        label: "Direct Messages",
        subtitle: "Encrypted 1:1 & group chats",
        group: "Navigate",
        keywords: "messages dm chat inbox",
        icon: MessageCircle,
        run: closeAnd(() => navigate("/messages")),
      },
      {
        id: "nav-anonymous",
        label: "Anonymous Vault",
        subtitle: "Unattributed drops, heat ratings & deadliest rankings",
        group: "Navigate",
        keywords: "anonymous secret ngl vault rankings confessions roasts drop",
        icon: VenetianMask,
        run: closeAnd(() => navigate("/anonymous")),
      },
      {
        id: "nav-insights",
        label: "Creator Insights & Trend Dashboard",
        subtitle: "Real-time Recharts analytics & topic momentum",
        group: "Navigate",
        keywords: "analytics creator insights charts dashboard trends",
        icon: BarChart3,
        run: closeAnd(() => navigate("/creator-insights")),
      },
      {
        id: "nav-bookmarks",
        label: "Bookmarks",
        subtitle: "Saved posts and bulletins",
        group: "Navigate",
        keywords: "saved bookmarks",
        icon: Bookmark,
        run: closeAnd(() => navigate("/bookmarks")),
      },
      {
        id: "nav-privacy",
        label: "Privacy Center & Push Controls",
        subtitle: "Typing visibility, Smart Push mode & quiet hours",
        group: "Navigate",
        keywords: "settings privacy push notifications typing presence security",
        icon: Shield,
        run: closeAnd(() => navigate("/settings/privacy")),
      },
      {
        id: "nav-profile",
        label: "Profile",
        subtitle: "Your Flick identity & posts",
        group: "Navigate",
        keywords: "profile account bio",
        icon: User,
        run: closeAnd(() => navigate("/profile")),
      },
      {
        id: "nav-live",
        label: "Go Live & Flick Space",
        subtitle: "Audio rooms, live video & calls",
        group: "Navigate",
        keywords: "live space stream audio video",
        icon: Radio,
        run: closeAnd(() => navigate("/space?tab=live")),
      },
      {
        id: "nav-games",
        label: "Flick Games",
        subtitle: "Play Arcade & Level Devil",
        group: "Navigate",
        keywords: "games arcade play",
        icon: Gamepad2,
        run: closeAnd(() => navigate("/games")),
      },
      {
        id: "nav-verify",
        label: "Verification",
        subtitle: "Creator & institution verification",
        group: "Navigate",
        keywords: "badge verify verified",
        icon: BadgeCheck,
        run: closeAnd(() => navigate("/verification")),
      },
      {
        id: "news-all",
        label: "All Institutional News",
        subtitle: "Browse verified bulletins across all categories",
        group: "Institutional News",
        keywords: "institutional news desk categories bulletins all",
        icon: Building2,
        run: closeAnd(() => navigate("/explore?tab=news")),
      },
    ];

    for (const cat of INSTITUTION_NEWS_CATEGORIES) {
      base.push({
        id: `news-${cat.id}`,
        label: `${cat.label} News`,
        subtitle: cat.description,
        group: "Institutional News",
        keywords: `news institution ${cat.id} ${cat.label} ${cat.hashtag}`,
        icon: Building2,
        run: closeAnd(() => navigate(`/explore?tab=news&cat=${cat.id}`)),
      });
    }

    return base;
  }, [navigate, onOpenNotifications, soundEnabled]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filtered.length > 0) setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].run();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Quick Command Palette"
            className="w-full max-w-lg rounded-2xl bg-card border border-border shadow-2xl overflow-hidden"
          >
            {/* Search input row */}
            <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-secondary/40">
              <Search className="w-4 h-4 text-snap shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleInputKeyDown}
                placeholder="Jump to feed, institutional news, privacy, or run action..."
                className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition"
                aria-label="Close palette"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Results */}
            <div ref={listRef} className="max-h-[56vh] overflow-y-auto p-2 space-y-1">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  No commands match "{query}".
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  const showGroup =
                    idx === 0 || filtered[idx - 1].group !== item.group;
                  const Icon = item.icon;
                  return (
                    <div key={item.id}>
                      {showGroup && (
                        <div className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          {item.group}
                        </div>
                      )}
                      <button
                        type="button"
                        data-cmd-index={idx}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={item.run}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition ${
                          isActive
                            ? "bg-snap/15 text-foreground border border-snap/35"
                            : "text-foreground/90 hover:bg-secondary/70 border border-transparent"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-8 h-8 rounded-lg grid place-items-center shrink-0 ${
                              isActive
                                ? "bg-snap text-snap-foreground"
                                : "bg-secondary text-muted-foreground"
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{item.label}</div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              {item.subtitle}
                            </div>
                          </div>
                        </div>
                        {isActive && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-snap shrink-0" />
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer hints */}
            <div className="flex items-center justify-between px-4 py-2 border-t border-border bg-secondary/25 text-[11px] text-muted-foreground tabular-nums">
              <div className="flex items-center gap-3">
                <span>↑↓ Navigate</span>
                <span>↵ Open</span>
                <span>Esc Close</span>
              </div>
              <span className="font-mono text-[10px]">Ctrl+K / /</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
