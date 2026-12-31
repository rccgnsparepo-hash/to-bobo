import type { MusicArtist, MusicPlaylist, MusicSearchResults, MusicTrack } from "@/lib/music/types";
import { apiUrl } from "@/lib/apiBase";

const AUDIUS_PUBLIC_BASE = "https://api.audius.co/v1";
const APP_NAME = "Flick";

export const MUSIC_GENRES = [
  "All",
  "Afrobeats",
  "Hip-Hop/Rap",
  "Electronic",
  "R&B/Soul",
  "Pop",
  "Dance",
  "House",
  "Trap",
  "Lo-Fi",
  "Jazz",
  "Reggae",
  "Acoustic",
  "Rock",
  "Ambient",
] as const;

export const MUSIC_SEARCH_SUGGESTIONS = [
  "Afrobeats",
  "Amapiano",
  "Lo-Fi Beats",
  "House Mix",
  "Hip-Hop",
  "R&B Soul",
  "Electronic",
  "Instrumental",
] as const;

interface AudiusArtwork {
  "150x150"?: string;
  "480x480"?: string;
  "1000x1000"?: string;
}

interface AudiusRawUser {
  id: string;
  handle: string;
  name: string;
  bio?: string | null;
  profile_picture?: AudiusArtwork | null;
  cover_photo?: { "640x"?: string; "2000x"?: string } | null;
  follower_count?: number;
  followee_count?: number;
  track_count?: number;
  playlist_count?: number;
  is_verified?: boolean;
  location?: string | null;
}

interface AudiusRawTrack {
  id: string;
  title: string;
  duration?: number;
  genre?: string | null;
  mood?: string | null;
  release_date?: string | null;
  created_at?: string | null;
  description?: string | null;
  tags?: string | null;
  play_count?: number;
  favorite_count?: number;
  repost_count?: number;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  stream_conditions?: unknown;
  permalink?: string | null;
  artwork?: AudiusArtwork | null;
  user?: AudiusRawUser | null;
}

interface AudiusRawPlaylist {
  id: string;
  playlist_name?: string;
  name?: string;
  description?: string | null;
  is_album?: boolean;
  artwork?: AudiusArtwork | null;
  user?: AudiusRawUser | null;
  track_count?: number;
  favorite_count?: number;
  repost_count?: number;
  total_play_count?: number;
  tracks?: AudiusRawTrack[];
  created_at?: string;
  updated_at?: string;
}

function getProxyBase(): string {
  const notifyBase = (import.meta.env.VITE_NOTIFY_API_URL as string | undefined)?.replace(/\/$/, "");
  if (notifyBase) return `${notifyBase}/api/audius`;
  return apiUrl("/api/audius");
}

function mapUser(raw: AudiusRawUser): MusicArtist {
  return {
    id: String(raw.id),
    provider: "audius",
    handle: raw.handle || "artist",
    name: raw.name || raw.handle || "Audius Artist",
    bio: raw.bio ?? null,
    avatarUrl:
      raw.profile_picture?.["480x480"] ||
      raw.profile_picture?.["1000x1000"] ||
      raw.profile_picture?.["150x150"] ||
      null,
    coverUrl: raw.cover_photo?.["2000x"] || raw.cover_photo?.["640x"] || null,
    followerCount: typeof raw.follower_count === "number" ? raw.follower_count : undefined,
    followingCount: typeof raw.followee_count === "number" ? raw.followee_count : undefined,
    trackCount: typeof raw.track_count === "number" ? raw.track_count : undefined,
    playlistCount: typeof raw.playlist_count === "number" ? raw.playlist_count : undefined,
    isVerified: Boolean(raw.is_verified),
    location: raw.location ?? null,
  };
}

export function buildAudiusStreamUrl(trackId: string): string {
  return `${AUDIUS_PUBLIC_BASE}/tracks/${encodeURIComponent(trackId)}/stream?app_name=${APP_NAME}`;
}

