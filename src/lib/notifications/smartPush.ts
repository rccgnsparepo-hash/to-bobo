import { useEffect, useState } from "react";
import { inQuietHours, readPrefs } from "@/lib/notifications/prefs";
import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import { isPeerMuted } from "@/lib/notifications/muteStore";
import { soundEngine } from "@/lib/soundEngine";
import { isNativePlatform } from "@/lib/native/platform";
import { isPushCategoryEnabled } from "@/lib/notifications/pushPolicy";

export type SmartPushMode = "smart" | "priority_only" | "all";
export type SmartPushUrgency = "low" | "normal" | "critical";

export interface SmartPushPayload {
  title: string;
  body: string;
  kind?: string;
  url?: string;
  icon?: string | null;
  tag?: string;
  groupKey?: string;
  urgency?: SmartPushUrgency;
  forceEvenIfFocused?: boolean;
  silent?: boolean;
  onClick?: () => void;
}

export interface SmartPushCapabilities {
  platform: "electron" | "android" | "web";
  permission: NotificationPermission | "unsupported";
  swActive: boolean;
  isIframe: boolean;
  electronReady: boolean;
  mode: SmartPushMode;
  quietActive: boolean;
}

const MODE_KEY = "flick:smart_push_mode";
const MODE_EVENT = "flick:smart-push-mode-changed";
const DEDUPE_STORAGE_KEY = "flick:smart_push_claims";

interface ElectronBridge {
  isElectron?: boolean;
  showNotification?: (payload: {
    title: string;
    body: string;
    url?: string;
    tag?: string;
    silent?: boolean;
    urgency?: SmartPushUrgency;
  }) => void;
  flashFrame?: () => void;
  getWindowState?: () => Promise<{ visible: boolean; focused: boolean; minimized: boolean }>;
}

const getElectronBridge = (): ElectronBridge | undefined => {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { electronAPI?: ElectronBridge }).electronAPI;
};

export function getSmartPushMode(): SmartPushMode {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    if (raw === "priority_only" || raw === "all" || raw === "smart") return raw;
  } catch {
    /* noop */
  }
  return "smart";
}

export function setSmartPushMode(mode: SmartPushMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* noop */
  }
  window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: mode }));
}

export function useSmartPushMode(): [SmartPushMode, (mode: SmartPushMode) => void] {
  const [mode, setMode] = useState<SmartPushMode>(getSmartPushMode);
  useEffect(() => {
    const sync = () => setMode(getSmartPushMode());
    window.addEventListener(MODE_EVENT, sync);
    return () => window.removeEventListener(MODE_EVENT, sync);
  }, []);
  const update = (next: SmartPushMode) => {
    setSmartPushMode(next);
    setMode(next);
  };
  return [mode, update];
}

// Cross-tab dedupe & coalescing state
const tabClaims = new Map<string, number>();
const coalesceState = new Map<string, { count: number; lastAt: number }>();
let broadcastCh: BroadcastChannel | null = null;
let swListenerBound = false;
let swRegistrationAttempted = false;

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || !("BroadcastChannel" in window)) return null;
  if (!broadcastCh) {
    try {
      broadcastCh = new BroadcastChannel("flick:smart-push");
      broadcastCh.onmessage = (ev) => {
        const msg = ev.data as { type?: string; key?: string; at?: number } | null;
        if (msg?.type === "CLAIM" && msg.key) {
          tabClaims.set(msg.key, msg.at || Date.now());
        }
      };
    } catch {
      return null;
    }
  }
  return broadcastCh;
}

/**
 * Ensures only a single browser tab/window fires an OS notification for a logical event.
 */
