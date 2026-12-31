/**
 * Authoritative singleton playback manager for Flick Music.
 *
 * - Owns a single HTMLAudioElement so duplicate audio streams can never overlap.
 * - Automatically pauses voice notes (`globalAudio`) and feed videos when music starts.
 * - Drives Media Session API metadata + lock-screen / Bluetooth / headset controls.
 * - Maintains native OS / APK ongoing notifications via `musicNotifications.ts`.
 * - Persists exact track, queue, and timestamp locally & to cloud so playback
 *   resumes seamlessly where you left off across APK, Electron EXE, and Web.
 */

import { useEffect, useState } from "react";
import { buildAudiusStreamUrl } from "@/lib/music/audiusClient";
import { resolveOfflineAudioUrl } from "@/lib/music/musicOfflineCache";
import {
  getSavedPlaybackCheckpoint,
  recordTrackPlayed,
  savePlaybackCheckpoint,
  subscribePlaybackCheckpointSync,
  type MusicPlaybackCheckpoint,
} from "@/lib/music/musicLibraryStore";
import {
  syncNativeMusicNotification,
  wireMusicNotificationActions,
} from "@/lib/music/musicNotifications";
import { closeGlobalAudio } from "@/lib/globalAudio";
import { videoPlaybackManager } from "@/lib/videoPlaybackManager";
import { broadcastNowPlaying } from "@/lib/music/nowPlayingBroadcast";
import type { MusicTrack, RepeatMode } from "@/lib/music/types";

export interface MusicPlayerSnapshot {
  currentTrack: MusicTrack | null;
  queue: MusicTrack[];
  queueIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  error: string | null;
  fullPlayerOpen: boolean;
  queueDrawerOpen: boolean;
}

const INITIAL_STATE: MusicPlayerSnapshot = {
  currentTrack: null,
  queue: [],
  queueIndex: -1,
  isPlaying: false,
  isBuffering: false,
  currentTime: 0,
  duration: 0,
  volume: 1,
  muted: false,
  shuffle: false,
  repeat: "off",
  error: null,
  fullPlayerOpen: false,
  queueDrawerOpen: false,
};

function buildInitialState(): { snapshot: MusicPlayerSnapshot; orig: MusicTrack[] } {
  const cp = typeof window !== "undefined" ? getSavedPlaybackCheckpoint() : null;
  if (!cp) {
    return { snapshot: { ...INITIAL_STATE }, orig: [] };
  }
  const idx = cp.queue.findIndex((t) => t.id === cp.track.id);
  return {
    snapshot: {
      ...INITIAL_STATE,
      currentTrack: cp.track,
      queue: cp.queue,
      queueIndex: idx >= 0 ? idx : Math.max(0, cp.queueIndex),
      currentTime: cp.currentTime,
      duration: cp.duration || cp.track.durationSec || 0,
      shuffle: cp.shuffle,
      repeat: cp.repeat,
      isPlaying: false,
    },
    orig: [...cp.queue],
  };
}

const hydrated = buildInitialState();
let audioEl: HTMLAudioElement | null = null;
let activeOfflineObjectUrl: string | null = null;
let state: MusicPlayerSnapshot = hydrated.snapshot;
let originalOrder: MusicTrack[] = hydrated.orig;
let pendingSeekSec: number | null = null;
let lastCheckpointAt = 0;
let lifecycleListenersBound = false;
const listeners = new Set<(s: MusicPlayerSnapshot) => void>();

function revokeOfflineObjectUrl(): void {
  if (activeOfflineObjectUrl) {
    try {
      URL.revokeObjectURL(activeOfflineObjectUrl);
    } catch {
      /* ignore */
    }
    activeOfflineObjectUrl = null;
  }
}

