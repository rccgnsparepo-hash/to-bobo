/**
 * Cross-platform native OS & lock-screen media controller coordinator for Flick Music.
 *
 * - Android Capacitor APK: bridges to `FlickAndroid.syncMusicPlayback` / `stopMusicPlayback`
 *   which drives `FlickMusicForegroundService` (`MediaSession` + `Notification.MediaStyle`
 *   with album artwork, live duration scrubber, Play/Pause, Previous, Next, Shuffle, Stop).
 *   Falls back cleanly to `@capacitor/local-notifications` if running on a shell without
 *   the custom bridge.
 * - Windows / macOS Electron: syncs live Now Playing state + Tray playback controls (Play/Pause,
 *   Previous, Next, Shuffle, Stop) via `window.electronAPI.syncMusicPlayback` alongside
 *   Chromium SMTC / OS lock-screen controls.
 */

import { isNativePlatform } from "@/lib/native/platform";
import { ensureNotificationChannels } from "@/lib/native/channels";
import type { MusicTrack, RepeatMode } from "@/lib/music/types";

const MUSIC_NOTIF_ID = 42420;
let lastNotifKey = "";
let lastSyncedLyricKey = "";
let lastLyricSyncAt = 0;
let actionsWired = false;
let desktopNotif: Notification | null = null;

export interface MusicNotificationCallbacks {
  onTogglePlayPause: () => void;
  onPlay?: () => void;
  onPause?: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onSeek?: (seconds: number) => void;
  onStop: () => void;
}

export interface MusicNotificationSyncOptions {
  shuffle?: boolean;
  repeat?: RepeatMode;
  currentTime?: number;
  duration?: number;
  currentLyric?: string | null;
  force?: boolean;
}

interface NativeMusicAndroidBridge {
  syncMusicPlayback?: (json: string) => void;
  stopMusicPlayback?: () => void;
}

interface ElectronMusicBridge {
  syncMusicPlayback?: (payload: {
    trackId: string;
    title: string;
    artist: string;
    isPlaying: boolean;
    shuffle: boolean;
    currentTime: number;
    duration: number;
  } | null) => void;
  showNotification?: (payload: {
    title: string;
    body: string;
    url?: string;
    tag?: string;
    silent?: boolean;
    urgency?: "low" | "normal" | "critical";
  }) => void;
}

function getNativeMusicBridge(): NativeMusicAndroidBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: NativeMusicAndroidBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

function getElectronMusicBridge(): ElectronMusicBridge | null {
  try {
    const win = globalThis as unknown as { electronAPI?: ElectronMusicBridge };
    return win.electronAPI ?? null;
  } catch {
    return null;
  }
}

function isElectronShell(): boolean {
  if (typeof navigator === "undefined") return false;
  return navigator.userAgent.toLowerCase().includes("electron") || Boolean(getElectronMusicBridge()?.syncMusicPlayback);
}

let lastNotifiedElectronTrackKey = "";

export async function wireMusicNotificationActions(
  callbacks: MusicNotificationCallbacks,
): Promise<void> {
  if (actionsWired) return;
  actionsWired = true;

  // Listen to native Android MediaSession/MediaStyle & Electron tray/media commands
  if (typeof window !== "undefined") {
    window.addEventListener("flick:native-music-action", (ev: Event) => {
      const detail = (ev as CustomEvent<{ action?: string; seekSec?: number }>).detail;
      const action = detail?.action;
      if (!action) return;
      if (action === "play") {
        (callbacks.onPlay || callbacks.onTogglePlayPause)();
      } else if (action === "pause") {
        (callbacks.onPause || callbacks.onTogglePlayPause)();
      } else if (action === "toggle") {
        callbacks.onTogglePlayPause();
      } else if (action === "previous") {
        callbacks.onPrevious();
      } else if (action === "next") {
        callbacks.onNext();
      } else if (action === "shuffle") {
        callbacks.onToggleShuffle();
      } else if (action === "seek" && typeof detail.seekSec === "number") {
        callbacks.onSeek?.(detail.seekSec);
      } else if (action === "stop") {
        callbacks.onStop();
      }
    });
  }

  if (!isNativePlatform()) return;

  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await ensureNotificationChannels();
    await LocalNotifications.addListener("localNotificationActionPerformed", (ev) => {
      const notifId = ev.notification?.id;
      const extraType = (ev.notification?.extra as Record<string, unknown> | undefined)?.type;
      if (notifId !== MUSIC_NOTIF_ID && extraType !== "flick_music_player") return;

      if (ev.actionId === "music_toggle") {
        callbacks.onTogglePlayPause();
      } else if (ev.actionId === "music_next") {
        callbacks.onNext();
      } else if (ev.actionId === "music_shuffle") {
        callbacks.onToggleShuffle();
      } else if (ev.actionId === "music_stop") {
        callbacks.onStop();
      }
    });
  } catch {
    /* plugin unavailable */
  }
}

