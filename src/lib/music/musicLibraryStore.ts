/**
 * Persistent Flick Music library & cross-device playback checkpoint store.
 *
 * Stores liked tracks, personal playlists, listening history, saved artists,
 * saved playlists, recent searches, and the active playback checkpoint (track,
 * queue, current timestamp, shuffle & repeat state) locally (with Android
 * SharedPreferences mirroring via nativeAuthStorage) AND syncs cleanly to
 * Supabase `user_settings.theme.flick_music_v1` so users seamlessly continue
 * playback from the exact track and timestamp across APK, Electron EXE, and Web.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";
import type { MusicArtist, MusicPlaylist, MusicTrack, RepeatMode } from "@/lib/music/types";

export interface UserMusicPlaylist {
  id: string;
  name: string;
  description: string;
  tracks: MusicTrack[];
  createdAt: string;
  updatedAt: string;
}

export interface MusicLibrarySnapshot {
  likedTracks: MusicTrack[];
  recentlyPlayed: MusicTrack[];
  userPlaylists: UserMusicPlaylist[];
  savedPlaylists: MusicPlaylist[];
  savedArtists: MusicArtist[];
  recentSearches: string[];
}

export interface MusicPlaybackCheckpoint {
  track: MusicTrack;
  queue: MusicTrack[];
  queueIndex: number;
  currentTime: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  updatedAtMs: number;
}

const EMPTY_LIBRARY: MusicLibrarySnapshot = {
  likedTracks: [],
  recentlyPlayed: [],
  userPlaylists: [],
  savedPlaylists: [],
  savedArtists: [],
  recentSearches: [],
};

const STORAGE_KEY = "flick:music:library:v1";
const PLAYBACK_STORAGE_KEY = "flick:music:playback:v1";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function loadLocal(): MusicLibrarySnapshot {
  if (typeof window === "undefined") return { ...EMPTY_LIBRARY };
  try {
    const raw = readPersistentAuthItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_LIBRARY };
    const parsed = JSON.parse(raw) as Partial<MusicLibrarySnapshot>;
    return {
      likedTracks: Array.isArray(parsed.likedTracks) ? parsed.likedTracks : [],
      recentlyPlayed: Array.isArray(parsed.recentlyPlayed) ? parsed.recentlyPlayed : [],
      userPlaylists: Array.isArray(parsed.userPlaylists) ? parsed.userPlaylists : [],
      savedPlaylists: Array.isArray(parsed.savedPlaylists) ? parsed.savedPlaylists : [],
      savedArtists: Array.isArray(parsed.savedArtists) ? parsed.savedArtists : [],
      recentSearches: Array.isArray(parsed.recentSearches) ? parsed.recentSearches : [],
    };
  } catch {
    return { ...EMPTY_LIBRARY };
  }
}

export function getSavedPlaybackCheckpoint(): MusicPlaybackCheckpoint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = readPersistentAuthItem(PLAYBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MusicPlaybackCheckpoint>;
    if (!parsed?.track?.id || !parsed.track.title) return null;
    return {
      track: parsed.track,
      queue: Array.isArray(parsed.queue) && parsed.queue.length > 0 ? parsed.queue : [parsed.track],
      queueIndex: typeof parsed.queueIndex === "number" ? parsed.queueIndex : 0,
      currentTime:
        typeof parsed.currentTime === "number" && Number.isFinite(parsed.currentTime)
          ? Math.max(0, parsed.currentTime)
          : 0,
      duration:
        typeof parsed.duration === "number" && Number.isFinite(parsed.duration)
          ? Math.max(0, parsed.duration)
          : parsed.track.durationSec || 0,
      shuffle: Boolean(parsed.shuffle),
      repeat: parsed.repeat === "all" || parsed.repeat === "one" ? parsed.repeat : "off",
      updatedAtMs: typeof parsed.updatedAtMs === "number" ? parsed.updatedAtMs : 0,
    };
  } catch {
    return null;
  }
}

let state: MusicLibrarySnapshot = loadLocal();
let playbackCheckpoint: MusicPlaybackCheckpoint | null = getSavedPlaybackCheckpoint();
let cloudUserId: string | null = null;
let cloudSyncTimer: number | null = null;
const listeners = new Set<(snap: MusicLibrarySnapshot) => void>();
const playbackSyncListeners = new Set<(cp: MusicPlaybackCheckpoint | null) => void>();

function saveLocal(): void {
  if (typeof window === "undefined") return;
  try {
    writePersistentAuthItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota */
  }
}