function emit(): void {
  const snap = { ...state };
  listeners.forEach((fn) => fn(snap));

  try {
    const rawUser = localStorage.getItem("flick:auth-user") || localStorage.getItem("sb-auth-user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      const uid = u?.id || u?.user?.id;
      const name = u?.user_metadata?.display_name || u?.email?.split("@")[0] || "Flick User";
      if (uid) {
        void broadcastNowPlaying({
          userId: uid,
          userName: name,
          userAvatar: u?.user_metadata?.avatar_url || null,
          track: snap.currentTrack,
          isPlaying: snap.isPlaying,
          currentTime: snap.currentTime,
        });
      }
    }
  } catch {
    /* ignore */
  }
}

function patch(partial: Partial<MusicPlayerSnapshot>): void {
  state = { ...state, ...partial };
  emit();
}

function persistPlaybackNow(immediateCloud = false): void {
  if (!state.currentTrack) {
    savePlaybackCheckpoint(null, { immediateCloud });
    return;
  }
  const cp: MusicPlaybackCheckpoint = {
    track: state.currentTrack,
    queue: state.queue.length ? state.queue : [state.currentTrack],
    queueIndex: state.queueIndex,
    currentTime: Math.max(0, state.currentTime || 0),
    duration: state.duration || state.currentTrack.durationSec || 0,
    shuffle: state.shuffle,
    repeat: state.repeat,
    updatedAtMs: Date.now(),
  };
  lastCheckpointAt = Date.now();
  savePlaybackCheckpoint(cp, { immediateCloud });
}

function syncMediaSession(track: MusicTrack | null): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    if (!track) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      return;
    }
    const artwork = [
      track.artworkUrl ? { src: track.artworkUrl, sizes: "480x480" } : null,
      track.artworkLargeUrl ? { src: track.artworkLargeUrl, sizes: "1000x1000" } : null,
    ].filter(Boolean) as MediaImage[];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist.name,
      album: track.genre || "Flick Music",
      artwork,
    });
  } catch {
    /* ignore older WebView */
  }
}

function syncMediaSessionPosition(): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (!("setPositionState" in navigator.mediaSession)) return;
  const dur = Math.max(state.duration || 0, state.currentTrack?.durationSec || 0, state.currentTime || 0);
  const cur = state.currentTime || 0;
  if (!Number.isFinite(dur) || dur <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: dur,
      position: Math.min(dur, Math.max(0, cur)),
      playbackRate: state.isPlaying ? audioEl?.playbackRate || 1 : 0,
    });
  } catch {
    /* ignore */
  }
}

function pushLockScreenNotificationSync(force = false): void {
  void syncNativeMusicNotification(state.currentTrack, state.isPlaying, {
    shuffle: state.shuffle,
    repeat: state.repeat,
    currentTime: state.currentTime,
    duration: state.duration || state.currentTrack?.durationSec || 0,
    force,
  });
}

function bindMediaSessionHandlers(): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const setHandler = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null,
  ) => {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      /* ignore unsupported actions */
    }
  };
  setHandler("play", () => {
    void resumeMusic();
  });
  setHandler("pause", () => {
    pauseMusic();
  });
  setHandler("previoustrack", () => {
    void playPreviousTrack();
  });
  setHandler("nexttrack", () => {
    void playNextTrack();
  });
  setHandler("seekto", (details) => {
    if (typeof details.seekTime === "number") {
      seekMusic(details.seekTime);
    }
  });
  setHandler("seekbackward", (details) => {
    seekMusic((state.currentTime || 0) - (details.seekOffset || 10));
  });
  setHandler("seekforward", (details) => {
    seekMusic((state.currentTime || 0) + (details.seekOffset || 10));
  });
  setHandler("stop", () => {
    stopAndCloseMusicPlayer();
  });
}