export async function syncNativeMusicNotification(
  track: MusicTrack | null,
  isPlaying: boolean,
  options?: MusicNotificationSyncOptions,
): Promise<void> {
  const androidBridge = getNativeMusicBridge();
  const electronBridge = getElectronMusicBridge();

  if (!track) {
    lastNotifKey = "";
    lastSyncedLyricKey = "";
    lastLyricSyncAt = 0;
    lastNotifiedElectronTrackKey = "";
    if (desktopNotif) {
      try {
        desktopNotif.close();
      } catch {
        /* ignore */
      }
      desktopNotif = null;
    }
    try {
      androidBridge?.stopMusicPlayback?.();
    } catch {
      /* ignore */
    }
    try {
      electronBridge?.syncMusicPlayback?.(null);
    } catch {
      /* ignore */
    }
    if (isNativePlatform() && !androidBridge?.stopMusicPlayback) {
      try {
        const { LocalNotifications } = await import("@capacitor/local-notifications");
        await LocalNotifications.cancel({ notifications: [{ id: MUSIC_NOTIF_ID }] });
      } catch {
        /* ignore */
      }
    }
    return;
  }

  const shuffle = Boolean(options?.shuffle);
  const currentTime = Math.max(0, Number(options?.currentTime || 0));
  const duration = Math.max(currentTime, Number(options?.duration || track.durationSec || 0));
  const roundedSec = Math.floor(currentTime);

  const nextKey = `${track.id}:${isPlaying ? "1" : "0"}:${shuffle ? "1" : "0"}:${options?.force ? roundedSec : ""}`;
  if (!options?.force && nextKey === lastNotifKey) return;
  lastNotifKey = nextKey;

  const deepLinkUrl = `/music/track/${track.id}`;
  const stateLabel = isPlaying ? "Now Playing" : "Paused";

  // 1. Native Android APK MediaSession + Notification.MediaStyle Lock-Screen Service
  if (isNativePlatform() && androidBridge?.syncMusicPlayback) {
    try {
      const sanitizedLyric =
        typeof options?.currentLyric === "string"
          ? options.currentLyric.replace(/[\r\n]+/g, " ").trim().slice(0, 120)
          : undefined;
      androidBridge.syncMusicPlayback(
        JSON.stringify({
          trackId: track.id,
          title: track.title,
          artist: track.artist.name,
          album: track.genre || "Flick Music",
          artworkUrl: track.artworkLargeUrl || track.artworkUrl || "",
          isPlaying,
          shuffle,
          currentTimeMs: Math.round(currentTime * 1000),
          durationMs: Math.round(duration * 1000),
          deepLinkUrl,
          ...(sanitizedLyric !== undefined ? { currentLyric: sanitizedLyric } : {}),
        }),
      );
      return;
    } catch {
      /* fall back to Capacitor LocalNotifications below */
    }
  }

  if (isNativePlatform()) {
    try {
      await ensureNotificationChannels();
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      await LocalNotifications.schedule({
        notifications: [
          {
            id: MUSIC_NOTIF_ID,
            title: `${track.title}`,
            body: `${track.artist.name} · ${stateLabel}`,
            largeBody: `${track.artist.name}${track.genre ? ` · ${track.genre}` : ""} (${stateLabel})`,
            summaryText: "Flick Music",
            channelId: "music_playback",
            actionTypeId: "FLICK_MUSIC_CONTROLS",
            ongoing: isPlaying,
            autoCancel: false,
            silent: true,
            smallIcon: "ic_stat_flick",
            extra: {
              type: "flick_music_player",
              url: deepLinkUrl,
              trackId: track.id,
            },
          },
        ],
      });
    } catch {
      /* ignore notification permission or webview errors */
    }
    return;
  }

  // 2. Electron Desktop: live tray playback menu sync + Windows native toast when track changes while backgrounded
  if (electronBridge?.syncMusicPlayback) {
    try {
      electronBridge.syncMusicPlayback({
        trackId: track.id,
        title: track.title,
        artist: track.artist.name,
        isPlaying,
        shuffle,
        currentTime,
        duration,
      });
    } catch {
      /* ignore */
    }
  }

  const trackSwitchKey = `${track.id}:${isPlaying ? "playing" : "paused"}`;
  const isBackgrounded =
    typeof document !== "undefined" &&
    (document.visibilityState === "hidden" || !document.hasFocus());

  if (
    isElectronShell() &&
    isPlaying &&
    isBackgrounded &&
    trackSwitchKey !== lastNotifiedElectronTrackKey
  ) {
    lastNotifiedElectronTrackKey = trackSwitchKey;
    if (electronBridge?.showNotification) {
      electronBridge.showNotification({
        title: `▶ ${track.title}`,
        body: `${track.artist.name} · Flick Music`,
        url: deepLinkUrl,
        tag: "flick-music-now-playing",
        silent: true,
        urgency: "low",
      });
    } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        if (desktopNotif) desktopNotif.close();
        desktopNotif = new Notification(track.title, {
          body: `${track.artist.name} · Flick Music`,
          icon: track.artworkUrl || "/favicon.ico",
          tag: "flick-music-now-playing",
          silent: true,
        });
        desktopNotif.onclick = () => {
          window.focus();
          window.dispatchEvent(
            new CustomEvent("flick:open-deep-link", { detail: { url: deepLinkUrl } }),
          );
        };
      } catch {
        /* ignore desktop notification restriction */
      }
    }
  }
}

