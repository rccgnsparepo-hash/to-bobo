// Flick Product Updates & "What's New" release notes store.
// Reads from Supabase `product_updates` when available, gracefully falling back to
// curated local release notes so `/whats-new` always renders cleanly before SQL migration.

import { supabase } from "@/integrations/supabase/client";

export interface ProductUpdateItem {
  id: string;
  version: string;
  title: string;
  summary: string;
  category: "feature" | "improvement" | "fix" | "community";
  howToSteps: string[];
  deepLink: string;
  ctaLabel: string;
  publishedAt: string;
  notifyUsers?: boolean;
}

const SEEN_KEY = "flick:whats_new_last_seen_id";
const LOCAL_CUSTOM_KEY = "flick:custom_product_updates_v1";

export const BUILTIN_PRODUCT_UPDATES: ProductUpdateItem[] = [
  {
    id: "upd-2027-01-notifications-alumni",
    version: "2027.1",
    title: "Rich Message Alerts, Flick Doodles & MTU Alumni Space",
    summary:
      "We removed legacy typing-stopped push spam, upgraded DM and group notifications with privacy controls and quick reply, added Flick Doodles as the default chat wallpaper, and launched a dedicated Alumni section inside MTU Space.",
    category: "feature",
    howToSteps: [
      "Open Settings → Notifications to tune message previews, sounds, quiet hours, and Discover creator alerts.",
      "Open any chat menu and choose Doodles, Plain, or Custom wallpaper.",
      "Visit Flick Space → Alumni to explore the directory, events, mentorship, and verification.",
    ],
    deepLink: "/settings/notifications",
    ctaLabel: "Open Notification Settings",
    publishedAt: "2027-01-02T00:00:00Z",
  },
  {
    id: "upd-2026-12-music-lyrics",
    version: "2026.12",
    title: "Live Synchronised Lyrics & Lock-Screen Music",
    summary:
      "Listen with time-synced LRCLIB lyrics inside Flick Music, share tracks directly into chat, and control playback from the Android notification panel and lock screen.",
    category: "feature",
    howToSteps: [
      "Play any song in Flick Music and tap the lyrics toggle.",
      "Use the share button to send the track card into a direct or group chat.",
    ],
    deepLink: "/music",
    ctaLabel: "Open Flick Music",
    publishedAt: "2026-12-18T00:00:00Z",
  },
  {
    id: "upd-2026-12-discover",
    version: "2026.12",
    title: "Flick Discover Experience",
    summary:
      "Explore curated short-form and long-form entertainment, follow creators, save videos, and share watch cards with friends.",
    category: "improvement",
    howToSteps: [
      "Tap Discover from the navigation bar to browse categories or switch to the vertical feed.",
      "Follow creators to receive optional new-video alerts.",
    ],
    deepLink: "/discover",
    ctaLabel: "Explore Discover",
    publishedAt: "2026-12-05T00:00:00Z",
  },
];

function readLocalCustom(): ProductUpdateItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_CUSTOM_KEY);
    return raw ? (JSON.parse(raw) as ProductUpdateItem[]) : [];
  } catch {
    return [];
  }
}

export async function fetchProductUpdates(): Promise<{
  items: ProductUpdateItem[];
  source: "supabase" | "local";
}> {
  const local = [...readLocalCustom(), ...BUILTIN_PRODUCT_UPDATES];
  try {
    const sb = supabase as unknown as {
      from: (t: string) => {
        select: (cols: string) => {
          eq: (k: string, v: boolean) => {
            order: (c: string, opts: { ascending: boolean }) => {
              limit: (n: number) => Promise<{ data: Record<string, unknown>[] | null; error: unknown }>;
            };
          };
        };
      };
    };
    const { data, error } = await sb
      .from("product_updates")
      .select("id, version, title, summary, category, how_to_steps, deep_link, cta_label, published_at")
      .eq("is_published", true)
      .order("published_at", { ascending: false })
      .limit(30);
    if (!error && Array.isArray(data) && data.length > 0) {
      const remote: ProductUpdateItem[] = data.map((r) => ({
        id: String(r.id),
        version: String(r.version || ""),
        title: String(r.title || ""),
        summary: String(r.summary || ""),
        category: (["feature", "improvement", "fix", "community"].includes(String(r.category))
          ? String(r.category)
          : "feature") as ProductUpdateItem["category"],
        howToSteps: Array.isArray(r.how_to_steps) ? r.how_to_steps.map(String) : [],
        deepLink: String(r.deep_link || "/"),
        ctaLabel: String(r.cta_label || "Try it"),
        publishedAt: String(r.published_at || new Date().toISOString()),
      }));
      const seenIds = new Set(remote.map((i) => i.id));
      return { items: [...remote, ...BUILTIN_PRODUCT_UPDATES.filter((b) => !seenIds.has(b.id))], source: "supabase" };
    }
  } catch {
    // Fallback cleanly before migration is run
  }
  return { items: local, source: "local" };
}

export async function publishProductUpdate(
  draft: Omit<ProductUpdateItem, "id" | "publishedAt">
): Promise<{ item: ProductUpdateItem; persistedRemote: boolean }> {
  const item: ProductUpdateItem = {
    ...draft,
    id: `upd-${crypto.randomUUID()}`,
    publishedAt: new Date().toISOString(),
  };

  try {
    const sb = supabase as unknown as {
      from: (t: string) => {
        insert: (row: Record<string, unknown>) => Promise<{ error: unknown }>;
      };
    };
    const { error } = await sb.from("product_updates").insert({
      version: item.version,
      title: item.title,
      summary: item.summary,
      category: item.category,
      how_to_steps: item.howToSteps,
      deep_link: item.deepLink,
      cta_label: item.ctaLabel,
      published_at: item.publishedAt,
      is_published: true,
    });
    if (!error) {
      return { item, persistedRemote: true };
    }
  } catch {}

  const existing = readLocalCustom();
  try {
    localStorage.setItem(LOCAL_CUSTOM_KEY, JSON.stringify([item, ...existing].slice(0, 20)));
  } catch {}
  return { item, persistedRemote: false };
}

export function markWhatsNewSeen(latestId: string) {
  try {
    localStorage.setItem(SEEN_KEY, latestId);
  } catch {}
}

export function hasUnreadWhatsNew(latestId: string): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) !== latestId;
  } catch {
    return false;
  }
}