function ensureLifecycleListeners(): void {
  if (lifecycleListenersBound || typeof window === "undefined") return;
  lifecycleListenersBound = true;

  if (state.currentTrack) {
    syncMediaSession(state.currentTrack);
    syncMediaSessionPosition();
    bindMediaSessionHandlers();
  }

  void wireMusicNotificationActions({
    onTogglePlayPause: () => void togglePlayPause(),
    onPlay: () => void resumeMusic(),
    onPause: () => pauseMusic(),
    onPrevious: () => void playPreviousTrack(),
    onNext: () => void playNextTrack(),
    onToggleShuffle: () => toggleShuffle(),
    onSeek: (sec) => seekMusic(sec),
    onStop: () => stopAndCloseMusicPlayer(),
  });

  subscribePlaybackCheckpointSync((remoteCp) => {
    if (!remoteCp?.track) return;
    // Do not interrupt active audio if the user is already playing a track on this device
    if (state.isPlaying) return;
    const idx = remoteCp.queue.findIndex((t) => t.id === remoteCp.track.id);
    originalOrder = [...remoteCp.queue];
    if (audioEl) {
      audioEl.pause();
      audioEl.src = "";
    }
    pendingSeekSec = remoteCp.currentTime > 0 ? remoteCp.currentTime : null;
    syncMediaSession(remoteCp.track);
    patch({
      currentTrack: remoteCp.track,
      queue: remoteCp.queue,
      queueIndex: idx >= 0 ? idx : Math.max(0, remoteCp.queueIndex),
      currentTime: remoteCp.currentTime,
      duration: remoteCp.duration || remoteCp.track.durationSec || 0,
      shuffle: remoteCp.shuffle,
      repeat: remoteCp.repeat,
      isPlaying: false,
      isBuffering: false,
      error: null,
    });
    syncMediaSessionPosition();
  });

  window.addEventListener("flick:stop-music", () => {
    pauseMusic();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.currentTrack) {
      persistPlaybackNow(true);
    }
  });

  window.addEventListener("pagehide", () => {
    if (state.currentTrack) persistPlaybackNow(true);
  });

  window.addEventListener("beforeunload", () => {
    if (state.currentTrack) persistPlaybackNow(true);
  });
}

if (typeof window !== "undefined") {
  ensureLifecycleListeners();
}

function ensureAudio(): HTMLAudioElement {
  if (audioEl) return audioEl;
  ensureLifecycleListeners();
  const el = new Audio();
  el.preload = "auto";
  el.crossOrigin = "anonymous";
  el.volume = state.volume;
  el.muted = state.muted;

  el.addEventListener("loadedmetadata", () => {
    const dur =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : state.currentTrack?.durationSec || 0;
    if (pendingSeekSec !== null && Number.isFinite(pendingSeekSec) && pendingSeekSec > 0) {
      const target = dur > 0 ? Math.min(dur - 0.5, pendingSeekSec) : pendingSeekSec;
      pendingSeekSec = null;
      try {
        el.currentTime = Math.max(0, target);
      } catch {
        /* ignore */
      }
    }
    patch({ duration: dur, isBuffering: false });
    syncMediaSessionPosition();
    if (state.currentTrack) pushLockScreenNotificationSync(true);
  });

  el.addEventListener("timeupdate", () => {
    const cur = el.currentTime || 0;
    const dur =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : state.duration || state.currentTrack?.durationSec || 0;
    patch({ currentTime: cur, duration: dur });
    syncMediaSessionPosition();

    if (Date.now() - lastCheckpointAt >= 4000 && state.currentTrack) {
      persistPlaybackNow(false);
    }
  });

  el.addEventListener("waiting", () => {
    if (state.isPlaying) patch({ isBuffering: true });
  });

  el.addEventListener("playing", () => {
    patch({ isPlaying: true, isBuffering: false, error: null });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "playing";
    }
    syncMediaSessionPosition();
    pushLockScreenNotificationSync(true);
  });

  el.addEventListener("canplay", () => {
    patch({ isBuffering: false });
  });

  el.addEventListener("pause", () => {
    patch({ isPlaying: false, isBuffering: false });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "paused";
    }
    syncMediaSessionPosition();
    persistPlaybackNow(true);
    pushLockScreenNotificationSync(true);
  });

  el.addEventListener("ended", () => {
    if (state.repeat === "one" && state.currentTrack) {
      el.currentTime = 0;
      void el.play().catch(() => {});
      return;
    }
    void playNextTrack(true);
  });

  el.addEventListener("error", () => {
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    patch({
      isPlaying: false,
      isBuffering: false,
      error: offline
        ? "You're offline. Open Library → Offline to play downloaded playlists and songs."
        : "This track could not be streamed right now. It may be unavailable or restricted.",
    });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "paused";
    }
    pushLockScreenNotificationSync(true);
  });

  bindMediaSessionHandlers();
  audioEl = el;
  return el;
}