/**
 * Silently updates only the current synced lyric line inside the active Android
 * MediaSession / MediaStyle lock-screen card without sending push notifications
 * or restarting a stopped playback service.
 */
export function syncNativeMusicLyricLine(
  track: MusicTrack | null,
  isPlaying: boolean,
  lyricLine: string | null | undefined,
  currentTimeSec?: number,
): void {
  if (!isNativePlatform()) return;
  const androidBridge = getNativeMusicBridge();
  if (!androidBridge?.syncMusicPlayback) return;

  if (!track) {
    lastSyncedLyricKey = "";
    return;
  }

  const normalized = (lyricLine || "").replace(/[\r\n]+/g, " ").trim().slice(0, 120);
  const nextKey = `${track.id}:${isPlaying ? "1" : "0"}:${normalized}`;
  if (nextKey === lastSyncedLyricKey) return;

  const now = Date.now();
  if (normalized && now - lastLyricSyncAt < 350) return;

  lastSyncedLyricKey = nextKey;
  lastLyricSyncAt = now;

  try {
    androidBridge.syncMusicPlayback(
      JSON.stringify({
        trackId: track.id,
        lyricOnly: true,
        isPlaying,
        currentLyric: normalized,
        ...(typeof currentTimeSec === "number" && Number.isFinite(currentTimeSec)
          ? { currentTimeMs: Math.max(0, Math.round(currentTimeSec * 1000)) }
          : {}),
      }),
    );
  } catch {
    /* ignore bridge errors */
  }
}

