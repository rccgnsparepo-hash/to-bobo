import { useEffect, useState } from "react";
import { buildAudiusStreamUrl } from "@/lib/music/audiusClient";
import { isDownloadPermitted } from "@/lib/music/musicDiscoveryService";
import type { MusicPlaylist, MusicTrack } from "@/lib/music/types";

const AUDIO_CACHE_NAME = "flick-music-offline-audio-v1";
const ARTWORK_CACHE_NAME = "flick-music-offline-art-v1";
const INDEX_STORAGE_KEY = "flick:music:offline-index:v1";

export interface OfflineCachedTrackEntry {
  track: MusicTrack;
  streamUrl: string;
  sizeBytes: number;
  cachedAtMs: number;
}

export interface OfflineCachedPlaylistEntry {
  playlist: MusicPlaylist;
  cachedAtMs: number;
  trackIds: string[];
}

export interface OfflineDownloadProgress {
  completed: number;
  total: number;
  failed: number;
}

export interface MusicOfflineIndex {
  tracks: Record<string, OfflineCachedTrackEntry>;
  playlists: Record<string, OfflineCachedPlaylistEntry>;
}

export interface MusicOfflineSnapshot extends MusicOfflineIndex {
  downloadingTrackIds: Record<string, boolean>;
  downloadingPlaylists: Record<string, OfflineDownloadProgress>;
  totalBytes: number;
}

const listeners = new Set<(snap: MusicOfflineSnapshot) => void>();
const downloadingTrackIds = new Set<string>();
const downloadingPlaylists = new Map<string, OfflineDownloadProgress>();
let cachedIndex: MusicOfflineIndex = loadIndex();

function loadIndex(): MusicOfflineIndex {
  if (typeof window === "undefined") {
    return { tracks: {}, playlists: {} };
  }
  try {
    const raw = window.localStorage.getItem(INDEX_STORAGE_KEY);
    if (!raw) return { tracks: {}, playlists: {} };
    const parsed = JSON.parse(raw) as Partial<MusicOfflineIndex>;
    return {
      tracks: parsed.tracks && typeof parsed.tracks === "object" ? parsed.tracks : {},
      playlists: parsed.playlists && typeof parsed.playlists === "object" ? parsed.playlists : {},
    };
  } catch {
    return { tracks: {}, playlists: {} };
  }
}

function saveIndex(next: MusicOfflineIndex): void {
  cachedIndex = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage quota exceeded on index */
    }
  }
  emit();
}

function buildSnapshot(): MusicOfflineSnapshot {
  const trackMap: Record<string, boolean> = {};
  downloadingTrackIds.forEach((id) => {
    trackMap[id] = true;
  });
  const playlistMap: Record<string, OfflineDownloadProgress> = {};
  downloadingPlaylists.forEach((prog, id) => {
    playlistMap[id] = { ...prog };
  });
  const totalBytes = Object.values(cachedIndex.tracks).reduce(
    (sum, entry) => sum + (Number.isFinite(entry.sizeBytes) ? entry.sizeBytes : 0),
    0,
  );
  return {
    tracks: cachedIndex.tracks,
    playlists: cachedIndex.playlists,
    downloadingTrackIds: trackMap,
    downloadingPlaylists: playlistMap,
    totalBytes,
  };
}

function emit(): void {
  const snap = buildSnapshot();
  listeners.forEach((fn) => fn(snap));
}