async function flushMusicStateToCloud(uid: string): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", uid)
      .maybeSingle();

    const currentTheme = isPlainObject(existing?.theme) ? existing.theme : {};
    const compactLibrary: MusicLibrarySnapshot = {
      likedTracks: state.likedTracks.slice(0, 120),
      recentlyPlayed: state.recentlyPlayed.slice(0, 60),
      userPlaylists: state.userPlaylists.slice(0, 40),
      savedPlaylists: state.savedPlaylists.slice(0, 60),
      savedArtists: state.savedArtists.slice(0, 80),
      recentSearches: state.recentSearches.slice(0, 15),
    };

    const compactPlayback: MusicPlaybackCheckpoint | null = playbackCheckpoint
      ? {
          ...playbackCheckpoint,
          queue: playbackCheckpoint.queue.slice(0, 30),
        }
      : null;

    const nextTheme = {
      ...currentTheme,
      flick_music_v1: {
        library: compactLibrary,
        playback: compactPlayback,
        syncedAtMs: Date.now(),
      },
    } as unknown as Json;

    if (existing) {
      await supabase
        .from("user_settings")
        .update({ theme: nextTheme, updated_at: new Date().toISOString() })
        .eq("user_id", uid);
    } else {
      await supabase.from("user_settings").insert({
        user_id: uid,
        theme: nextTheme,
        updated_at: new Date().toISOString(),
      });
    }
  } catch {
    /* offline or unavailable — local cache remains authoritative */
  }
}

function scheduleCloudSave(delayMs = 1500): void {
  if (!cloudUserId || typeof window === "undefined") return;
  if (cloudSyncTimer !== null) window.clearTimeout(cloudSyncTimer);
  const uid = cloudUserId;
  cloudSyncTimer = window.setTimeout(() => {
    cloudSyncTimer = null;
    void flushMusicStateToCloud(uid);
  }, delayMs);
}

function emit(): void {
  saveLocal();
  scheduleCloudSave();
  const snap = { ...state };
  listeners.forEach((fn) => fn(snap));
}

export function savePlaybackCheckpoint(
  cp: MusicPlaybackCheckpoint | null,
  opts?: { immediateCloud?: boolean },
): void {
  playbackCheckpoint = cp;
  if (typeof window !== "undefined") {
    try {
      if (cp) {
        writePersistentAuthItem(PLAYBACK_STORAGE_KEY, JSON.stringify(cp));
      } else {
        writePersistentAuthItem(PLAYBACK_STORAGE_KEY, "");
      }
    } catch {
      /* ignore */
    }
  }
  if (opts?.immediateCloud && cloudUserId) {
    if (cloudSyncTimer !== null) {
      window.clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
    }
    void flushMusicStateToCloud(cloudUserId);
  } else {
    scheduleCloudSave(opts?.immediateCloud ? 250 : 2500);
  }
}

export function subscribePlaybackCheckpointSync(
  listener: (cp: MusicPlaybackCheckpoint | null) => void,
): () => void {
  playbackSyncListeners.add(listener);
  return () => {
    playbackSyncListeners.delete(listener);
  };
}

