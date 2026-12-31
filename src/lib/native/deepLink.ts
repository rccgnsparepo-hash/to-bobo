// Notification payload → in-app route. Called from OneSignal click handler AND
// from `App.appUrlOpen` / `App.getLaunchUrl` for cold-start deep links (flick://...).
import type { NavigateFunction } from "react-router-dom";
import { APP_URL_SCHEME } from "@/config/onesignal";

export type NotifKind =
  | "message" | "group_message" | "message_reply" | "message_reaction"
  | "call" | "like" | "like_comment" | "like_story"
  | "comment" | "reaction" | "follow" | "verification"
  | "post" | "trending" | "mention" | "tag"
  | "story" | "story_mention" | "story_reply"
  | "music" | "music_track" | "music_artist" | "music_playlist"
  | "news" | "system";

export type NotifPayload = {
  type?: NotifKind | string;
  kind?: NotifKind | string;
  resourceId?: string;
  senderId?: string;
  actorId?: string;
  deepLink?: string; // absolute route, e.g. "/messages/abc" or "flick://messages/abc"
  url?: string;
  [k: string]: unknown;
};

const PENDING_DEEP_LINK_KEY = "flick:pending_deep_link";
let pendingMemoryPath: string | null = null;

/** Queue a deep-link path when a notification is tapped during cold start before React Router mounts. */
export function queuePendingDeepLink(path: string | null | undefined) {
  if (!path) return;
  const normalized = normalizePath(path);
  pendingMemoryPath = normalized;
  try {
    sessionStorage.setItem(PENDING_DEEP_LINK_KEY, normalized);
  } catch {
    /* noop */
  }
}

/** Drain any queued cold-start deep link once the router is ready. */
export function consumePendingDeepLink(): string | null {
  let path = pendingMemoryPath;
  pendingMemoryPath = null;
  try {
    const stored = sessionStorage.getItem(PENDING_DEEP_LINK_KEY);
    if (!path && stored) path = stored;
    sessionStorage.removeItem(PENDING_DEEP_LINK_KEY);
  } catch {
    /* noop */
  }
  return path;
}

/** Map a notification payload to a React Router path. Returns null when unroutable. */
export function payloadToPath(data: NotifPayload | null | undefined): string | null {
  if (!data) return null;
  // Explicit deepLink or relative url wins.
  if (typeof data.deepLink === "string" && data.deepLink) {
    return normalizePath(data.deepLink);
  }
  if (typeof data.url === "string" && data.url) {
    return normalizePath(data.url);
  }
  const id = String(data.resourceId ?? data.senderId ?? data.actorId ?? "");
  const kind = String(data.type ?? data.kind ?? "");
  switch (kind) {
    case "message":
    case "group_message":
    case "message_reply":
    case "message_reaction":
      return id ? `/messages/${encodeURIComponent(id)}` : "/messages";
    case "call":
      return "/calls";
    case "follow":
      return id ? `/u/${encodeURIComponent(id)}` : "/profile";
    case "like":
    case "comment":
    case "reaction":
    case "trending":
    case "post":
    case "mention":
    case "tag":
    case "like_comment":
      return id ? `/post/${encodeURIComponent(id)}` : "/";
    case "story_reply": {
      const sender = String(data.senderId ?? data.actorId ?? "");
      const storyId = String(data.story_id ?? data.resourceId ?? "");
      if (sender) {
        return storyId
          ? `/messages/${encodeURIComponent(sender)}?story=${encodeURIComponent(storyId)}`
          : `/messages/${encodeURIComponent(sender)}`;
      }
      return storyId ? `/?story=${encodeURIComponent(storyId)}` : "/";
    }
    case "story":
    case "story_mention":
    case "like_story": {
      const storyId = String(data.story_id ?? data.resourceId ?? id);
      return storyId ? `/?story=${encodeURIComponent(storyId)}` : "/";
    }
    case "music":
    case "music_track": {
      const trackId = String(data.trackId ?? data.track_id ?? data.resourceId ?? id);
      return trackId ? `/music/track/${encodeURIComponent(trackId)}` : "/music";
    }
    case "music_artist": {
      const artistId = String(data.artistId ?? data.artist_id ?? data.resourceId ?? id);
      return artistId ? `/music/artist/${encodeURIComponent(artistId)}` : "/music";
    }
    case "music_playlist": {
      const playlistId = String(data.playlistId ?? data.playlist_id ?? data.resourceId ?? id);
      return playlistId ? `/music/playlist/${encodeURIComponent(playlistId)}` : "/music";
    }
    case "news":
    case "news_wire":
    case "NEWS_WIRE": {
      const nwId = String(data.newsWireId ?? data.articleId ?? data.resourceId ?? "");
      return nwId ? `/news/read?id=${encodeURIComponent(nwId)}` : "/news";
    }
    default:
      return null;
  }
}

const ALLOWED_ORIGINS = new Set([
  "https://itzflick.vercel.app",
  "http://localhost:3000",
]);

/** Strip a flick:// scheme prefix and normalize to a safe relative in-app path. */
export function normalizePath(input: string): string {
  let s = input.trim();
  if (!s) return "/";

  const lower = s.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("vbscript:")) {
    return "/";
  }

  const schemeDouble = `${APP_URL_SCHEME}://`;
  const schemeSingle = `${APP_URL_SCHEME}:/`;
  if (s.startsWith(schemeDouble)) s = "/" + s.slice(schemeDouble.length);
  else if (s.startsWith(schemeSingle)) s = "/" + s.slice(schemeSingle.length);

  if (s.startsWith("http://") || s.startsWith("https://")) {
    try {
      const u = new URL(s);
      const currentOrigin = typeof window !== "undefined" ? window.location.origin : "";
      if (!ALLOWED_ORIGINS.has(u.origin) && u.origin !== currentOrigin) {
        return "/";
      }
      s = u.pathname + u.search + u.hash;
    } catch {
      return "/";
    }
  }

  // Block protocol-relative open redirects like "//evil.com"
  if (s.startsWith("//")) return "/";
  s = s.replace(/^\/+/, "/");
  if (!s.startsWith("/")) s = "/" + s;
  return s;
}

/** Guard against double-navigation when both OS + JS handlers fire near-simultaneously. */
let lastPath: { path: string; at: number } | null = null;
export function navigateOnce(nav: NavigateFunction, path: string) {
  const normalized = normalizePath(path);
  const now = Date.now();
  if (lastPath && lastPath.path === normalized && now - lastPath.at < 800) return;
  lastPath = { path: normalized, at: now };
  nav(normalized);
}
