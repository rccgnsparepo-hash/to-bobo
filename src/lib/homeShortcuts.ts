import {
  Fingerprint,
  Radio,
  Mic,
  PhoneCall,
  Camera,
  Gamepad2,
  Trophy,
  VenetianMask,
  Newspaper,
  Bookmark,
  BarChart3,
  MapPin,
  Info,
  Lock,
  type LucideIcon,
} from "lucide-react";

export interface HomeShortcutDef {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  to?: string;
  action?: "nearby";
  icon: LucideIcon;
  tone: string;
}

export const HOME_SHORTCUT_CATALOG: HomeShortcutDef[] = [
  {
    id: "fyop",
    label: "FYOP Finder",
    shortLabel: "FYOP",
    description: "Pattern graph, EXIF inspector, and open-web lookup",
    to: "/explore?tab=fyop",
    icon: Fingerprint,
    tone: "text-snap bg-snap/15 border-snap/30",
  },
  {
    id: "live",
    label: "Go Live",
    shortLabel: "Live",
    description: "Watch or host live video broadcasts",
    to: "/space?tab=live",
    icon: Radio,
    tone: "text-rose-400 bg-rose-500/15 border-rose-500/30",
  },
  {
    id: "rooms",
    label: "Audio Rooms",
    shortLabel: "Rooms",
    description: "Drop-in voice lounges and panels",
    to: "/space?tab=rooms",
    icon: Mic,
    tone: "text-cyan-400 bg-cyan-500/15 border-cyan-500/30",
  },
  {
    id: "calls",
    label: "Call History",
    shortLabel: "Calls",
    description: "Audio and video call logs",
    to: "/space?tab=calls",
    icon: PhoneCall,
    tone: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
  },
  {
    id: "camera",
    label: "Flick Camera",
    shortLabel: "Cam",
    description: "Capture filtered photos & video stories",
    to: "/camera",
    icon: Camera,
    tone: "text-sky-400 bg-sky-500/15 border-sky-500/30",
  },
  {
    id: "games",
    label: "Flick Games",
    shortLabel: "Games",
    description: "Arcade mini-games & leaderboards",
    to: "/games",
    icon: Gamepad2,
    tone: "text-amber-400 bg-amber-500/15 border-amber-500/30",
  },
  {
    id: "arena",
    label: "Arena",
    shortLabel: "Arena",
    description: "Challenges, duels, and streaks",
    to: "/challenges",
    icon: Trophy,
    tone: "text-snap bg-snap/15 border-snap/30",
  },
  {
    id: "anonymous",
    label: "Anonymous",
    shortLabel: "Anon",
    description: "Read & send anonymous notes",
    to: "/anonymous",
    icon: VenetianMask,
    tone: "text-purple-400 bg-purple-500/15 border-purple-500/30",
  },
  {
    id: "news",
    label: "News Wire",
    shortLabel: "News",
    description: "Live headlines & bulletins",
    to: "/explore?tab=news",
    icon: Newspaper,
    tone: "text-amber-400 bg-amber-500/15 border-amber-500/30",
  },
  {
    id: "nearby",
    label: "Around You",
    shortLabel: "Nearby",
    description: "Live spots and events nearby",
    action: "nearby",
    icon: MapPin,
    tone: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
  },
  {
    id: "bookmarks",
    label: "Saved",
    shortLabel: "Saved",
    description: "Bookmarked flicks and threads",
    to: "/bookmarks",
    icon: Bookmark,
    tone: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
  },
  {
    id: "insights",
    label: "Insights",
    shortLabel: "Stats",
    description: "Reach & engagement analytics",
    to: "/creator-insights",
    icon: BarChart3,
    tone: "text-sky-400 bg-sky-500/15 border-sky-500/30",
  },
  {
    id: "creator",
    label: "About Creator",
    shortLabel: "Creator",
    description: "Story & roadmap behind Flick",
    to: "/creator",
    icon: Info,
    tone: "text-snap bg-snap/15 border-snap/30",
  },
  {
    id: "privacy",
    label: "Privacy",
    shortLabel: "Privacy",
    description: "Status, receipts, and safety",
    to: "/settings/privacy",
    icon: Lock,
    tone: "text-muted-foreground bg-secondary border-border",
  },
];

export const DEFAULT_HOME_SHORTCUTS = ["fyop", "live", "games", "anonymous", "news", "calls"];
export const MAX_HOME_SHORTCUTS = 10;
const STORAGE_KEY = "flick:home-shortcuts:v1";
export const HOME_SHORTCUTS_EVENT = "flick:home-shortcuts-updated";

const validIds = new Set(HOME_SHORTCUT_CATALOG.map((s) => s.id));

export function loadHomeShortcutIds(): string[] {
  if (typeof window === "undefined") return [...DEFAULT_HOME_SHORTCUTS];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...DEFAULT_HOME_SHORTCUTS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HOME_SHORTCUTS];
    const cleaned = parsed.filter((id): id is string => typeof id === "string" && validIds.has(id));
    return cleaned.length > 0 ? Array.from(new Set(cleaned)).slice(0, MAX_HOME_SHORTCUTS) : [...DEFAULT_HOME_SHORTCUTS];
  } catch {
    return [...DEFAULT_HOME_SHORTCUTS];
  }
}

export function saveHomeShortcutIds(ids: string[]): string[] {
  const cleaned = Array.from(new Set(ids.filter((id) => validIds.has(id)))).slice(0, MAX_HOME_SHORTCUTS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
  } catch {
    /* ignore quota */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(HOME_SHORTCUTS_EVENT, { detail: { ids: cleaned } }));
  }
  return cleaned;
}

export function getShortcutById(id: string): HomeShortcutDef | undefined {
  return HOME_SHORTCUT_CATALOG.find((item) => item.id === id);
}
