/**
 * Typed Audiomack Data API v1 client adapter for Flick Music.
 *
 * Talks exclusively to Flick's server-side `/api/audiomack` proxy so OAuth 1.0a
 * consumer keys/secrets are never exposed to the browser or APK.
 *
 * When credentials are not configured on the server, every call returns an
 * honest structured `credentials_required` outcome with zero fake tracks.
 * Playback URL resolution stays disabled unless the server explicitly confirms
 * both credentials AND `AUDIOMACK_PLAYBACK_AUTHORIZED=true`.
 */

import type {
  MusicArtist,
  MusicPlaylist,
  MusicSearchResults,
  MusicTrack,
  PlaybackAuthStatus,
} from "@/lib/music/types";

export type AudiomackAuthStatus =
  | "credentials_required"
  | "playback_not_authorized"
  | "authorized"
  | "error";

export interface AudiomackConfigInfo {
  provider: "audiomack";
  baseUrl: string;
  hasConsumerCreds: boolean;
  hasUserToken: boolean;
  playbackAuthorized: boolean;
  authorizationStatus: AudiomackAuthStatus;
  docsUrl: string;
  verifiedNote: string;
}

export interface AudiomackSearchOutcome {
  ok: boolean;
  status: number;
  authorizationStatus: AudiomackAuthStatus;
  latencyMs: number;
  results: MusicSearchResults;
  error?: string;
}

export interface AudiomackPlayProbeResult {
  authorized: boolean;
  status: number;
  authorizationStatus: AudiomackAuthStatus;
  streamUrl: string | null;
  error?: string;
}

const API_BASE = "/api/audiomack";

let cachedConfig: { data: AudiomackConfigInfo; expiresAt: number } | null = null;

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function pickArtwork(obj: Record<string, unknown>): { small: string | null; large: string | null } {
  const large = str(obj.image_base) || str(obj.image_url) || str(obj.image) || null;
  const small = str(obj.image) || str(obj.image_url) || large;
  return { small, large };
}

function mapAudiomackArtist(raw: Record<string, unknown>): MusicArtist | null {
  const slug = str(raw.url_slug) || str(raw.id);
  const name = str(raw.name) || str(raw.artist);
  if (!slug || !name) return null;
  const { small } = pickArtwork(raw);
  return {
    id: `am-${slug}`,
    provider: "audiomack",
    handle: slug,
    name,
    bio: str(raw.bio) || null,
    avatarUrl: small,
    followerCount: num(raw.followers),
    trackCount: num(raw.total_uploads),
    isVerified: raw.verified === true || raw.verified === "yes" || raw.verified === 1,
    location: str(raw.hometown) || null,
  };
}

function mapAudiomackTrack(
  raw: Record<string, unknown>,
  playbackAuthorized: boolean,
): MusicTrack | null {
  const id = str(raw.id);
  const title = str(raw.title);
  if (!id || !title) return null;

  const uploader = (raw.uploader && typeof raw.uploader === "object"
    ? raw.uploader
    : {}) as Record<string, unknown>;
  const artistName = str(raw.artist) || str(uploader.name) || "Unknown artist";
  const artistSlug = str(uploader.url_slug) || str(raw.artist_slug) || "";
  const { small, large } = pickArtwork(raw);
  const durationSec = num(raw.duration);
  const releaseTs = num(raw.released);
  const releaseYear = releaseTs > 0 ? new Date(releaseTs * 1000).getUTCFullYear() : null;
  const stats = (raw.stats && typeof raw.stats === "object"
    ? raw.stats
    : {}) as Record<string, unknown>;
  const playbackStatus: PlaybackAuthStatus = playbackAuthorized
    ? "playable"
    : "playback_not_authorized";

  return {
    id: `am-${id}`,
    provider: "audiomack",
    title,
    artist: {
      id: artistSlug ? `am-${artistSlug}` : "",
      name: artistName,
      handle: artistSlug || artistName.toLowerCase().replace(/\s+/g, ""),
      avatarUrl: str(uploader.image) || null,
      isVerified:
        uploader.verified === true ||
        uploader.verified === "yes" ||
        raw.verified === true,
    },
    artworkUrl: small,
    artworkLargeUrl: large,
    durationSec,
    genre: str(raw.genre) || null,
    albumTitle: str(raw.album) || null,
    releaseDate: releaseTs > 0 ? new Date(releaseTs * 1000).toISOString() : null,
    releaseYear: releaseYear && releaseYear > 1900 ? releaseYear : null,
    description: str(raw.description) || null,
    lyrics: str(raw.lyrics) || null,
    isrc: str(raw.isrc) || null,
    playCount: num(stats.plays) || num(raw.plays),
    favoriteCount: num(stats.favorites) || num(raw.favorites),
    repostCount: num(stats.reposts) || num(raw.reposts),
    streamable: playbackAuthorized,
    playbackStatus,
    permalink: str(raw.url_slug)
      ? `https://audiomack.com/${artistSlug || "song"}/song/${str(raw.url_slug)}`
      : null,
  };
}

