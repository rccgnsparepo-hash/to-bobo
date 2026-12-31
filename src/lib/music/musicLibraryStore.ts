/**
 * Persistent Flick Music library store.
 * Stores user-owned playlists, liked tracks, listening history, saved artists,
 * saved playlists, and recent searches in localStorage with automatic cloud
 * sync via Flick's existing Supabase `user_settings` table when signed in.
 *
 * Audio files are NEVER downloaded or stored locally.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { MusicArtist, MusicPlaylist, MusicTrack } from "@/lib/music/types";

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

const EMPTY_LIBRARY: MusicLibrarySnapshot = {
  likedTracks: [],
  recentlyPlayed: [],
  userPlaylists: [],
  savedPlaylists: [],
  savedArtists: [],
  recentSearches: [],
};

const STORAGE_KEY = "flick:music:library:v1";
const CLOUD_SETTING_KEY = "flick_music_library_v1";

function loadLocal(): MusicLibrarySnapshot {
  if (typeof localStorage === "undefined") return { ...EMPTY_LIBRARY };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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

let state: MusicLibrarySnapshot = loadLocal();
let cloudUserId: string | null = null;
let cloudSyncTimer: number | null = null;
const listeners = new Set<(snap: MusicLibrarySnapshot) => void>();

function saveLocal(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage quota */
  }
}

function scheduleCloudSave(): void {
  if (!cloudUserId || typeof window === "undefined") return;
  if (cloudSyncTimer !== null) window.clearTimeout(cloudSyncTimer);
  const uid = cloudUserId;
  cloudSyncTimer = window.setTimeout(async () => {
    cloudSyncTimer = null;
    try {
      const compact: MusicLibrarySnapshot = {
        likedTracks: state.likedTracks.slice(0, 120),
        recentlyPlayed: state.recentlyPlayed.slice(0, 60),
        userPlaylists: state.userPlaylists.slice(0, 40),
        savedPlaylists: state.savedPlaylists.slice(0, 60),
        savedArtists: state.savedArtists.slice(0, 80),
        recentSearches: state.recentSearches.slice(0, 15),
      };
      await supabase
        .from("user_settings")
        .upsert(
          {
            user_id: uid,
            key: CLOUD_SETTING_KEY,
            value: compact,
            updated_at: new Date().toISOString(),
          } as never,
          { onConflict: "user_id,key" } as never,
        );
    } catch {
      /* offline or schema without user_settings.key — local cache remains authoritative */
    }
  }, 1500);
}

function emit(): void {
  saveLocal();
  scheduleCloudSave();
  const snap = { ...state };
  listeners.forEach((fn) => fn(snap));
}

export async function syncMusicLibraryFromCloud(userId: string): Promise<void> {
  cloudUserId = userId;
  try {
    const { data, error } = await supabase
      .from("user_settings")
      .select("value")
      .eq("user_id", userId)
      .eq("key" as never, CLOUD_SETTING_KEY)
      .maybeSingle();
    if (error || !data) return;
    const remote = (data as unknown as { value?: Partial<MusicLibrarySnapshot> }).value;
    if (!remote || typeof remote !== "object") return;

    const mergedLiked = new Map<string, MusicTrack>();
    for (const t of [...(remote.likedTracks || []), ...state.likedTracks]) {
      if (t?.id) mergedLiked.set(t.id, t);
    }
    const mergedPlaylists = new Map<string, UserMusicPlaylist>();
    for (const p of [...(remote.userPlaylists || []), ...state.userPlaylists]) {
      if (p?.id) mergedPlaylists.set(p.id, p);
    }
    const mergedHistory = new Map<string, MusicTrack>();
    for (const t of [...state.recentlyPlayed, ...(remote.recentlyPlayed || [])]) {
      if (t?.id) mergedHistory.set(t.id, t);
    }

    state = {
      likedTracks: Array.from(mergedLiked.values()),
      userPlaylists: Array.from(mergedPlaylists.values()),
      recentlyPlayed: Array.from(mergedHistory.values()).slice(0, 60),
      savedPlaylists:
        state.savedPlaylists.length >= (remote.savedPlaylists?.length || 0)
          ? state.savedPlaylists
          : remote.savedPlaylists || [],
      savedArtists:
        state.savedArtists.length >= (remote.savedArtists?.length || 0)
          ? state.savedArtists
          : remote.savedArtists || [],
      recentSearches: Array.from(
        new Set([...state.recentSearches, ...(remote.recentSearches || [])]),
      ).slice(0, 15),
    };
    saveLocal();
    const snap = { ...state };
    listeners.forEach((fn) => fn(snap));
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
