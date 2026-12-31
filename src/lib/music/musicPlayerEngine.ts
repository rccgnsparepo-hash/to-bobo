/**
 * Authoritative singleton playback manager for Flick Music.
 *
 * - Owns a single HTMLAudioElement so duplicate audio streams can never overlap.
 * - Automatically pauses voice notes (`globalAudio`) and feed videos when music starts.
 * - Drives Media Session API metadata + lock-screen / Bluetooth / headset controls.
 * - Handles buffering, seeking, unavailable tracks, network recovery, shuffle, repeat, and queue.
 */

import { useEffect, useState } from "react";
import { buildAudiusStreamUrl } from "@/lib/music/audiusClient";
import { recordTrackPlayed } from "@/lib/music/musicLibraryStore";
import { closeGlobalAudio } from "@/lib/globalAudio";
import { videoPlaybackManager } from "@/lib/videoPlaybackManager";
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

let audioEl: HTMLAudioElement | null = null;
let state: MusicPlayerSnapshot = { ...INITIAL_STATE };
let originalOrder: MusicTrack[] = [];
const listeners = new Set<(s: MusicPlayerSnapshot) => void>();

function emit(): void {
  const snap = { ...state };
  listeners.forEach((fn) => fn(snap));
}

function patch(partial: Partial<MusicPlayerSnapshot>): void {
  state = { ...state, ...partial };
  emit();
}

function resolveStreamUrl(track: MusicTrack): string | null {
  if (!track.streamable) return null;
  return track.streamUrl || buildAudiusStreamUrl(track.id);
}

function syncMediaSession(track: MusicTrack | null): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    const artwork = [
      track.artworkUrl && { src: track.artworkUrl, sizes: "480x480", type: "image/jpeg" },
      track.artworkLargeUrl && { src: track.artworkLargeUrl, sizes: "1000x1000", type: "image/jpeg" },
    ].filter(Boolean) as MediaImage[];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist.name,
      album: track.genre || "Flick Music · Audius",
      artwork,
    });
  } catch {
    /* ignore older WebView */
  }
}

function syncMediaSessionPosition(): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (!audioEl || !("setPositionState" in navigator.mediaSession)) return;
  const dur = state.duration;
  const cur = state.currentTime;
  if (!Number.isFinite(dur) || dur <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: dur,
      position: Math.min(dur, Math.max(0, cur)),
      playbackRate: audioEl.playbackRate || 1,
    });
  } catch {
    /* ignore */
  }
}

function bindMediaSessionHandlers(): void {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler("play", () => {
      void resumeMusic();
    });
    navigator.mediaSession.setActionHandler("pause", () => {
      pauseMusic();
    });
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      void playPreviousTrack();
    });
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      void playNextTrack();
    });
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        seekMusic(details.seekTime);
      }
    });
  } catch {
    /* ignore unsupported actions */
  }
}

function ensureAudio(): HTMLAudioElement {
  if (audioEl) return audioEl;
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
    patch({ duration: dur, isBuffering: false });
    syncMediaSessionPosition();
  });

  el.addEventListener("timeupdate", () => {
    const cur = el.currentTime || 0;
    const dur =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : state.duration || state.currentTrack?.durationSec || 0;
    patch({ currentTime: cur, duration: dur });
    syncMediaSessionPosition();
  });

  el.addEventListener("waiting", () => {
    if (state.isPlaying) patch({ isBuffering: true });
  });

  el.addEventListener("playing", () => {
    patch({ isPlaying: true, isBuffering: false, error: null });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "playing";
    }
  });

  el.addEventListener("canplay", () => {
    patch({ isBuffering: false });
  });

  el.addEventListener("pause", () => {
    patch({ isPlaying: false, isBuffering: false });
    if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = "paused";
    }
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
    patch({
      isPlaying: false,
      isBuffering: false,
      error: "This track could not be streamed right now. It may be unavailable or restricted.",
    });
  });

  bindMediaSessionHandlers();

  if (typeof window !== "undefined") {
    // Pause background music if network drops gracefully and auto-recover audio error when back online
    window.addEventListener("flick:stop-music", () => {
      pauseMusic();
    });
  }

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

  const streamUrl = resolveStreamUrl(track);
  if (!streamUrl) {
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

  const el = ensureAudio();
  el.src = streamUrl;
  el.currentTime = Math.max(0, startAtSec);
  syncMediaSession(track);
  patch({
    currentTrack: track,
    isPlaying: true,
    isBuffering: true,
    currentTime: Math.max(0, startAtSec),
    duration: track.durationSec || 0,
    error: null,
  });

  recordTrackPlayed(track);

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
    } else if (name !== "AbortError") {
      patch({
        isPlaying: false,
        isBuffering: false,
        error: "Could not stream this track. Check your connection or try another song.",
      });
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
      /* ignore before metadata */
    }
  }
  patch({ currentTime: clamped });
  syncMediaSessionPosition();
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
}

export function playTrackNext(track: MusicTrack): void {
  const filtered = state.queue.filter((t) => t.id !== track.id);
  const insertAt = Math.min(filtered.length, Math.max(0, state.queueIndex + 1));
  filtered.splice(insertAt, 0, track);
  const currentIdx = state.currentTrack
    ? filtered.findIndex((t) => t.id === state.currentTrack!.id)
    : -1;
  patch({ queue: filtered, queueIndex: currentIdx });
}

export function removeFromQueue(trackId: string): void {
  const filtered = state.queue.filter((t) => t.id !== trackId);
  const currentIdx = state.currentTrack
    ? filtered.findIndex((t) => t.id === state.currentTrack!.id)
    : -1;
  patch({ queue: filtered, queueIndex: currentIdx });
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
}

export function clearQueue(): void {
  if (state.currentTrack) {
    originalOrder = [state.currentTrack];
    patch({ queue: [state.currentTrack], queueIndex: 0 });
  } else {
    originalOrder = [];
    patch({ queue: [], queueIndex: -1 });
  }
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
}

export function cycleRepeat(): RepeatMode {
  const next: RepeatMode =
    state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
  patch({ repeat: next });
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
  originalOrder = [];
  syncMediaSession(null);
  patch({ ...INITIAL_STATE });
}