export function getMusicPlayerSnapshot(): MusicPlayerSnapshot {
  return { ...state };
}

export function subscribeMusicPlayer(listener: (s: MusicPlayerSnapshot) => void): () => void {
  listeners.add(listener);
  listener({ ...state });
  return () => {
    listeners.delete(listener);
  };
}

export function useMusicPlayer(): MusicPlayerSnapshot {
  const [snap, setSnap] = useState<MusicPlayerSnapshot>(() => getMusicPlayerSnapshot());
  useEffect(() => subscribeMusicPlayer(setSnap), []);
  return snap;
}

function shuffleKeepingCurrent(tracks: MusicTrack[], currentId?: string): MusicTrack[] {
  const arr = [...tracks];
  let current: MusicTrack | undefined;
  if (currentId) {
    const idx = arr.findIndex((t) => t.id === currentId);
    if (idx >= 0) current = arr.splice(idx, 1)[0];
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return current ? [current, ...arr] : arr;
}

async function startTrackAudio(track: MusicTrack, startAtSec = 0): Promise<void> {
  // Ensure zero overlapping audio inside Flick
  closeGlobalAudio();
  videoPlaybackManager.pauseAll();

  if (!track.streamable) {
    patch({
      currentTrack: track,
      isPlaying: false,
      isBuffering: false,
      currentTime: 0,
      duration: track.durationSec || 0,
      error: track.isGated
        ? "This track is gated on Audius and cannot be streamed directly."
        : "This track is currently unavailable for streaming.",
    });
    return;
  }

  const cachedUrl = await resolveOfflineAudioUrl(track.id);
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  if (!cachedUrl && offline) {
    revokeOfflineObjectUrl();
    patch({
      currentTrack: track,
      isPlaying: false,
      isBuffering: false,
      currentTime: Math.max(0, startAtSec),
      duration: track.durationSec || 0,
      error: "You're offline. Open Library → Offline to play downloaded songs.",
    });
    pushLockScreenNotificationSync(true);
    return;
  }

  revokeOfflineObjectUrl();
  if (cachedUrl) {
    activeOfflineObjectUrl = cachedUrl;
  }
  const streamUrl = cachedUrl || track.streamUrl || buildAudiusStreamUrl(track.id);

  const el = ensureAudio();
  const safeStart = Math.max(0, startAtSec);
  pendingSeekSec = safeStart > 0 ? safeStart : null;
  el.src = streamUrl;
  try {
    el.currentTime = safeStart;
  } catch {
    /* handled via pendingSeekSec on loadedmetadata */
  }
  syncMediaSession(track);
  patch({
    currentTrack: track,
    isPlaying: true,
    isBuffering: true,
    currentTime: safeStart,
    duration: track.durationSec || 0,
    error: null,
  });

  recordTrackPlayed(track);
  persistPlaybackNow(true);
  pushLockScreenNotificationSync(true);

  try {
    await el.play();
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError") {
      patch({
        isPlaying: false,
        isBuffering: false,
        error: "Tap play to start audio playback.",
      });
      pushLockScreenNotificationSync(true);
    } else if (name !== "AbortError") {
      patch({
        isPlaying: false,
        isBuffering: false,
        error: "Could not stream this track. Check your connection or try another song.",
      });
      pushLockScreenNotificationSync(true);
    }
  }
}