function tryClaimCrossTabDedupe(dedupeKey: string): boolean {
  const now = Date.now();
  const prev = tabClaims.get(dedupeKey);
  if (prev && now - prev < 15_000) return false;

  try {
    const raw = localStorage.getItem(DEDUPE_STORAGE_KEY);
    const parsed: Record<string, number> = raw ? JSON.parse(raw) : {};
    if (parsed[dedupeKey] && now - parsed[dedupeKey] < 15_000) {
      tabClaims.set(dedupeKey, parsed[dedupeKey]);
      return false;
    }
    parsed[dedupeKey] = now;
    // Prune stale claims
    for (const [k, ts] of Object.entries(parsed)) {
      if (now - ts > 60_000) delete parsed[k];
    }
    localStorage.setItem(DEDUPE_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    /* noop */
  }

  tabClaims.set(dedupeKey, now);
  if (tabClaims.size > 200) {
    for (const [k, ts] of tabClaims.entries()) {
      if (now - ts > 60_000) tabClaims.delete(k);
    }
  }

  getBroadcastChannel()?.postMessage({ type: "CLAIM", key: dedupeKey, at: now });
  return true;
}

/**
 * Coalesces rapid bursts on the same conversation or entity (20s window) so users
 * see "Alex (3 new)" instead of 5 noisy OS toast popups.
 */
function coalesceNotification(
  groupKey: string | undefined,
  baseTitle: string,
  baseBody: string
): { title: string; body: string; silentFollowup: boolean } {
  if (!groupKey) {
    return { title: baseTitle, body: baseBody, silentFollowup: false };
  }
  const now = Date.now();
  const prev = coalesceState.get(groupKey);
  if (prev && now - prev.lastAt < 20_000) {
    const nextCount = prev.count + 1;
    coalesceState.set(groupKey, { count: nextCount, lastAt: now });
    return {
      title: `${baseTitle} (${nextCount})`,
      body: baseBody,
      silentFollowup: nextCount >= 3,
    };
  }
  coalesceState.set(groupKey, { count: 1, lastAt: now });
  if (coalesceState.size > 100) {
    for (const [k, v] of coalesceState.entries()) {
      if (now - v.lastAt > 60_000) coalesceState.delete(k);
    }
  }
  return { title: baseTitle, body: baseBody, silentFollowup: false };
}

export async function ensureSmartPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || isNativePlatform() || !("serviceWorker" in navigator)) return null;

  if (!swListenerBound) {
    swListenerBound = true;
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "FLICK_PUSH_NAVIGATE" && event.data?.url) {
        window.dispatchEvent(
          new CustomEvent("flick:push-navigate", { detail: { url: event.data.url } })
        );
      } else if (event.data?.type === "FLICK_QUICK_REPLY" && event.data?.recipientId && event.data?.replyText) {
        window.dispatchEvent(
          new CustomEvent("flick:quick-reply", {
            detail: {
              recipientId: event.data.recipientId,
              replyText: event.data.replyText,
              url: event.data.url,
            },
          })
        );
      } else if (event.data?.type === "FLICK_MARK_READ" && event.data?.senderId) {
        window.dispatchEvent(
          new CustomEvent("flick:mark-read", { detail: { senderId: event.data.senderId } })
        );
      }
    });
  }

  try {
    // Reuse the existing OneSignal / app service worker registration.
    // Never register a second competing push SW at scope "/".
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (existing) return existing;

    const anyReg = await navigator.serviceWorker.getRegistration();
    if (anyReg) return anyReg;

    if (!swRegistrationAttempted) {
      swRegistrationAttempted = true;
      return null;
    }
  } catch {
    /* sandboxed iframe or unsupported protocol */
  }
  return null;
}

export async function requestSmartNativePermission(): Promise<NotificationPermission> {
  if (typeof window === "undefined") return "denied";
  const bridge = getElectronBridge();
  if (bridge?.isElectron) {
    try {
      localStorage.setItem("flick:push-enabled", "true");
    } catch {
      /* noop */
    }
    return "granted";
  }

  if (isNativePlatform()) {
    return "granted";
  }

  if (typeof Notification === "undefined") return "denied";
  if (Notification.permission === "granted") {
    await ensureSmartPushServiceWorker();
    return "granted";
  }

  try {
    const perm = await Notification.requestPermission();
    if (perm === "granted") {
      await ensureSmartPushServiceWorker();
      try {
        localStorage.setItem("flick:push-enabled", "true");
      } catch {
        /* noop */
      }
    }
    return perm;
  } catch {
    return "denied";
  }
}