export async function syncMusicLibraryFromCloud(userId: string): Promise<void> {
  cloudUserId = userId;
  try {
    const { data, error } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) return;

    const themeObj = isPlainObject(data.theme) ? data.theme : null;
    const envelope = themeObj && isPlainObject(themeObj.flick_music_v1) ? themeObj.flick_music_v1 : null;
    if (!envelope) return;

    const remoteLib = isPlainObject(envelope.library)
      ? (envelope.library as Partial<MusicLibrarySnapshot>)
      : null;

    if (remoteLib) {
      const mergedLiked = new Map<string, MusicTrack>();
      for (const t of [...(remoteLib.likedTracks || []), ...state.likedTracks]) {
        if (t?.id) mergedLiked.set(t.id, t);
      }
      const mergedPlaylists = new Map<string, UserMusicPlaylist>();
      for (const p of [...(remoteLib.userPlaylists || []), ...state.userPlaylists]) {
        if (p?.id) mergedPlaylists.set(p.id, p);
      }
      const mergedHistory = new Map<string, MusicTrack>();
      for (const t of [...state.recentlyPlayed, ...(remoteLib.recentlyPlayed || [])]) {
        if (t?.id) mergedHistory.set(t.id, t);
      }

      state = {
        likedTracks: Array.from(mergedLiked.values()),
        userPlaylists: Array.from(mergedPlaylists.values()),
        recentlyPlayed: Array.from(mergedHistory.values()).slice(0, 60),
        savedPlaylists:
          state.savedPlaylists.length >= (remoteLib.savedPlaylists?.length || 0)
            ? state.savedPlaylists
            : remoteLib.savedPlaylists || [],
        savedArtists:
          state.savedArtists.length >= (remoteLib.savedArtists?.length || 0)
            ? state.savedArtists
            : remoteLib.savedArtists || [],
        recentSearches: Array.from(
          new Set([...state.recentSearches, ...(remoteLib.recentSearches || [])]),
        ).slice(0, 15),
      };
      saveLocal();
      const snap = { ...state };
      listeners.forEach((fn) => fn(snap));
    }

    const remotePlayback = isPlainObject(envelope.playback)
      ? (envelope.playback as Partial<MusicPlaybackCheckpoint>)
      : null;

    if (remotePlayback?.track?.id && typeof remotePlayback.updatedAtMs === "number") {
      const localTs = playbackCheckpoint?.updatedAtMs ?? 0;
      if (remotePlayback.updatedAtMs > localTs + 1500) {
        const normalized: MusicPlaybackCheckpoint = {
          track: remotePlayback.track,
          queue:
            Array.isArray(remotePlayback.queue) && remotePlayback.queue.length > 0
              ? remotePlayback.queue
              : [remotePlayback.track],
          queueIndex:
            typeof remotePlayback.queueIndex === "number" ? remotePlayback.queueIndex : 0,
          currentTime:
            typeof remotePlayback.currentTime === "number"
              ? Math.max(0, remotePlayback.currentTime)
              : 0,
          duration:
            typeof remotePlayback.duration === "number"
              ? Math.max(0, remotePlayback.duration)
              : remotePlayback.track.durationSec || 0,
          shuffle: Boolean(remotePlayback.shuffle),
          repeat:
            remotePlayback.repeat === "all" || remotePlayback.repeat === "one"
              ? remotePlayback.repeat
              : "off",
          updatedAtMs: remotePlayback.updatedAtMs,
        };
        playbackCheckpoint = normalized;
        writePersistentAuthItem(PLAYBACK_STORAGE_KEY, JSON.stringify(normalized));
        playbackSyncListeners.forEach((fn) => fn(normalized));
      }
    }
  } catch {
    /* non-fatal */
  }
}

export function getMusicLibrarySnapshot(): MusicLibrarySnapshot {
  return { ...state };
}

export function subscribeMusicLibrary(listener: (s: MusicLibrarySnapshot) => void): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function useMusicLibrary(): MusicLibrarySnapshot {
  const [snap, setSnap] = useState<MusicLibrarySnapshot>(() => getMusicLibrarySnapshot());
  useEffect(() => subscribeMusicLibrary(setSnap), []);
  return snap;
}

export function isTrackLiked(trackId: string): boolean {
  return state.likedTracks.some((t) => t.id === trackId);
}

export function toggleLikeTrack(track: MusicTrack): boolean {
  const exists = state.likedTracks.some((t) => t.id === track.id);
  state = {
    ...state,
    likedTracks: exists
      ? state.likedTracks.filter((t) => t.id !== track.id)
      : [track, ...state.likedTracks],
  };
  emit();
  return !exists;
}

export function recordTrackPlayed(track: MusicTrack): void {
  const next = [track, ...state.recentlyPlayed.filter((t) => t.id !== track.id)].slice(0, 60);
  state = { ...state, recentlyPlayed: next };
  emit();
}

