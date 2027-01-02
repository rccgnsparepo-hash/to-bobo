import type { MusicTrack } from "@/lib/music/types";

/**
 * MusicBrainz WS/2 metadata discovery client.
 *
 * STRICT RIGHTS SEPARATION:
 * MusicBrainz provides canonical music METADATA ONLY (recordings, artists, albums, ISRCs, durations).
 * It does NOT grant audio streaming or download rights. Every track returned here is explicitly marked:
 *   streamable: false
 *   playbackStatus: "unavailable"
 *   playbackAvailability: "metadata_only"
 *   downloadAllowed: false
 *
 * Respects MusicBrainz rate limit (~1 request/second) with in-memory & localStorage caching.
 */

const MB_BASE = "https://musicbrainz.org/ws/2";
const CACHE_KEY = "flick:musicbrainz-cache:v1";
const MIN_REQUEST_GAP_MS = 1050;
let lastRequestAt = 0;

interface MbArtistCredit {
  name?: string;
  artist?: { id?: string; name?: string };
}

interface MbRelease {
  id?: string;
  title?: string;
  date?: string;
}

interface MbRecording {
  id: string;
  title: string;
  length?: number | null;
  isrcs?: string[];
  "artist-credit"?: MbArtistCredit[];
  releases?: MbRelease[];
  tags?: Array<{ name?: string }>;
}

const memCache = new Map<string, MusicTrack[]>();

function readPersistentCache(): Record<string, MusicTrack[]> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, MusicTrack[]>) : {};
  } catch {
    return {};
  }
}

function writePersistentCache(key: string, items: MusicTrack[]): void {
  memCache.set(key, items);
  if (typeof localStorage === "undefined") return;
  try {
    const map = readPersistentCache();
    map[key] = items;
    const keys = Object.keys(map);
    if (keys.length > 40) delete map[keys[0]];
    localStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    /* quota */
  }
}

async function waitForRateLimit(): Promise<void> {
  const elapsed = Date.now() - lastRequestAt;
  if (elapsed < MIN_REQUEST_GAP_MS) {
    await new Promise((r) => setTimeout(r, MIN_REQUEST_GAP_MS - elapsed));
  }
  lastRequestAt = Date.now();
}

function mapRecordingToMetadataTrack(rec: MbRecording): MusicTrack {
  const primaryCredit = rec["artist-credit"]?.[0];
  const artistName = primaryCredit?.name || primaryCredit?.artist?.name || "Unknown Artist";
  const artistId = primaryCredit?.artist?.id || `mb-artist-${rec.id}`;
  const release = rec.releases?.[0];
  const releaseDate = release?.date || null;
  const releaseYear = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) || null : null;

  return {
    id: `mb:${rec.id}`,
    provider: "musicbrainz",
    metadataSource: "musicbrainz",
    musicBrainzId: rec.id,
    title: rec.title,
    artist: {
      id: artistId,
      name: artistName,
      handle: artistName.toLowerCase().replace(/[^a-z0-9]+/g, ""),
    },
    durationSec: rec.length ? Math.round(rec.length / 1000) : 0,
    albumTitle: release?.title ?? null,
    releaseDate,
    releaseYear,
    isrc: rec.isrcs?.[0] ?? null,
    tags: (rec.tags ?? []).map((t) => t.name || "").filter(Boolean).slice(0, 6),
    streamable: false,
    playbackStatus: "unavailable",
    playbackAvailability: "metadata_only",
    downloadAllowed: false,
    streamUrl: null,
  };
}

/**
 * Search MusicBrainz recordings for canonical metadata enrichment (never playable audio).
 */
export async function searchMusicBrainzMetadata(
  query: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  const clean = query.trim();
  if (!clean) return [];
  const key = `${clean.toLowerCase()}::${limit}`;
  if (memCache.has(key)) return memCache.get(key)!;
  const persisted = readPersistentCache();
  if (persisted[key]) {
    memCache.set(key, persisted[key]);
    return persisted[key];
  }

  await waitForRateLimit();
  try {
    const url = `${MB_BASE}/recording?query=${encodeURIComponent(clean)}&limit=${Math.min(25, Math.max(1, limit))}&fmt=json`;
    const res = await fetch(url, {
      signal,
      headers: {
        Accept: "application/json",
      },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { recordings?: MbRecording[] };
    const mapped = (json.recordings ?? [])
      .filter((r) => Boolean(r?.id && r?.title))
      .map(mapRecordingToMetadataTrack);
    writePersistentCache(key, mapped);
    return mapped;
  } catch {
    return [];
  }
}
