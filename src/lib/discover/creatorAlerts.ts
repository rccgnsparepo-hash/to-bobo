// Discover / News Wire Creator Update Alerts.
// Uses Flick's shared cached `/api/discover` endpoint (zero per-user YouTube search calls),
// tracks seen video IDs to prevent duplicates, supports muting individual creators,
// and uses accurate "has a new video available" wording.

import { readAppPrefs } from "@/lib/appPrefs";

export interface CreatorSubscription {
  channelId: string;
  creatorName: string;
  muted: boolean;
  lastSeenVideoId?: string;
  updatedAt: number;
}

export interface CreatorNewVideoAlert {
  id: string;
  channelId: string;
  creatorName: string;
  videoId: string;
  title: string;
  body: string;
  deepLink: string;
  publishedAt?: string;
}

const SUBS_KEY = "flick:discover_creator_subs_v1";
const SEEN_VIDEOS_KEY = "flick:discover_seen_videos_v1";

export function readCreatorSubscriptions(): CreatorSubscription[] {
  try {
    const raw = localStorage.getItem(SUBS_KEY);
    return raw ? (JSON.parse(raw) as CreatorSubscription[]) : [];
  } catch {
    return [];
  }
}

function saveCreatorSubscriptions(subs: CreatorSubscription[]) {
  try {
    localStorage.setItem(SUBS_KEY, JSON.stringify(subs));
  } catch {}
}

export function toggleCreatorFollowAlert(channelId: string, creatorName: string, follow: boolean): CreatorSubscription[] {
  const subs = readCreatorSubscriptions();
  const idx = subs.findIndex((s) => s.channelId === channelId);
  if (follow) {
    if (idx === -1) {
      subs.push({ channelId, creatorName, muted: false, updatedAt: Date.now() });
    } else {
      subs[idx] = { ...subs[idx], creatorName, muted: false, updatedAt: Date.now() };
    }
  } else if (idx !== -1) {
    subs.splice(idx, 1);
  }
  saveCreatorSubscriptions(subs);
  return subs;
}

export function setCreatorMuted(channelId: string, muted: boolean): CreatorSubscription[] {
  const subs = readCreatorSubscriptions().map((s) =>
    s.channelId === channelId ? { ...s, muted, updatedAt: Date.now() } : s
  );
  saveCreatorSubscriptions(subs);
  return subs;
}

function readSeenVideoIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_VIDEOS_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function saveSeenVideoIds(ids: Set<string>) {
  try {
    localStorage.setItem(SEEN_VIDEOS_KEY, JSON.stringify(Array.from(ids).slice(-250)));
  } catch {}
}

export async function checkFollowedCreatorUpdates(): Promise<CreatorNewVideoAlert[]> {
  const prefs = readAppPrefs();
  if (!prefs.newsPopups || !prefs.newsCreatorVideoAlerts) return [];

  const activeSubs = readCreatorSubscriptions().filter((s) => !s.muted);
  if (activeSubs.length === 0) return [];

  const subByChannel = new Map(activeSubs.map((s) => [s.channelId, s]));
  const seen = readSeenVideoIds();
  const alerts: CreatorNewVideoAlert[] = [];

  try {
    // Shared cached server endpoint — never triggers per-user YouTube search quotas
    const res = await fetch("/api/discover?section=latest", { cache: "no-store" });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        id?: string;
        videoId?: string;
        channelId?: string;
        channelTitle?: string;
        title?: string;
        publishedAt?: string;
      }>;
    };
    const items = Array.isArray(json.items) ? json.items : [];
    let dirty = false;

    for (const item of items) {
      const videoId = String(item.videoId || item.id || "").trim();
      const channelId = String(item.channelId || "").trim();
      if (!videoId || !channelId) continue;
      const sub = subByChannel.get(channelId);
      if (!sub || seen.has(videoId)) continue;

      seen.add(videoId);
      dirty = true;
      const name = sub.creatorName || item.channelTitle || "Creator";
      const safeTitle = String(item.title || "New upload").trim().slice(0, 100);
      alerts.push({
        id: `creator:${channelId}:${videoId}`,
        channelId,
        creatorName: name,
        videoId,
        title: `${name} has a new video available`,
        body: safeTitle,
        deepLink: `/discover?v=${encodeURIComponent(videoId)}`,
        publishedAt: item.publishedAt,
      });
    }

    if (dirty) saveSeenVideoIds(seen);
  } catch {
    // Silent on offline/network hiccup
  }
  return alerts;
}
