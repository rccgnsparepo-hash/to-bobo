/**
 * Persistent user preferences for Flick voice & video calls.
 * Mirrors critical alert flags (ringtone/vibration/popup style/auto-PiP) into native Android
 * SharedPreferences via FlickAndroid.saveCallPrefs() so incoming calls respect user choices
 * even when the app is backgrounded or killed.
 */

import { useEffect, useState } from "react";
import { saveNativeCallPrefs, type NativeAudioRoute } from "@/lib/native/callBridge";

export type IncomingPopupStyle = "fullscreen" | "banner";
export type RingtoneStyle = "flick" | "pulse" | "gentle";

export interface CallPrefs {
  ringtoneEnabled: boolean;
  vibrationEnabled: boolean;
  videoVibrateDistinct: boolean;
  ringtoneStyle: RingtoneStyle;
  incomingPopupStyle: IncomingPopupStyle;
  defaultVoiceRoute: NativeAudioRoute;
  defaultVideoRoute: NativeAudioRoute;
  autoPipEnabled: boolean;
  missedCallAlerts: boolean;
  startVideoWithMicOn: boolean;
  startVideoWithCameraOn: boolean;
}

const STORAGE_KEY = "flick_call_prefs_v1";
const EVENT_NAME = "flick:call-prefs-changed";

export const DEFAULT_CALL_PREFS: CallPrefs = {
  ringtoneEnabled: true,
  vibrationEnabled: true,
  videoVibrateDistinct: true,
  ringtoneStyle: "flick",
  incomingPopupStyle: "fullscreen",
  defaultVoiceRoute: "earpiece",
  defaultVideoRoute: "speaker",
  autoPipEnabled: true,
  missedCallAlerts: true,
  startVideoWithMicOn: true,
  startVideoWithCameraOn: true,
};

function sanitizeRoute(val: unknown, fallback: NativeAudioRoute): NativeAudioRoute {
  if (val === "earpiece" || val === "speaker" || val === "bluetooth" || val === "wired") {
    return val;
  }
  return fallback;
}

function sanitizePrefs(raw: unknown): CallPrefs {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    ringtoneEnabled:
      typeof obj.ringtoneEnabled === "boolean"
        ? obj.ringtoneEnabled
        : DEFAULT_CALL_PREFS.ringtoneEnabled,
    vibrationEnabled:
      typeof obj.vibrationEnabled === "boolean"
        ? obj.vibrationEnabled
        : DEFAULT_CALL_PREFS.vibrationEnabled,
    videoVibrateDistinct:
      typeof obj.videoVibrateDistinct === "boolean"
        ? obj.videoVibrateDistinct
        : DEFAULT_CALL_PREFS.videoVibrateDistinct,
    ringtoneStyle:
      obj.ringtoneStyle === "pulse" || obj.ringtoneStyle === "gentle" || obj.ringtoneStyle === "flick"
        ? obj.ringtoneStyle
        : DEFAULT_CALL_PREFS.ringtoneStyle,
    incomingPopupStyle:
      obj.incomingPopupStyle === "banner" || obj.incomingPopupStyle === "fullscreen"
        ? obj.incomingPopupStyle
        : DEFAULT_CALL_PREFS.incomingPopupStyle,
    defaultVoiceRoute: sanitizeRoute(obj.defaultVoiceRoute, DEFAULT_CALL_PREFS.defaultVoiceRoute),
    defaultVideoRoute: sanitizeRoute(obj.defaultVideoRoute, DEFAULT_CALL_PREFS.defaultVideoRoute),
    autoPipEnabled:
      typeof obj.autoPipEnabled === "boolean"
        ? obj.autoPipEnabled
        : DEFAULT_CALL_PREFS.autoPipEnabled,
    missedCallAlerts:
      typeof obj.missedCallAlerts === "boolean"
        ? obj.missedCallAlerts
        : DEFAULT_CALL_PREFS.missedCallAlerts,
    startVideoWithMicOn:
      typeof obj.startVideoWithMicOn === "boolean"
        ? obj.startVideoWithMicOn
        : DEFAULT_CALL_PREFS.startVideoWithMicOn,
    startVideoWithCameraOn:
      typeof obj.startVideoWithCameraOn === "boolean"
        ? obj.startVideoWithCameraOn
        : DEFAULT_CALL_PREFS.startVideoWithCameraOn,
  };
}

export function getCallPrefs(): CallPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_CALL_PREFS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CALL_PREFS };
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CALL_PREFS };
  }
}

export function syncCallPrefsToNative(prefs?: CallPrefs): void {
  const current = prefs ?? getCallPrefs();
  saveNativeCallPrefs(current);
}

export function updateCallPrefs(patch: Partial<CallPrefs>): CallPrefs {
  const next = sanitizePrefs({ ...getCallPrefs(), ...patch });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore quota errors */
    }
    syncCallPrefsToNative(next);
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: next }));
  }
  return next;
}

export function useCallPrefs(): {
  prefs: CallPrefs;
  update: (patch: Partial<CallPrefs>) => void;
} {
  const [prefs, setPrefs] = useState<CallPrefs>(() => getCallPrefs());

  useEffect(() => {
    syncCallPrefsToNative(getCallPrefs());
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<CallPrefs>).detail;
      setPrefs(detail ? sanitizePrefs(detail) : getCallPrefs());
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) {
        setPrefs(getCallPrefs());
      }
    };
    window.addEventListener(EVENT_NAME, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT_NAME, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const update = (patch: Partial<CallPrefs>) => {
    setPrefs(updateCallPrefs(patch));
  };

  return { prefs, update };
}

/**
 * Distinct repeating vibration waveforms for voice vs. video calls.
 * Voice: warm double-pulse cadence. Video: brisk triple-pulse cadence.
 */
export function getCallVibrationPattern(
  callType: "audio" | "video",
  videoVibrateDistinct = true,
): number[] {
  if (callType === "video" && videoVibrateDistinct) {
    return [320, 140, 320, 140, 560, 820];
  }
  return [650, 420, 650, 1100];
}
