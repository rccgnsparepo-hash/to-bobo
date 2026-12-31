// Global persistent audio player engine.
// Ensures voice notes and audio playback continue seamlessly when switching routes or pages,
// with an interactive floating overlay mini player, real duration metadata, and speed control.

import { readAppPrefs } from "@/lib/appPrefs";

export type GlobalAudioState = {
  src: string | null;
  title: string;
  senderName: string;
  senderAvatar: string | null;
  isPlaying: boolean;
  progress: number; // 0 to 1
  currentTime: number;
  duration: number;
  playbackRate: number;
  isVisible: boolean;
};

const DURATION_CACHE_KEY = "flick:voice-durations:v1";

function loadDurationCache(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(DURATION_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveDurationCache(map: Record<string, number>): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = Object.entries(map).slice(-300);
    localStorage.setItem(DURATION_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore quota */
  }
}

const memDurationCache: Record<string, number> = loadDurationCache();

export function rememberVoiceDuration(key: string | null | undefined, seconds: number): void {
  if (!key || !Number.isFinite(seconds) || seconds <= 0) return;
  const rounded = Math.round(seconds * 10) / 10;
  memDurationCache[key] = rounded;
  saveDurationCache(memDurationCache);
}

export function getCachedVoiceDuration(key: string | null | undefined): number {
  if (!key) return 0;
  const val = memDurationCache[key];
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
}

/**
 * Formats seconds as M:SS (always finite, never NaN or negative).
 */
export function formatVoiceTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * Parses an embedded voice duration tag from message text/content (e.g. "Voice note · 0:34").
 */
export function parseVoiceDurationFromContent(content: string | null | undefined): number {
  if (!content) return 0;
  const match = content.match(/(?:^|\b)(\d{1,2}):([0-5]\d)(?:\b|$)/);
  if (!match) return 0;
  const mins = Number(match[1]);
  const secs = Number(match[2]);
  if (!Number.isFinite(mins) || !Number.isFinite(secs)) return 0;
  const total = mins * 60 + secs;
  return total > 0 && total <= 3600 ? total : 0;
}

let audioEl: HTMLAudioElement | null = null;
let listeners: Array<(state: GlobalAudioState) => void> = [];

let state: GlobalAudioState = {
  src: null,
  title: "Voice Message",
  senderName: "Flicker",
  senderAvatar: null,
  isPlaying: false,
  progress: 0,
  currentTime: 0,
  duration: 0,
  playbackRate: 1,
  isVisible: false,
};

function getSafeDuration(el: HTMLAudioElement, fallback = 0): number {
  if (el.duration && Number.isFinite(el.duration) && el.duration > 0) {
    return el.duration;
  }
  return fallback > 0 ? fallback : state.duration;
}

function getAudio(): HTMLAudioElement {
  if (!audioEl && typeof window !== "undefined") {
    audioEl = new Audio();
    audioEl.preload = "none";

    audioEl.addEventListener("timeupdate", () => {
      if (!audioEl) return;
      const cur = audioEl.currentTime || 0;
      const rawDur = audioEl.duration;
      const hasRealDur = Boolean(rawDur && Number.isFinite(rawDur) && rawDur > 0);
      const cachedDur = state.src ? getCachedVoiceDuration(state.src) : 0;
      const dur = hasRealDur
        ? rawDur
        : Math.max(cachedDur, state.duration, 0);

      if (state.src && hasRealDur) {
        rememberVoiceDuration(state.src, rawDur);
      }

      state = {
        ...state,
        currentTime: cur,
        duration: dur,
        progress: dur > 0 ? Math.min(1, cur / dur) : 0,
      };
      notify();
    });

    audioEl.addEventListener("loadedmetadata", () => {
      if (!audioEl) return;
      const rawDur = audioEl.duration;
      if (rawDur && Number.isFinite(rawDur) && rawDur > 0) {
        if (state.src) rememberVoiceDuration(state.src, rawDur);
        state = { ...state, duration: rawDur };
        notify();
        return;
      }
      // WebM MediaRecorder blobs often report duration === Infinity until seeked once
      if (rawDur === Infinity) {
        const el = audioEl;
        const fixDur = () => {
          el.removeEventListener("timeupdate", fixDur);
          if (el.duration && Number.isFinite(el.duration) && el.duration > 0) {
            if (state.src) rememberVoiceDuration(state.src, el.duration);
            state = { ...state, duration: el.duration };
          }
          el.currentTime = 0;
          notify();
        };
        el.addEventListener("timeupdate", fixDur);
        try {
          el.currentTime = 1e101;
        } catch {
          el.removeEventListener("timeupdate", fixDur);
        }
      }
    });

    audioEl.addEventListener("durationchange", () => {
      if (!audioEl) return;
      const rawDur = audioEl.duration;
      if (rawDur && Number.isFinite(rawDur) && rawDur > 0) {
        if (state.src) rememberVoiceDuration(state.src, rawDur);
        state = { ...state, duration: rawDur };
        notify();
      }
    });

    audioEl.addEventListener("play", () => {
      state = { ...state, isPlaying: true, isVisible: true };
      notify();
    });

    audioEl.addEventListener("pause", () => {
      if (state.src && audioEl && audioEl.currentTime > 0 && state.duration <= 0) {
        state = { ...state, isPlaying: false };
      } else {
        state = { ...state, isPlaying: false };
      }
      notify();
    });

    audioEl.addEventListener("ended", () => {
      const resolved = Math.max(
        audioEl && Number.isFinite(audioEl.duration) ? audioEl.duration : 0,
        audioEl ? audioEl.currentTime : 0,
        state.duration,
        state.currentTime,
      );
      if (state.src && resolved > 0) {
        rememberVoiceDuration(state.src, resolved);
      }
      state = { ...state, isPlaying: false, progress: 1, currentTime: resolved, duration: resolved };
      notify();
    });

    audioEl.addEventListener("error", (e) => {
      console.warn("[globalAudio] Audio error:", e);
      state = { ...state, isPlaying: false };
      notify();
    });
  }
  return audioEl!;
}

function notify() {
  listeners.forEach((l) => l({ ...state }));
}

export function subscribeGlobalAudio(fn: (s: GlobalAudioState) => void): () => void {
  listeners.push(fn);
  fn({ ...state });
  return () => {
    listeners = listeners.filter((l) => l !== fn);
  };
}

export function getGlobalAudioState(): GlobalAudioState {
  return { ...state };
}

export function setGlobalAudioPlaybackRate(rate: number) {
  const safe = Math.max(0.75, Math.min(2.5, rate));
  if (audioEl) {
    audioEl.playbackRate = safe;
  }
  state = { ...state, playbackRate: safe };
  notify();
}

export function playGlobalAudio(params: {
  src: string;
  title?: string;
  senderName?: string;
  senderAvatar?: string | null;
  fallbackDuration?: number;
  initialSeekFraction?: number;
}) {
  const a = getAudio();
  const preferredRate = readAppPrefs().voicePlaybackSpeed || 1;
  if (state.src === params.src && state.isPlaying && typeof params.initialSeekFraction !== "number") {
    a.pause();
    return;
  }

  if (state.src === params.src) {
    a.playbackRate = state.playbackRate || preferredRate;
    if (typeof params.initialSeekFraction === "number" && state.duration > 0) {
      a.currentTime = Math.max(0, Math.min(1, params.initialSeekFraction)) * state.duration;
    } else if (a.ended || state.progress >= 0.995) {
      a.currentTime = 0;
    }
    void a.play();
    state = { ...state, isPlaying: true, isVisible: true };
    notify();
    return;
  }

  const knownDur =
    params.fallbackDuration && params.fallbackDuration > 0
      ? params.fallbackDuration
      : getCachedVoiceDuration(params.src);
  if (params.fallbackDuration && params.fallbackDuration > 0) {
    rememberVoiceDuration(params.src, params.fallbackDuration);
  }

  a.preload = "auto";
  a.src = params.src;
  a.playbackRate = preferredRate;
  a.currentTime = 0;
  state = {
    src: params.src,
    title: params.title || "Voice Note",
    senderName: params.senderName || "Flicker",
    senderAvatar: params.senderAvatar || null,
    isPlaying: true,
    progress: typeof params.initialSeekFraction === "number" ? params.initialSeekFraction : 0,
    currentTime: 0,
    duration: knownDur,
    playbackRate: preferredRate,
    isVisible: true,
  };
  notify();
  void a
    .play()
    .then(() => {
      if (typeof params.initialSeekFraction === "number" && knownDur > 0) {
        a.currentTime = Math.max(0, Math.min(1, params.initialSeekFraction)) * knownDur;
      }
    })
    .catch((err) => console.warn("[globalAudio] Play failed:", err));
}

export function toggleGlobalAudio() {
  const a = getAudio();
  if (!state.src) return;
  if (state.isPlaying) {
    a.pause();
  } else {
    if (a.ended || state.progress >= 0.995) {
      a.currentTime = 0;
    }
    void a.play().catch(() => {});
  }
}

export function seekGlobalAudio(fraction: number) {
  const a = getAudio();
  const dur = getSafeDuration(a, state.duration);
  if (!a || dur <= 0) return;
  const clamped = Math.max(0, Math.min(1, fraction));
  const target = clamped * dur;
  a.currentTime = target;
  state = { ...state, currentTime: target, progress: clamped };
  notify();
}

export function closeGlobalAudio() {
  if (audioEl) {
    audioEl.pause();
  }
  state = {
    ...state,
    isPlaying: false,
    isVisible: false,
  };
  notify();
}