function mapAudiomackPlaylist(raw: Record<string, unknown>): MusicPlaylist | null {
  const id = str(raw.id);
  const name = str(raw.title) || str(raw.name);
  if (!id || !name) return null;
  const uploader = (raw.uploader && typeof raw.uploader === "object"
    ? raw.uploader
    : {}) as Record<string, unknown>;
  const { small } = pickArtwork(raw);
  const type = str(raw.type).toLowerCase();
  return {
    id: `am-${id}`,
    provider: "audiomack",
    name,
    description: str(raw.description) || null,
    isAlbum: type === "album",
    artworkUrl: small,
    owner: {
      id: str(uploader.url_slug) ? `am-${str(uploader.url_slug)}` : "",
      name: str(uploader.name) || str(raw.artist) || "Audiomack",
      handle: str(uploader.url_slug) || "audiomack",
      avatarUrl: str(uploader.image) || null,
      isVerified: uploader.verified === true || uploader.verified === "yes",
    },
    trackCount: num(raw.track_count) || (Array.isArray(raw.tracks) ? raw.tracks.length : 0),
  };
}

export async function getAudiomackConfig(signal?: AbortSignal): Promise<AudiomackConfigInfo> {
  if (cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.data;
  }
  const fallback: AudiomackConfigInfo = {
    provider: "audiomack",
    baseUrl: "https://api.audiomack.com/v1",
    hasConsumerCreds: false,
    hasUserToken: false,
    playbackAuthorized: false,
    authorizationStatus: "credentials_required",
    docsUrl: "https://audiomack.com/data-api/docs",
    verifiedNote:
      "Audiomack API configuration could not be checked right now. Official OAuth 1.0a credentials are required.",
  };

  try {
    const res = await fetch(`${API_BASE}?action=config`, { signal });
    if (!res.ok) return fallback;
    const data = (await res.json()) as Partial<AudiomackConfigInfo>;
    const info: AudiomackConfigInfo = {
      ...fallback,
      ...data,
    };
    cachedConfig = { data: info, expiresAt: Date.now() + 60_000 };
    return info;
  } catch {
    return fallback;
  }
}