export function subscribeMusicOfflineCache(
  listener: (snap: MusicOfflineSnapshot) => void,
): () => void {
  listeners.add(listener);
  listener(buildSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

export function useMusicOfflineCache(): MusicOfflineSnapshot {
  const [snap, setSnap] = useState<MusicOfflineSnapshot>(() => buildSnapshot());
  useEffect(() => subscribeMusicOfflineCache(setSnap), []);
  return snap;
}

function cacheRequestKey(trackId: string): string {
  return `https://flick.offline.audio/tracks/${encodeURIComponent(trackId)}`;
}

export function isCacheStorageSupported(): boolean {
  return typeof window !== "undefined" && "caches" in window;
}

export function isTrackCachedOffline(trackId: string): boolean {
  return Boolean(cachedIndex.tracks[trackId]);
}

export function isPlaylistCachedOffline(playlist: MusicPlaylist | null | undefined): boolean {
  if (!playlist) return false;
  const entry = cachedIndex.playlists[playlist.id];
  if (!entry) return false;
  const tracks = playlist.tracks?.filter((t) => t.streamable) ?? [];
  if (tracks.length === 0) return true;
  return tracks.every((t) => Boolean(cachedIndex.tracks[t.id]));
}

export function getOfflineTrack(trackId: string): MusicTrack | null {
  return cachedIndex.tracks[trackId]?.track ?? null;
}

export function getOfflinePlaylist(playlistId: string): MusicPlaylist | null {
  const entry = cachedIndex.playlists[playlistId];
  if (!entry) return null;
  const hydratedTracks = entry.playlist.tracks.map(
    (t) => cachedIndex.tracks[t.id]?.track ?? t,
  );
  return {
    ...entry.playlist,
    tracks: hydratedTracks,
    trackCount: hydratedTracks.length,
  };
}

export function formatOfflineBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb < 100) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}

async function cacheArtworkSilently(url: string | null | undefined): Promise<void> {
  if (!url || !isCacheStorageSupported()) return;
  try {
    const cache = await window.caches.open(ARTWORK_CACHE_NAME);
    const existing = await cache.match(url);
    if (existing) return;
    const res = await fetch(url, { mode: "cors" });
    if (res.ok) {
      await cache.put(url, res);
    }
  } catch {
    /* optional artwork caching should never block song download */
  }
}

export async function downloadTrackOffline(track: MusicTrack): Promise<boolean> {
  if (!isDownloadPermitted(track) || !isCacheStorageSupported()) {
    return false;
  }
  if (downloadingTrackIds.has(track.id)) {
    return true;
  }
  downloadingTrackIds.add(track.id);
  emit();

  try {
    const streamUrl = track.streamUrl || buildAudiusStreamUrl(track.id);
    const response = await fetch(streamUrl, { mode: "cors", credentials: "omit" });
    if (!response.ok) {
      throw new Error(`Stream fetch failed (${response.status})`);
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new Error("Empty audio file");
    }

    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    const headers = new Headers({
      "Content-Type": blob.type || "audio/mpeg",
      "Content-Length": String(blob.size),
    });
    await cache.put(cacheRequestKey(track.id), new Response(blob, { status: 200, headers }));

    void cacheArtworkSilently(track.artworkUrl);
    if (track.artworkLargeUrl && track.artworkLargeUrl !== track.artworkUrl) {
      void cacheArtworkSilently(track.artworkLargeUrl);
    }

    saveIndex({
      ...cachedIndex,
      tracks: {
        ...cachedIndex.tracks,
        [track.id]: {
          track,
          streamUrl,
          sizeBytes: blob.size,
          cachedAtMs: Date.now(),
        },
      },
    });
    return true;
  } catch {
    return false;
  } finally {
    downloadingTrackIds.delete(track.id);
    emit();
  }
}

export async function removeOfflineTrack(trackId: string): Promise<void> {
  if (isCacheStorageSupported()) {
    try {
      const cache = await window.caches.open(AUDIO_CACHE_NAME);
      await cache.delete(cacheRequestKey(trackId));
    } catch {
      /* ignore */
    }
  }
  const nextTracks = { ...cachedIndex.tracks };
  delete nextTracks[trackId];
  saveIndex({
    ...cachedIndex,
    tracks: nextTracks,
  });
}