export async function getSmartPushCapabilities(): Promise<SmartPushCapabilities> {
  const bridge = getElectronBridge();
  const isIframe = (() => {
    try {
      return typeof window !== "undefined" && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  let platform: "electron" | "android" | "web" = bridge?.isElectron ? "electron" : "web";
  if (platform === "web") {
    try {
      const { isNativePlatform } = await import("@/lib/native/platform");
      if (isNativePlatform()) platform = "android";
    } catch {
      /* noop */
    }
  }

  let swActive = false;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      swActive = Boolean(reg?.active || reg?.installing || reg?.waiting);
    } catch {
      swActive = false;
    }
  }

  const permission: NotificationPermission | "unsupported" = bridge?.isElectron
    ? "granted"
    : typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission;

  return {
    platform,
    permission,
    swActive,
    isIframe,
    electronReady: Boolean(bridge?.showNotification),
    mode: getSmartPushMode(),
    quietActive: inQuietHours(readPrefs()),
  };
}

const PRIORITY_KINDS = new Set([
  "message",
  "group_message",
  "dm",
  "typing",
  "mention",
  "news",
  "breaking",
  "safety",
  "call",
  "system",
]);

async function isActivelyFocusedOnTarget(targetUrl?: string): Promise<boolean> {
  if (typeof document === "undefined") return false;
  const bridge = getElectronBridge();
  let winFocused = !document.hidden && document.hasFocus();

  if (bridge?.getWindowState) {
    try {
      const state = await bridge.getWindowState();
      winFocused = Boolean(state.visible && state.focused && !state.minimized);
    } catch {
      /* fallback to document state */
    }
  }

  if (!winFocused) return false;
  if (!targetUrl) return true;
  const currentPath = window.location.pathname + window.location.search;
  return currentPath === targetUrl || currentPath.startsWith(`${targetUrl}/`);
}

/**
 * Unified Smart Native Notification dispatcher across Electron (.exe), Android (APK), and Web (SW + Notification API).
 */
export async function sendSmartNativeNotification(
  payload: SmartPushPayload
): Promise<{ delivered: boolean; channel: "electron" | "android" | "sw" | "window" | "suppressed"; reason?: string }> {
  const kind = (payload.kind || "system").toLowerCase();

  // Central category policy gate (typing stays local-only; social/DM/news/call/account enabled).
  if (!isPushCategoryEnabled(kind)) {
    return { delivered: false, channel: "suppressed", reason: "category_disabled_by_policy" };
  }

  const isTypingAlert = kind === "typing";

  // Respect category toggles, Quiet Hours, and per-chat/user mute state
  if (!isNotificationCategoryEnabled(kind)) {
    return { delivered: false, channel: "suppressed", reason: "category_or_quiet_hours" };
  }
  const urlPeerId = (() => {
    if (!payload.url || !payload.url.startsWith("/messages/")) return undefined;
    const parts = payload.url.split("/");
    if (parts[2] === "group") {
      return parts[3]?.split("?")[0];
    }
    return parts[2]?.split("?")[0];
  })();
  if (urlPeerId && isPeerMuted(urlPeerId)) {
    return { delivered: false, channel: "suppressed", reason: "peer_muted" };
  }

  // Respect Smart Priority Mode
  const mode = getSmartPushMode();
  if (
    mode === "priority_only" &&
    payload.urgency !== "critical" &&
    !PRIORITY_KINDS.has(kind)
  ) {
    return { delivered: false, channel: "suppressed", reason: "priority_only_mode" };
  }

  // Suppress if user is actively looking at this exact thread/page unless forced
  if (!payload.forceEvenIfFocused && (await isActivelyFocusedOnTarget(payload.url))) {
    return { delivered: false, channel: "suppressed", reason: "already_viewing_target" };
  }

  // Cross-tab deduplication
  const dedupeKey = payload.tag
    ? `smart:${payload.tag}:${Math.floor(Date.now() / 1500)}`
    : `smart:${kind}:${payload.title}:${payload.body.slice(0, 40)}`;
  if (!payload.forceEvenIfFocused && !tryClaimCrossTabDedupe(dedupeKey)) {
    return { delivered: false, channel: "suppressed", reason: "cross_tab_duplicate" };
  }

  const { title, body, silentFollowup } = isTypingAlert
    ? { title: payload.title, body: payload.body, silentFollowup: true }
    : coalesceNotification(payload.groupKey, payload.title, payload.body);

  const notifPrefs = readPrefs();
  const shouldMuteAudio =
    Boolean(payload.silent) ||
    isTypingAlert ||
    silentFollowup ||
    inQuietHours(notifPrefs) ||
    !soundEngine.isSoundEnabled() ||
    !notifPrefs.sound;

  const targetUrl = payload.url || "/";
  const iconUrl = payload.icon || "/icon-192.png";
  const notifTag = payload.tag || payload.groupKey || `flick-${kind}-${Date.now()}`;
  const urgency: SmartPushUrgency =
    payload.urgency || (kind === "news" || kind === "call" || kind === "safety" ? "critical" : "normal");

  // 1. Native Electron (.exe) Windows Action Center Toast
  const bridge = getElectronBridge();
  if (bridge?.showNotification) {
    bridge.showNotification({
      title,
      body,
      url: targetUrl,
      tag: notifTag,
      silent: shouldMuteAudio,
      urgency,
    });
    if (urgency === "critical" || kind === "message") {
      bridge.flashFrame?.();
    }
    return { delivered: true, channel: "electron" };
  }

  // 2. Native Android (Capacitor APK)
  try {
    const { isNativePlatform } = await import("@/lib/native/platform");
    if (isNativePlatform()) {
      const { LocalNotifications } = await import("@capacitor/local-notifications");
      const channelId =
        kind === "message" || kind === "group_message" || kind === "dm"
          ? "messages_v2"
          : kind === "call"
            ? "calls_v2"
            : kind === "typing"
              ? "typing"
              : kind === "news" || kind === "breaking"
                ? "news_v2"
                : kind === "story"
                  ? "stories_v2"
                  : kind === "like" || kind === "reaction"
                    ? "likes_v2"
                    : kind === "follow" || kind === "friend_request"
                      ? "social_v2"
                      : kind === "system" || kind === "account" || kind === "safety" || kind === "verification"
                        ? "account_v2"
                        : "posts_v2";
      const channelSound =
        channelId === "messages_v2"
          ? "flick_message.wav"
          : channelId === "calls_v2"
            ? "flick_call.mp3"
            : channelId === "news_v2" || channelId === "account_v2"
              ? "flick_notify.wav"
              : channelId === "typing"
                ? undefined
                : "flick_social.wav";
      const isDm = (kind === "message" || kind === "dm") && !isTypingAlert;
      const senderIdFromUrl =
        targetUrl.startsWith("/messages/") && !targetUrl.startsWith("/messages/group/")
          ? targetUrl.split("/")[2]?.split("?")[0] || ""
          : "";
      await LocalNotifications.schedule({
        notifications: [
          {
            title,
            body,
            id: Math.floor(Math.random() * 1000000),
            channelId,
            sound: channelSound,
            smallIcon: "ic_stat_onesignal_default",
            actionTypeId: isDm ? "FLICK_DM_REPLY" : undefined,
            extra: { url: targetUrl, senderId: senderIdFromUrl, kind },
          },
        ],
      });
      return { delivered: true, channel: "android" };
    }
  } catch {
    /* continue to web */
  }

  // 3. Web Permission check
  if (typeof Notification === "undefined" || Notification.permission !== "granted") {
    return { delivered: false, channel: "suppressed", reason: "browser_permission_missing" };
  }

  // 4. Primary Web Delivery: ServiceWorkerRegistration.showNotification (works backgrounded / PWA / desktop)
  if ("serviceWorker" in navigator) {
    try {
      const reg = await ensureSmartPushServiceWorker();
      if (reg && reg.showNotification) {
        const isDm = (kind === "message" || kind === "dm") && !isTypingAlert;
        const senderIdFromUrl =
          targetUrl.startsWith("/messages/") && !targetUrl.startsWith("/messages/group/")
            ? targetUrl.split("/")[2]?.split("?")[0] || ""
            : "";
        await reg.showNotification(title, {
          body,
          icon: iconUrl,
          badge: "/icon-192.png",
          tag: notifTag,
          renotify: !isTypingAlert && !silentFollowup,
          silent: shouldMuteAudio,
          vibrate: shouldMuteAudio ? undefined : [110, 50, 110],
          data: { url: targetUrl, deepLink: targetUrl, senderId: senderIdFromUrl, kind },
          actions: isDm
            ? [
                { action: "reply", type: "text", title: "Reply", placeholder: "Reply on Flick…" },
                { action: "mark_read", title: "Mark read" },
              ]
            : [
                { action: "open", title: "Open" },
                { action: "dismiss", title: "Dismiss" },
              ],
        } as NotificationOptions & {
          renotify?: boolean;
          vibrate?: number[];
          actions?: { action: string; title: string; type?: string; placeholder?: string }[];
        });
        return { delivered: true, channel: "sw" };
      }
    } catch {
      /* fallback to window Notification */
    }
  }

  // 5. Fallback Web Delivery: window.Notification
  try {
    const notif = new Notification(title, {
      body,
      icon: iconUrl,
      badge: "/icon-192.png",
      tag: notifTag,
      silent: shouldMuteAudio,
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        /* noop */
      }
      notif.close();
      if (payload.onClick) {
        payload.onClick();
      } else {
        window.dispatchEvent(
          new CustomEvent("flick:push-navigate", { detail: { url: targetUrl } })
        );
      }
    };
    return { delivered: true, channel: "window" };
  } catch {
    return { delivered: false, channel: "suppressed", reason: "notification_blocked_by_context" };
  }
}