export async function searchAudiomackCatalog(
  query: string,
  limit = 15,
  signal?: AbortSignal,
): Promise<AudiomackSearchOutcome> {
  const empty: MusicSearchResults = { tracks: [], artists: [], playlists: [] };
  const started = performance.now();

  try {
    const url = `${API_BASE}?action=search&q=${encodeURIComponent(query)}&show=all&limit=${limit}`;
    const res = await fetch(url, { signal });
    const latencyMs = Math.round(performance.now() - started);
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (res.status === 401 || json.authorizationStatus === "credentials_required") {
      return {
        ok: false,
        status: res.status || 401,
        authorizationStatus: "credentials_required",
        latencyMs: typeof json.latencyMs === "number" ? json.latencyMs : latencyMs,
        results: empty,
        error:
          typeof json.error === "string"
            ? json.error
            : "Audiomack search requires official OAuth 1.0a consumer credentials on the server.",
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        authorizationStatus: "error",
        latencyMs: typeof json.latencyMs === "number" ? json.latencyMs : latencyMs,
        results: empty,
        error:
          typeof json.error === "string"
            ? json.error
            : `Audiomack search returned HTTP ${res.status}.`,
      };
    }

    const cfg = await getAudiomackConfig(signal);
    const rawItems = Array.isArray(json.results)
      ? json.results
      : Array.isArray(json.data)
        ? json.data
        : [];

    const tracks: MusicTrack[] = [];
    const artists: MusicArtist[] = [];
    const playlists: MusicPlaylist[] = [];

    for (const item of rawItems) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const type = str(obj.type).toLowerCase();
      if (type === "artist") {
        const a = mapAudiomackArtist(obj);
        if (a) artists.push(a);
      } else if (type === "album" || type === "playlist") {
        const pl = mapAudiomackPlaylist(obj);
        if (pl) playlists.push(pl);
      } else {
        const t = mapAudiomackTrack(obj, cfg.playbackAuthorized);
        if (t) tracks.push(t);
      }
    }

    return {
      ok: true,
      status: 200,
      authorizationStatus: cfg.authorizationStatus,
      latencyMs: typeof json.latencyMs === "number" ? json.latencyMs : latencyMs,
      results: { tracks, artists, playlists },
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return {
      ok: false,
      status: 0,
      authorizationStatus: "error",
      latencyMs: Math.round(performance.now() - started),
      results: empty,
      error: "Could not reach the Audiomack proxy endpoint.",
    };
  }
}

export async function probeAudiomackPlaybackStatus(
  signal?: AbortSignal,
): Promise<AudiomackPlayProbeResult> {
  try {
    const res = await fetch(`${API_BASE}?action=play`, { method: "GET", signal });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      authorized: Boolean(json.authorized),
      status: res.status,
      authorizationStatus:
        json.authorizationStatus === "authorized" ||
        json.authorizationStatus === "playback_not_authorized" ||
        json.authorizationStatus === "credentials_required"
          ? json.authorizationStatus
          : "error",
      streamUrl: null,
      error: typeof json.error === "string" ? json.error : undefined,
    };
  } catch {
    return {
      authorized: false,
      status: 0,
      authorizationStatus: "error",
      streamUrl: null,
      error: "Could not verify Audiomack playback authorization status.",
    };
  }
}

/**
 * Resolves an authorized Audiomack stream URL via Flick's server proxy.
 * Strips the internal `am-` prefix before calling `POST /api/audiomack?action=play`.
 */
export async function requestAudiomackPlayUrl(
  trackId: string,
  signal?: AbortSignal,
): Promise<AudiomackPlayProbeResult> {
  const cleanId = trackId.replace(/^am-/, "");
  try {
    const res = await fetch(
      `${API_BASE}?action=play&id=${encodeURIComponent(cleanId)}&confirm=1`,
      { method: "POST", signal },
    );
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        authorized: false,
        status: res.status,
        authorizationStatus:
          json.authorizationStatus === "playback_not_authorized" ||
          json.authorizationStatus === "credentials_required"
            ? json.authorizationStatus
            : "error",
        streamUrl: null,
        error:
          typeof json.error === "string"
            ? json.error
            : "Audiomack playback is not authorized for Flick right now.",
      };
    }

    const signedUrl =
      str(json.signedUrl) || str(json.stream_url) || str(json.url) || null;
    if (!signedUrl) {
      return {
        authorized: true,
        status: res.status,
        authorizationStatus: "authorized",
        streamUrl: null,
        error: "Audiomack did not return a playable stream URL for this track.",
      };
    }
    return {
      authorized: true,
      status: 200,
      authorizationStatus: "authorized",
      streamUrl: signedUrl,
    };
  } catch {
    return {
      authorized: false,
      status: 0,
      authorizationStatus: "error",
      streamUrl: null,
      error: "Could not contact Flick's Audiomack playback endpoint.",
    };
  }
}