export async function downloadPlaylistOffline(
  playlist: MusicPlaylist,
): Promise<{ downloaded: number; failed: number }> {
  if (!playlist?.id || !isCacheStorageSupported()) {
    return { downloaded: 0, failed: 0 };
  }
  const streamableTracks = (playlist.tracks || []).filter((t) => isDownloadPermitted(t));
  if (streamableTracks.length === 0) {
    return { downloaded: 0, failed: 0 };
  }

  void cacheArtworkSilently(playlist.artworkUrl);

  const progress: OfflineDownloadProgress = {
    completed: 0,
    total: streamableTracks.length,
    failed: 0,
  };
  downloadingPlaylists.set(playlist.id, { ...progress });
  emit();

  let downloaded = 0;
  let failed = 0;
  let cursor = 0;
  const concurrency = 2;

  async function worker() {
    while (cursor < streamableTracks.length) {
      const idx = cursor++;
      const t = streamableTracks[idx];
      if (!t) continue;
      const ok = isTrackCachedOffline(t.id) ? true : await downloadTrackOffline(t);
      if (ok) {
        downloaded += 1;
      } else {
        failed += 1;
      }
      progress.completed = downloaded + failed;
      progress.failed = failed;
      downloadingPlaylists.set(playlist.id, { ...progress });
      emit();
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, streamableTracks.length) }, () => worker()),
  );

  downloadingPlaylists.delete(playlist.id);

  saveIndex({
    ...cachedIndex,
    playlists: {
      ...cachedIndex.playlists,
      [playlist.id]: {
        playlist: {
          ...playlist,
          tracks: playlist.tracks || [],
          trackCount: (playlist.tracks || []).length,
        },
        cachedAtMs: Date.now(),
        trackIds: (playlist.tracks || []).map((t) => t.id),
      },
    },
  });

  return { downloaded, failed };
}

export async function removeOfflinePlaylist(
  playlistId: string,
  opts?: { removeOrphanTracks?: boolean },
): Promise<void> {
  const existing = cachedIndex.playlists[playlistId];
  const nextPlaylists = { ...cachedIndex.playlists };
  delete nextPlaylists[playlistId];

  const nextTracks = { ...cachedIndex.tracks };
  if (opts?.removeOrphanTracks !== false && existing) {
    const referencedByOtherPlaylist = new Set<string>();
    Object.values(nextPlaylists).forEach((entry) => {
      entry.trackIds.forEach((id) => referencedByOtherPlaylist.add(id));
    });
    for (const trackId of existing.trackIds) {
      if (!referencedByOtherPlaylist.has(trackId)) {
        delete nextTracks[trackId];
        if (isCacheStorageSupported()) {
          try {
            const cache = await window.caches.open(AUDIO_CACHE_NAME);
            await cache.delete(cacheRequestKey(trackId));
          } catch {
            /* ignore */
          }
        }
      }
    }
  }

  saveIndex({
    tracks: nextTracks,
    playlists: nextPlaylists,
  });
}

export async function clearAllOfflineMusic(): Promise<void> {
  if (isCacheStorageSupported()) {
    try {
      await window.caches.delete(AUDIO_CACHE_NAME);
      await window.caches.delete(ARTWORK_CACHE_NAME);
    } catch {
      /* ignore */
    }
  }
  saveIndex({ tracks: {}, playlists: {} });
}

export async function resolveOfflineAudioUrl(trackId: string): Promise<string | null> {
  if (!trackId || !isCacheStorageSupported()) return null;
  try {
    const cache = await window.caches.open(AUDIO_CACHE_NAME);
    const match = await cache.match(cacheRequestKey(trackId));
    if (!match) return null;
    const blob = await match.blob();
    if (!blob || blob.size === 0) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function resolveOfflineArtworkUrl(url: string | null | undefined): Promise<string | null> {
  if (!url || !isCacheStorageSupported()) return null;
  try {
    const cache = await window.caches.open(ARTWORK_CACHE_NAME);
    const match = await cache.match(url);
    if (!match) return null;
    const blob = await match.blob();
    if (!blob || blob.size === 0) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}