function mapTrack(raw: AudiusRawTrack): MusicTrack {
  const user = raw.user;
  const isGated = Boolean(raw.is_stream_gated || raw.stream_conditions);
  const streamable = raw.is_streamable !== false && !isGated;
  return {
    id: String(raw.id),
    provider: "audius",
    title: raw.title || "Untitled Track",
    artist: {
      id: user ? String(user.id) : "",
      name: user?.name || user?.handle || "Unknown Artist",
      handle: user?.handle || "unknown",
      avatarUrl:
        user?.profile_picture?.["150x150"] ||
        user?.profile_picture?.["480x480"] ||
        null,
      isVerified: Boolean(user?.is_verified),
    },
    artworkUrl:
      raw.artwork?.["480x480"] ||
      raw.artwork?.["150x150"] ||
      raw.artwork?.["1000x1000"] ||
      null,
    artworkLargeUrl:
      raw.artwork?.["1000x1000"] ||
      raw.artwork?.["480x480"] ||
      raw.artwork?.["150x150"] ||
      null,
    durationSec: typeof raw.duration === "number" && Number.isFinite(raw.duration) ? raw.duration : 0,
    genre: raw.genre ?? null,
    mood: raw.mood ?? null,
    releaseDate: raw.release_date || raw.created_at || null,
    description: raw.description ?? null,
    tags: raw.tags
      ? raw.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 8)
      : [],
    playCount: typeof raw.play_count === "number" ? raw.play_count : undefined,
    favoriteCount: typeof raw.favorite_count === "number" ? raw.favorite_count : undefined,
    repostCount: typeof raw.repost_count === "number" ? raw.repost_count : undefined,
    streamable,
    isGated,
    permalink: raw.permalink ? `https://audius.co${raw.permalink}` : null,
    streamUrl: streamable ? buildAudiusStreamUrl(String(raw.id)) : null,
  };
}

