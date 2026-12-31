/**
 * LRCLIB client for free, high-precision time-synced lyrics.
 * https://lrclib.net/docs
 */

import type { MusicTrack } from "@/lib/music/types";

export interface LrclibResponse {
  id: number;
  name: string;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

export interface LyricLine {
  timeSec: number;
  text: string;
  raw: string;
}

const CACHE_KEY = "flick:lrclib-cache:v2";
const CLIENT_HEADER = "Flick (https://itzflick.vercel.app)";

function getCachedLyrics(cacheKey: string): LrclibResponse | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, LrclibResponse>;
    return map[cacheKey] || null;
  } catch {
    return null;
  }
}

function setCachedLyrics(cacheKey: string, data: LrclibResponse): void {
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, LrclibResponse>) : {};
    map[cacheKey] = data;
    // keep cache bounded to 150 items
    const keys = Object.keys(map);
    if (keys.length > 150) {
      delete map[keys[0]];
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(map));
  } catch {
    /* ignore storage quota */
  }
}

function buildCacheKey(track: MusicTrack): string {
  const t = (track.title || "").toLowerCase().trim();
  const a = (track.artist?.name || "").toLowerCase().trim();
  const d = Math.round(track.durationSec || 0);
  return `${t}_${a}_${d}`;
}

export function parseLrcTimestampedLyrics(syncedText: string | null | undefined): LyricLine[] {
  if (!syncedText) return [];
  const lines: LyricLine[] = [];
  const rawLines = syncedText.split("\n");
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    // Format: [mm:ss.xx] Lyric text
    const match = trimmed.match(/^\[(\d{2}):(\d{2})\.(\d{2,3})\](.*)$/);
    if (match) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const msStr = match[3];
      const ms = parseInt(msStr.padEnd(3, "0").slice(0, 3), 10);
      const timeSec = min * 60 + sec + ms / 1000;
      const text = match[4].trim();
      lines.push({ timeSec, text, raw: trimmed });
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

export async function fetchLyricsForTrack(
  track: MusicTrack,
  signal?: AbortSignal,
): Promise<LrclibResponse | null> {
  if (!track?.title) return null;
  const cacheKey = buildCacheKey(track);
  const cached = getCachedLyrics(cacheKey);
  if (cached) return cached;

  const title = encodeURIComponent(track.title.trim());
  const artist = encodeURIComponent(track.artist?.name?.trim() || "");
  const album = encodeURIComponent(track.genre?.trim() || track.album || "");
  const duration = Math.round(track.durationSec || 0);

  const headers: HeadersInit = {
    "Lrclib-Client": CLIENT_HEADER,
  };

  try {
    // 1. Try exact GET /api/get
    let url = `https://lrclib.net/api/get?track_name=${title}&artist_name=${artist}`;
    if (album && album !== "undefined") url += `&album_name=${album}`;
    if (duration > 0) url += `&duration=${duration}`;

    let res = await fetch(url, { headers, signal });
    if (res.ok) {
      const data = (await res.json()) as LrclibResponse;
      if (data && (data.syncedLyrics || data.plainLyrics || data.instrumental)) {
        setCachedLyrics(cacheKey, data);
        return data;
      }
    }

    // 2. Fallback to GET /api/search?q=query
    const query = encodeURIComponent(`${track.title} ${track.artist?.name || ""}`.trim());
    const searchUrl = `https://lrclib.net/api/search?q=${query}`;
    res = await fetch(searchUrl, { headers, signal });
    if (res.ok) {
      const list = (await res.json()) as LrclibResponse[];
      if (Array.isArray(list) && list.length > 0) {
        // pick best match with synced lyrics if available
        const best =
          list.find((item) => item.syncedLyrics) ||
          list.find((item) => item.plainLyrics) ||
          list[0];
        if (best) {
          setCachedLyrics(cacheKey, best);
          return best;
        }
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return null;
  }

  return null;
}