export async function playTrack(
  track: MusicTrack,
  options?: { queue?: MusicTrack[]; openFullPlayer?: boolean; startAtSec?: number },
): Promise<void> {
  let nextQueue = options?.queue ? [...options.queue] : state.queue.length ? [...state.queue] : [track];
  let idx = nextQueue.findIndex((t) => t.id === track.id);
  if (idx < 0) {
    nextQueue = [track, ...nextQueue];
    idx = 0;
  }
  if (options?.queue) {
    originalOrder = [...options.queue];
    if (state.shuffle) {
      nextQueue = shuffleKeepingCurrent(options.queue, track.id);
      idx = 0;
    }
  }
  patch({
    queue: nextQueue,
    queueIndex: idx,
    ...(options?.openFullPlayer !== undefined ? { fullPlayerOpen: options.openFullPlayer } : {}),
  });
  await startTrackAudio(track, options?.startAtSec ?? 0);
}

export async function togglePlayPause(): Promise<void> {
  if (!state.currentTrack) return;
  if (state.isPlaying) {
    pauseMusic();
  } else {
    await resumeMusic();
  }
}

export function pauseMusic(): void {
  if (audioEl) {
    audioEl.pause();
  }
  patch({ isPlaying: false, isBuffering: false });
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    navigator.mediaSession.playbackState = "paused";
  }
  syncMediaSessionPosition();
  persistPlaybackNow(true);
  pushLockScreenNotificationSync(true);
}

export async function resumeMusic(): Promise<void> {
  if (!state.currentTrack) return;
  closeGlobalAudio();
  videoPlaybackManager.pauseAll();
  const el = ensureAudio();
  if (!el.src) {
    await startTrackAudio(state.currentTrack, state.currentTime);
    return;
  }
  try {
    patch({ error: null, isBuffering: true });
    await el.play();
    pushLockScreenNotificationSync(true);
  } catch {
    await startTrackAudio(state.currentTrack, state.currentTime);
  }
}

export function seekMusic(seconds: number): void {
  const dur = state.duration || state.currentTrack?.durationSec || 0;
  const clamped = Math.max(0, dur > 0 ? Math.min(dur, seconds) : seconds);
  if (audioEl && Number.isFinite(clamped)) {
    try {
      audioEl.currentTime = clamped;
    } catch {
      pendingSeekSec = clamped;
    }
  }
  patch({ currentTime: clamped });
  syncMediaSessionPosition();
  persistPlaybackNow(false);
  pushLockScreenNotificationSync(true);
}

export function setMusicVolume(volume: number): void {
  const clamped = Math.max(0, Math.min(1, volume));
  if (audioEl) {
    audioEl.volume = clamped;
    audioEl.muted = clamped === 0;
  }
  patch({ volume: clamped, muted: clamped === 0 });
}

export function toggleMusicMute(): void {
  const nextMuted = !state.muted;
  if (audioEl) audioEl.muted = nextMuted;
  patch({ muted: nextMuted });
}

export async function playNextTrack(fromAutoEnd = false): Promise<void> {
  if (state.queue.length === 0) return;
  let nextIdx = state.queueIndex + 1;
  if (nextIdx >= state.queue.length) {
    if (state.repeat === "all" || !fromAutoEnd) {
      nextIdx = 0;
    } else {
      patch({ isPlaying: false, currentTime: 0 });
      if (audioEl) audioEl.currentTime = 0;
      persistPlaybackNow(true);
      pushLockScreenNotificationSync(true);
      return;
    }
  }
  const nextTrack = state.queue[nextIdx];
  if (!nextTrack) return;
  patch({ queueIndex: nextIdx });
  await startTrackAudio(nextTrack, 0);
}