export function addRecentSearch(query: string): void {
  const q = query.trim();
  if (!q) return;
  const next = [q, ...state.recentSearches.filter((s) => s.toLowerCase() !== q.toLowerCase())].slice(
    0,
    12,
  );
  state = { ...state, recentSearches: next };
  emit();
}

export function clearRecentSearches(): void {
  state = { ...state, recentSearches: [] };
  emit();
}

export function toggleSaveArtist(artist: MusicArtist): boolean {
  const exists = state.savedArtists.some((a) => a.id === artist.id);
  state = {
    ...state,
    savedArtists: exists
      ? state.savedArtists.filter((a) => a.id !== artist.id)
      : [artist, ...state.savedArtists],
  };
  emit();
  return !exists;
}

export function isArtistSaved(artistId: string): boolean {
  return state.savedArtists.some((a) => a.id === artistId);
}

export function toggleSavePlaylist(playlist: MusicPlaylist): boolean {
  const exists = state.savedPlaylists.some((p) => p.id === playlist.id);
  state = {
    ...state,
    savedPlaylists: exists
      ? state.savedPlaylists.filter((p) => p.id !== playlist.id)
      : [playlist, ...state.savedPlaylists],
  };
  emit();
  return !exists;
}

export function isPlaylistSaved(playlistId: string): boolean {
  return state.savedPlaylists.some((p) => p.id === playlistId);
}

export function createUserPlaylist(name: string, description = ""): UserMusicPlaylist {
  const cleanName = name.trim().slice(0, 80) || "Untitled Playlist";
  const now = new Date().toISOString();
  const id = `flpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const created: UserMusicPlaylist = {
    id,
    name: cleanName,
    description: description.trim().slice(0, 240),
    tracks: [],
    createdAt: now,
    updatedAt: now,
  };
  state = { ...state, userPlaylists: [created, ...state.userPlaylists] };
  emit();
  return created;
}

export function renameUserPlaylist(playlistId: string, name: string, description?: string): void {
  const cleanName = name.trim().slice(0, 80);
  if (!cleanName) return;
  state = {
    ...state,
    userPlaylists: state.userPlaylists.map((p) =>
      p.id === playlistId
        ? {
            ...p,
            name: cleanName,
            description: description !== undefined ? description.trim().slice(0, 240) : p.description,
            updatedAt: new Date().toISOString(),
          }
        : p,
    ),
  };
  emit();
}

export function deleteUserPlaylist(playlistId: string): void {
  state = {
    ...state,
    userPlaylists: state.userPlaylists.filter((p) => p.id !== playlistId),
  };
  emit();
}

export function addTrackToPlaylist(playlistId: string, track: MusicTrack): boolean {
  let added = false;
  state = {
    ...state,
    userPlaylists: state.userPlaylists.map((p) => {
      if (p.id !== playlistId) return p;
      if (p.tracks.some((t) => t.id === track.id)) return p;
      added = true;
      return {
        ...p,
        tracks: [...p.tracks, track],
        updatedAt: new Date().toISOString(),
      };
    }),
  };
  if (added) emit();
  return added;
}

export function removeTrackFromPlaylist(playlistId: string, trackId: string): void {
  state = {
    ...state,
    userPlaylists: state.userPlaylists.map((p) =>
      p.id === playlistId
        ? {
            ...p,
            tracks: p.tracks.filter((t) => t.id !== trackId),
            updatedAt: new Date().toISOString(),
          }
        : p,
    ),
  };
  emit();
}

export function moveTrackInPlaylist(playlistId: string, fromIdx: number, toIdx: number): void {
  state = {
    ...state,
    userPlaylists: state.userPlaylists.map((p) => {
      if (p.id !== playlistId) return p;
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= p.tracks.length || toIdx >= p.tracks.length) {
        return p;
      }
      const next = [...p.tracks];
      const [item] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, item);
      return { ...p, tracks: next, updatedAt: new Date().toISOString() };
    }),
  };
  emit();
}

export function getUserPlaylistById(playlistId: string): UserMusicPlaylist | null {
  return state.userPlaylists.find((p) => p.id === playlistId) ?? null;
}