function mapPlaylist(raw: AudiusRawPlaylist): MusicPlaylist {
  const user = raw.user;
  const tracks = Array.isArray(raw.tracks) ? raw.tracks.map(mapTrack) : undefined;
  return {
    id: String(raw.id),
    provider: "audius",
    name: raw.playlist_name || raw.name || "Untitled Playlist",
    description: raw.description ?? null,
    isAlbum: Boolean(raw.is_album),
    isUserCreated: false,
    artworkUrl:
      raw.artwork?.["480x480"] ||
      raw.artwork?.["1000x1000"] ||
      raw.artwork?.["150x150"] ||
      tracks?.find((t) => t.artworkUrl)?.artworkUrl ||
      null,
    owner: {
      id: user ? String(user.id) : "",
      name: user?.name || user?.handle || "Audius Curator",
      handle: user?.handle || "audius",
      avatarUrl:
        user?.profile_picture?.["150x150"] ||
        user?.profile_picture?.["480x480"] ||
        null,
      isVerified: Boolean(user?.is_verified),
    },
    trackCount:
      typeof raw.track_count === "number" ? raw.track_count : tracks ? tracks.length : 0,
    favoriteCount: typeof raw.favorite_count === "number" ? raw.favorite_count : undefined,
    repostCount: typeof raw.repost_count === "number" ? raw.repost_count : undefined,
    totalDurationSec: tracks
      ? tracks.reduce((sum, t) => sum + (t.durationSec || 0), 0)
      : undefined,
    tracks,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

const inflightRequests = new Map<string, Promise<unknown>>();
const memCache = new Map<string, { data: unknown; expiresAt: number }>();

function buildPublicFallbackUrl(params: Record<string, string>): string | null {
  const action = params.action;
  const q = new URLSearchParams({ app_name: APP_NAME });
  if (action === "trending") {
    if (params.genre && params.genre !== "All") q.set("genre", params.genre);
    if (params.time) q.set("time", params.time);
    q.set("limit", params.limit || "20");
    if (params.offset) q.set("offset", params.offset);
    return `${AUDIUS_PUBLIC_BASE}/tracks/trending?${q.toString()}`;
  }
  if (action === "underground") {
    q.set("limit", params.limit || "20");
    return `${AUDIUS_PUBLIC_BASE}/tracks/trending/underground?${q.toString()}`;
  }
  if (action === "trending_playlists") {
    q.set("limit", params.limit || "16");
    if (params.time) q.set("time", params.time);
    return `${AUDIUS_PUBLIC_BASE}/playlists/trending?${q.toString()}`;
  }
  if (action === "search") {
    q.set("query", params.q || "");
    q.set("limit", params.limit || "20");
    const kind = params.kind || "tracks";
    const path = kind === "users" ? "users" : kind === "playlists" ? "playlists" : "tracks";
    return `${AUDIUS_PUBLIC_BASE}/${path}/search?${q.toString()}`;
  }
  if (action === "track") return `${AUDIUS_PUBLIC_BASE}/tracks/${encodeURIComponent(params.id || "")}?${q.toString()}`;
  if (action === "user") return `${AUDIUS_PUBLIC_BASE}/users/${encodeURIComponent(params.id || "")}?${q.toString()}`;
  if (action === "user_tracks") {
    q.set("limit", params.limit || "30");
    return `${AUDIUS_PUBLIC_BASE}/users/${encodeURIComponent(params.id || "")}/tracks?${q.toString()}`;
  }
  if (action === "user_playlists") {
    q.set("limit", params.limit || "20");
    return `${AUDIUS_PUBLIC_BASE}/users/${encodeURIComponent(params.id || "")}/playlists?${q.toString()}`;
  }
  if (action === "playlist") return `${AUDIUS_PUBLIC_BASE}/playlists/${encodeURIComponent(params.id || "")}?${q.toString()}`;
  if (action === "playlist_tracks") return `${AUDIUS_PUBLIC_BASE}/playlists/${encodeURIComponent(params.id || "")}/tracks?${q.toString()}`;
  return null;
}

async function audiusGet<T>(
  params: Record<string, string>,
  signal?: AbortSignal,
  ttlMs = 60_000,
): Promise<T> {
  const qs = new URLSearchParams(params).toString();
  const cached = memCache.get(qs);
  if (cached && cached.expiresAt > Date.now() && !signal) {
    return cached.data as T;
  }

  if (!signal && inflightRequests.has(qs)) {
    return (await inflightRequests.get(qs)) as T;
  }

  const run = async (): Promise<T> => {
    const proxyUrl = `${getProxyBase()}?${qs}`;
    try {
      const res = await fetch(proxyUrl, { signal });
      if (res.ok) {
        const json = (await res.json()) as { data?: T; error?: string };
        if (json.data !== undefined && json.data !== null) {
          memCache.set(qs, { data: json.data, expiresAt: Date.now() + ttlMs });
          return json.data;
        }
      }
      if (res.status === 429) {
        throw new Error("Music service is temporarily busy. Please try again in a moment.");
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      // Fall through to public Audius endpoint (helpful for standalone Capacitor APK / offline proxy)
    }

    const fallbackUrl = buildPublicFallbackUrl(params);
    if (!fallbackUrl) {
      throw new Error("Could not load music catalog right now.");
    }
    const pubRes = await fetch(fallbackUrl, { signal });
    if (pubRes.status === 429) {
      throw new Error("Audius rate limit reached. Please retry in a few seconds.");
    }
    if (!pubRes.ok) {
      throw new Error(`Audius request failed (${pubRes.status}).`);
    }
    const pubJson = (await pubRes.json()) as { data?: T };
    const data = pubJson.data as T;
    memCache.set(qs, { data, expiresAt: Date.now() + ttlMs });
    return data;
  };

  const promise = run().finally(() => {
    if (!signal) inflightRequests.delete(qs);
  });
  if (!signal) inflightRequests.set(qs, promise);
  return await promise;
}

export async function fetchTrendingTracks(options?: {
  genre?: string;
  time?: "week" | "month" | "year" | "allTime";
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}): Promise<MusicTrack[]> {
  const params: Record<string, string> = {
    action: "trending",
    limit: String(options?.limit ?? 24),
    time: options?.time ?? "week",
  };
  if (options?.genre && options.genre !== "All") params.genre = options.genre;
  if (options?.offset) params.offset = String(options.offset);
  const raw = await audiusGet<AudiusRawTrack[]>(params, options?.signal, 120_000);
  return Array.isArray(raw) ? raw.map(mapTrack) : [];
}

export async function fetchUndergroundTracks(limit = 20, signal?: AbortSignal): Promise<MusicTrack[]> {
  const raw = await audiusGet<AudiusRawTrack[]>(
    { action: "underground", limit: String(limit) },
    signal,
    180_000,
  );
  return Array.isArray(raw) ? raw.map(mapTrack) : [];
}

export async function fetchTrendingPlaylists(
  time: "week" | "month" | "year" | "allTime" = "week",
  limit = 14,
  signal?: AbortSignal,
): Promise<MusicPlaylist[]> {
  const raw = await audiusGet<AudiusRawPlaylist[]>(
    { action: "trending_playlists", time, limit: String(limit) },
    signal,
    180_000,
  );
  return Array.isArray(raw) ? raw.map(mapPlaylist) : [];
}

export async function searchAudiusCatalog(
  query: string,
  signal?: AbortSignal,
): Promise<MusicSearchResults> {
  const q = query.trim();
  if (!q) return { tracks: [], artists: [], playlists: [] };

  const [tracksRaw, usersRaw, playlistsRaw] = await Promise.allSettled([
    audiusGet<AudiusRawTrack[]>({ action: "search", kind: "tracks", q, limit: "24" }, signal, 60_000),
    audiusGet<AudiusRawUser[]>({ action: "search", kind: "users", q, limit: "12" }, signal, 60_000),
    audiusGet<AudiusRawPlaylist[]>({ action: "search", kind: "playlists", q, limit: "12" }, signal, 60_000),
  ]);

  if (
    tracksRaw.status === "rejected" &&
    usersRaw.status === "rejected" &&
    playlistsRaw.status === "rejected"
  ) {
    throw tracksRaw.reason;
  }

  return {
    tracks: tracksRaw.status === "fulfilled" && Array.isArray(tracksRaw.value) ? tracksRaw.value.map(mapTrack) : [],
    artists: usersRaw.status === "fulfilled" && Array.isArray(usersRaw.value) ? usersRaw.value.map(mapUser) : [],
    playlists:
      playlistsRaw.status === "fulfilled" && Array.isArray(playlistsRaw.value)
        ? playlistsRaw.value.map(mapPlaylist)
        : [],
  };
}

export async function fetchTrackById(id: string, signal?: AbortSignal): Promise<MusicTrack | null> {
  const raw = await audiusGet<AudiusRawTrack>({ action: "track", id }, signal, 180_000);
  return raw?.id ? mapTrack(raw) : null;
}

export async function fetchArtistById(id: string, signal?: AbortSignal): Promise<MusicArtist | null> {
  const raw = await audiusGet<AudiusRawUser>({ action: "user", id }, signal, 180_000);
  return raw?.id ? mapUser(raw) : null;
}

export async function fetchArtistTracks(id: string, limit = 30, signal?: AbortSignal): Promise<MusicTrack[]> {
  const raw = await audiusGet<AudiusRawTrack[]>(
    { action: "user_tracks", id, limit: String(limit) },
    signal,
    120_000,
  );
  return Array.isArray(raw) ? raw.map(mapTrack) : [];
}

export async function fetchArtistPlaylists(id: string, limit = 20, signal?: AbortSignal): Promise<MusicPlaylist[]> {
  const raw = await audiusGet<AudiusRawPlaylist[]>(
    { action: "user_playlists", id, limit: String(limit) },
    signal,
    180_000,
  );
  return Array.isArray(raw) ? raw.map(mapPlaylist) : [];
}

export async function fetchPlaylistById(
  id: string,
  signal?: AbortSignal,
): Promise<MusicPlaylist | null> {
  const raw = await audiusGet<AudiusRawPlaylist | AudiusRawPlaylist[]>(
    { action: "playlist", id },
    signal,
    120_000,
  );
  const item = Array.isArray(raw) ? raw[0] : raw;
  if (!item?.id) return null;
  const playlist = mapPlaylist(item);
  if (!playlist.tracks || playlist.tracks.length === 0) {
    try {
      const tracksRaw = await audiusGet<AudiusRawTrack[]>(
        { action: "playlist_tracks", id, limit: "50" },
        signal,
        120_000,
      );
      if (Array.isArray(tracksRaw)) {
        playlist.tracks = tracksRaw.map(mapTrack);
        playlist.totalDurationSec = playlist.tracks.reduce((s, t) => s + (t.durationSec || 0), 0);
      }
    } catch {
      /* keep empty list cleanly */
    }
  }
  return playlist;
}

export function formatTrackDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatCompactCount(n?: number): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

/**
 * Extracts unique popular artists from a list of live Audius tracks without any hardcoded list.
 */
export function deriveTopArtistsFromTracks(tracks: MusicTrack[], max = 12): MusicArtist[] {
  const seen = new Set<string>();
  const out: MusicArtist[] = [];
  for (const t of tracks) {
    if (!t.artist.id || seen.has(t.artist.id)) continue;
    seen.add(t.artist.id);
    out.push({
      id: t.artist.id,
      provider: t.provider,
      handle: t.artist.handle,
      name: t.artist.name,
      avatarUrl: t.artist.avatarUrl,
      isVerified: t.artist.isVerified,
    });
    if (out.length >= max) break;
  }
  return out;
}