export async function playPreviousTrack(): Promise<void> {
  if (state.queue.length === 0) return;
  if (state.currentTime > 4) {
    seekMusic(0);
    return;
  }
  const prevIdx = state.queueIndex > 0 ? state.queueIndex - 1 : state.queue.length - 1;
  const prevTrack = state.queue[prevIdx];
  if (!prevTrack) return;
  patch({ queueIndex: prevIdx });
  await startTrackAudio(prevTrack, 0);
}

export function addToQueue(track: MusicTrack): void {
  if (state.queue.some((t) => t.id === track.id)) return;
  const next = [...state.queue, track];
  originalOrder = [...originalOrder, track];
  patch({ queue: next });
  persistPlaybackNow(false);
}

export function playTrackNext(track: MusicTrack): void {
  const filtered = state.queue.filter((t) => t.id !== track.id);
  const insertAt = Math.min(filtered.length, Math.max(0, state.queueIndex + 1));
  filtered.splice(insertAt, 0, track);
  const currentIdx = state.currentTrack
    ? filtered.findIndex((t) => t.id === state.currentTrack!.id)
    : -1;
  patch({ queue: filtered, queueIndex: currentIdx });
  persistPlaybackNow(false);
}

export function removeFromQueue(trackId: string): void {
  const filtered = state.queue.filter((t) => t.id !== trackId);
  const currentIdx = state.currentTrack
    ? filtered.findIndex((t) => t.id === state.currentTrack!.id)
    : -1;
  patch({ queue: filtered, queueIndex: currentIdx });
  persistPlaybackNow(false);
}

export function moveInQueue(fromIdx: number, toIdx: number): void {
  if (fromIdx < 0 || toIdx < 0 || fromIdx >= state.queue.length || toIdx >= state.queue.length) {
    return;
  }
  const next = [...state.queue];
  const [item] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, item);
  const currentIdx = state.currentTrack
    ? next.findIndex((t) => t.id === state.currentTrack!.id)
    : -1;
  patch({ queue: next, queueIndex: currentIdx });
  persistPlaybackNow(false);
}

export function clearQueue(): void {
  if (state.currentTrack) {
    originalOrder = [state.currentTrack];
    patch({ queue: [state.currentTrack], queueIndex: 0 });
  } else {
    originalOrder = [];
    patch({ queue: [], queueIndex: -1 });
  }
  persistPlaybackNow(false);
}

export function toggleShuffle(): void {
  const nextShuffle = !state.shuffle;
  if (nextShuffle) {
    if (originalOrder.length === 0) originalOrder = [...state.queue];
    const shuffled = shuffleKeepingCurrent(state.queue, state.currentTrack?.id);
    patch({ shuffle: true, queue: shuffled, queueIndex: shuffled.length ? 0 : -1 });
  } else {
    const restored = originalOrder.length > 0 ? [...originalOrder] : [...state.queue];
    const idx = state.currentTrack
      ? restored.findIndex((t) => t.id === state.currentTrack!.id)
      : -1;
    patch({ shuffle: false, queue: restored, queueIndex: idx });
  }
  persistPlaybackNow(false);
  if (state.currentTrack) pushLockScreenNotificationSync(true);
}

export function cycleRepeat(): RepeatMode {
  const next: RepeatMode =
    state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
  patch({ repeat: next });
  persistPlaybackNow(false);
  return next;
}

export function setFullPlayerOpen(open: boolean): void {
  patch({ fullPlayerOpen: open });
}

export function setQueueDrawerOpen(open: boolean): void {
  patch({ queueDrawerOpen: open });
}

export function stopAndCloseMusicPlayer(): void {
  if (audioEl) {
    audioEl.pause();
    audioEl.src = "";
  }
  revokeOfflineObjectUrl();
  originalOrder = [];
  pendingSeekSec = null;
  syncMediaSession(null);
  savePlaybackCheckpoint(null, { immediateCloud: true });
  void syncNativeMusicNotification(null, false, { force: true });
  patch({ ...INITIAL_STATE });
}
