/**
 * Persistent FYOP Watchlists & Repeatable Investigation Dossiers.
 * Stored locally so investigators can pin clues, attach notes, and re-run scans instantly.
 */

export type WatchlistItemType = "query" | "person" | "hashtag" | "host" | "post";

export interface FyopWatchItem {
  id: string;
  type: WatchlistItemType;
  label: string;
  query: string;
  notes?: string;
  tags: string[];
  pinned: boolean;
  postId?: string;
  lastSummary?: string;
  lastSourceCount?: number;
  createdAt: string;
  lastRunAt?: string;
}

const WATCHLIST_KEY = "flick:fyop_watchlists_v1";
export const WATCHLIST_EVENT = "flick:fyop-watchlists-updated";

export function loadFyopWatchlist(): FyopWatchItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FyopWatchItem[]) : [];
  } catch {
    return [];
  }
}

function saveFyopWatchlist(items: FyopWatchItem[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {}
  window.dispatchEvent(new Event(WATCHLIST_EVENT));
}

export function addFyopWatchItem(input: {
  type: WatchlistItemType;
  label: string;
  query: string;
  notes?: string;
  tags?: string[];
  postId?: string;
  lastSummary?: string;
  lastSourceCount?: number;
}): FyopWatchItem {
  const existing = loadFyopWatchlist();
  const normalizedQuery = input.query.trim().toLowerCase();
  const match = existing.find(
    (item) =>
      (input.postId && item.postId === input.postId) ||
      (!input.postId && item.query.trim().toLowerCase() === normalizedQuery && item.type === input.type),
  );

  const now = new Date().toISOString();
  if (match) {
    const updated: FyopWatchItem = {
      ...match,
      label: input.label || match.label,
      notes: input.notes ?? match.notes,
      tags: input.tags ? Array.from(new Set([...match.tags, ...input.tags])) : match.tags,
      lastSummary: input.lastSummary ?? match.lastSummary,
      lastSourceCount: input.lastSourceCount ?? match.lastSourceCount,
      lastRunAt: input.lastSummary ? now : match.lastRunAt,
    };
    saveFyopWatchlist([updated, ...existing.filter((x) => x.id !== match.id)]);
    return updated;
  }

  const created: FyopWatchItem = {
    id: `wl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: input.type,
    label: input.label.trim().slice(0, 80) || input.query.trim().slice(0, 80),
    query: input.query.trim().slice(0, 200),
    notes: input.notes?.trim() || "",
    tags: input.tags ?? [],
    pinned: false,
    postId: input.postId,
    lastSummary: input.lastSummary?.slice(0, 320),
    lastSourceCount: input.lastSourceCount,
    createdAt: now,
    lastRunAt: input.lastSummary ? now : undefined,
  };
  saveFyopWatchlist([created, ...existing]);
  return created;
}

export function updateFyopWatchItem(
  id: string,
  patch: Partial<Pick<FyopWatchItem, "notes" | "pinned" | "label" | "lastSummary" | "lastSourceCount" | "lastRunAt">>,
): FyopWatchItem[] {
  const next = loadFyopWatchlist().map((item) => (item.id === id ? { ...item, ...patch } : item));
  next.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  saveFyopWatchlist(next);
  return next;
}

export function removeFyopWatchItem(id: string): FyopWatchItem[] {
  const next = loadFyopWatchlist().filter((item) => item.id !== id);
  saveFyopWatchlist(next);
  return next;
}

export function isPostInWatchlist(postId: string): boolean {
  return loadFyopWatchlist().some((item) => item.postId === postId);
}
