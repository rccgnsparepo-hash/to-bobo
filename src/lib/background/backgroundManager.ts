/**
 * FLICK Background Services Manager
 *
 * Bridges the web app layer with the native Android background architecture
 * (WorkManager, ConnectivityManager.NetworkCallback, FaratechServices optional
 * foreground status service, and OneSignal/FCM push delivery).
 *
 * Strict guarantees:
 * - Zero aggressive polling or permanent wake locks.
 * - Never logs sensitive message contents.
 * - Strictly checks senderId === activeUserId before flushing queued messages.
 * - Cancels WorkManager jobs, stops foreground status service, clears device
 *   prefs user, and detaches push token on logout.
 */
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { readAppPrefs } from "@/lib/appPrefs";
import {
  getOutboxMessages,
  markOutboxMessageAttempt,
  OUTBOX_EVENT,
  recordLocalIdMapping,
  removeOutboxMessage,
  toServerUuidOrNull,
} from "@/lib/offlineManager";
import { clearDevicePrefsUser } from "@/lib/devicePrefsSync";
import { logoutPushUser } from "@/lib/native/onesignal";
import { isNativePlatform } from "@/lib/native/platform";
import { flushNotifyQueue, notify } from "@/lib/notify";

export type ConnectionState = "connected" | "reconnecting" | "offline" | "background";

export interface NativeBackgroundStatus {
  serviceRunning: boolean;
  notificationPermissionGranted: boolean;
  ignoringBatteryOptimizations: boolean;
  networkConnected: boolean;
  backgroundSyncEnabled: boolean;
  ongoingStatusEnabled: boolean;
  dataSavingMode: boolean;
  lastSyncAttemptMs: number;
  lastSyncReason?: string;
  networkValidated?: boolean;
  androidSdk: number;
  hasFirebase?: boolean;
  canPostPromotedNotifications?: boolean;
  canUseFullScreenIntent?: boolean;
  oneSignalInitialized?: boolean;
  oneSignalRegistered?: boolean;
  oneSignalSubscriptionId?: string;
  oneSignalOptedIn?: boolean;
  oneSignalPermissionGranted?: boolean;
  oneSignalExternalId?: string;
  oneSignalLinked?: boolean;
}

export interface BackgroundSnapshot {
  connectionState: ConnectionState;
  lastSyncAt: number | null;
  pendingOutboxCount: number;
  isSyncing: boolean;
  nativeSupported: boolean;
  nativeStatus: NativeBackgroundStatus | null;
}

interface FlickAndroidBackgroundBridge {
  setBackgroundConfig?: (json: string) => void;
  getBackgroundStatus?: () => string;
  triggerBackgroundSync?: (reason: string) => void;
  onUserLoggedOut?: () => void;
  openBatteryOptimizationSettings?: () => void;
  openNotificationSettings?: () => void;
  openFullScreenIntentSettings?: () => void;
  startFaratechServices?: () => void;
  isFaratechServiceRunning?: () => boolean;
}

const BG_STATE_EVENT = "flick:background-state-changed";
const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 4_000;

let activeUserId: string | null = null;
let connectionState: ConnectionState =
  typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connected";
let lastSyncAt: number | null = null;
let isFlushingOutbox = false;
let retryAttempt = 0;
let retryTimer: number | null = null;

function getAndroidBridge(): FlickAndroidBackgroundBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickAndroidBackgroundBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

export function isNativeBackgroundAvailable(): boolean {
  const bridge = getAndroidBridge();
  return isNativePlatform() || Boolean(bridge?.setBackgroundConfig);
}

export function getNativeBackgroundStatus(): NativeBackgroundStatus | null {
  const bridge = getAndroidBridge();
  if (!bridge?.getBackgroundStatus) return null;
  try {
    const raw = bridge.getBackgroundStatus();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeBackgroundStatus>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      serviceRunning: Boolean(parsed.serviceRunning),
      notificationPermissionGranted: Boolean(parsed.notificationPermissionGranted),
      ignoringBatteryOptimizations: Boolean(parsed.ignoringBatteryOptimizations),
      networkConnected: parsed.networkConnected !== false,
      backgroundSyncEnabled: parsed.backgroundSyncEnabled !== false,
      ongoingStatusEnabled: Boolean(parsed.ongoingStatusEnabled),
      dataSavingMode: Boolean(parsed.dataSavingMode),
      lastSyncAttemptMs: typeof parsed.lastSyncAttemptMs === "number" ? parsed.lastSyncAttemptMs : 0,
      lastSyncReason: typeof parsed.lastSyncReason === "string" ? parsed.lastSyncReason : undefined,
      networkValidated:
        typeof parsed.networkValidated === "boolean" ? parsed.networkValidated : undefined,
      androidSdk: typeof parsed.androidSdk === "number" ? parsed.androidSdk : 0,
      hasFirebase: typeof parsed.hasFirebase === "boolean" ? parsed.hasFirebase : undefined,
      canPostPromotedNotifications:
        typeof parsed.canPostPromotedNotifications === "boolean"
          ? parsed.canPostPromotedNotifications
          : undefined,
      canUseFullScreenIntent:
        typeof parsed.canUseFullScreenIntent === "boolean"
          ? parsed.canUseFullScreenIntent
          : undefined,
      oneSignalInitialized:
        typeof parsed.oneSignalInitialized === "boolean" ? parsed.oneSignalInitialized : undefined,
      oneSignalRegistered:
        typeof parsed.oneSignalRegistered === "boolean" ? parsed.oneSignalRegistered : undefined,
      oneSignalSubscriptionId:
        typeof parsed.oneSignalSubscriptionId === "string"
          ? parsed.oneSignalSubscriptionId
          : undefined,
      oneSignalOptedIn:
        typeof parsed.oneSignalOptedIn === "boolean" ? parsed.oneSignalOptedIn : undefined,
      oneSignalPermissionGranted:
        typeof parsed.oneSignalPermissionGranted === "boolean"
          ? parsed.oneSignalPermissionGranted
          : undefined,
      oneSignalExternalId:
        typeof parsed.oneSignalExternalId === "string" ? parsed.oneSignalExternalId : undefined,
      oneSignalLinked:
        typeof parsed.oneSignalLinked === "boolean" ? parsed.oneSignalLinked : undefined,
    };
  } catch {
    return null;
  }
}

function getPendingCountForActiveUser(): number {
  const items = getOutboxMessages();
  if (!activeUserId) return items.length;
  return items.filter((m) => m.senderId === activeUserId).length;
}

export function getBackgroundSnapshot(): BackgroundSnapshot {
  return {
    connectionState,
    lastSyncAt,
    pendingOutboxCount: getPendingCountForActiveUser(),
    isSyncing: isFlushingOutbox,
    nativeSupported: isNativeBackgroundAvailable(),
    nativeStatus: getNativeBackgroundStatus(),
  };
}

function emitBackgroundState() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BG_STATE_EVENT, { detail: getBackgroundSnapshot() }));
}

function setConnectionState(next: ConnectionState) {
  if (connectionState === next) return;
  connectionState = next;
  emitBackgroundState();
}

function clearRetryTimer() {
  if (retryTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

/**
 * Push current user preferences to the native Android background engine
 * (WorkManager scheduling, data-saving constraint, optional ongoing status).
 */
export function pushNativeBackgroundConfig(userId: string | null): void {
  const bridge = getAndroidBridge();
  if (!bridge?.setBackgroundConfig) return;
  const prefs = readAppPrefs();
  try {
    bridge.setBackgroundConfig(
      JSON.stringify({
        userLoggedIn: Boolean(userId),
        backgroundSyncEnabled: prefs.backgroundSyncEnabled !== false,
        ongoingStatusEnabled: Boolean(prefs.backgroundOngoingStatus),
        dataSavingMode: Boolean(prefs.dataSavingMode),
        backgroundUploads: prefs.backgroundUploads !== false,
      }),
    );
  } catch {
    /* ignore bridge error */
  }
}

/**
 * Safely flush queued offline DMs belonging exclusively to `currentUserId`.
 * Performs a narrow idempotency check so retries never create duplicates.
 * Never logs message content.
 */
export async function flushPendingOutbox(currentUserId: string): Promise<{
  sent: number;
  failed: number;
  skipped: number;
}> {
  if (!currentUserId || isFlushingOutbox) {
    return { sent: 0, failed: 0, skipped: 0 };
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setConnectionState("offline");
    return { sent: 0, failed: 0, skipped: 0 };
  }

  const allItems = getOutboxMessages();
  if (allItems.length === 0) {
    return { sent: 0, failed: 0, skipped: 0 };
  }

  isFlushingOutbox = true;
  emitBackgroundState();

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  try {
    for (const item of allItems) {
      // Strictly never process or transmit messages belonging to another account
      if (item.senderId !== currentUserId) {
        skipped += 1;
        continue;
      }

      try {
        // Idempotency guard: check if this exact message already landed in the last 10 minutes
        const baseMs = Date.parse(item.createdAt) || Date.now();
        const windowStart = new Date(baseMs - 10_000).toISOString();
        const windowEnd = new Date(Math.max(baseMs, Date.now()) + 10_000).toISOString();

        const { data: existing } = await supabase
          .from("messages")
          .select("id")
          .eq("sender_id", currentUserId)
          .eq("recipient_id", item.recipientId)
          .eq("content", item.content)
          .gte("created_at", windowStart)
          .lte("created_at", windowEnd)
          .limit(1);

        if (existing && existing.length > 0) {
          recordLocalIdMapping(item.localId, existing[0].id);
          removeOutboxMessage(item.localId);
          sent += 1;
          continue;
        }

        const safeReplyToId = toServerUuidOrNull(item.replyToId);
        const { data: inserted, error } = await supabase
          .from("messages")
          .insert({
            sender_id: currentUserId,
            recipient_id: item.recipientId,
            content: item.content,
            reply_to_id: safeReplyToId,
            reply_snippet: safeReplyToId ? (item.replySnippet ?? null) : null,
            media_url: item.mediaUrl ?? null,
            media_type: item.mediaType ?? null,
            expires_at: item.expiresAt ?? null,
          })
          .select("id")
          .single();

        if (error) {
          markOutboxMessageAttempt(item.localId, error.message);
          failed += 1;
          continue;
        }

        if (inserted?.id) {
          recordLocalIdMapping(item.localId, inserted.id);
        }
        removeOutboxMessage(item.localId);
        sent += 1;

        if (item.recipientId && item.recipientId !== currentUserId) {
          void notify({
            kind: "message",
            title: "New message",
            message: "You have a new message on Flick.",
            actor: { id: currentUserId },
            data: {
              recipient_id: item.recipientId,
              senderId: currentUserId,
              conversation_id: item.recipientId,
              is_camera_flick: false,
            },
            recipients: [item.recipientId],
            url: `/messages/${currentUserId}`,
            dedupe_id: `message:${currentUserId}:${inserted?.id || item.localId}`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Network error";
        markOutboxMessageAttempt(item.localId, msg);
        failed += 1;
      }
    }

    lastSyncAt = Date.now();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("flick:background-sync-completed", {
          detail: { sent, failed, skipped, timestamp: lastSyncAt },
        }),
      );
    }
    return { sent, failed, skipped };
  } finally {
    isFlushingOutbox = false;
    emitBackgroundState();
  }
}

function scheduleBackoffRetry(userId: string) {
  clearRetryTimer();
  const prefs = readAppPrefs();
  if (!prefs.backgroundSyncEnabled) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  const pending = getOutboxMessages().filter((m) => m.senderId === userId);
  if (pending.length === 0) {
    retryAttempt = 0;
    return;
  }

  const delay = Math.min(BASE_BACKOFF_MS * Math.pow(2, retryAttempt), MAX_BACKOFF_MS);
  retryAttempt = Math.min(retryAttempt + 1, 5);

  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (activeUserId === userId && (!document.hidden || isNativeBackgroundAvailable())) {
      void runSyncCycle(userId, "retry_backoff");
    }
  }, delay);
}

async function runSyncCycle(userId: string, reason: string): Promise<void> {
  if (!userId || activeUserId !== userId) return;
  const prefs = readAppPrefs();
  if (!prefs.backgroundSyncEnabled && reason !== "manual") return;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setConnectionState("offline");
    return;
  }

  setConnectionState("reconnecting");
  const result = await flushPendingOutbox(userId);
  void flushNotifyQueue();

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("flick:notifications-updated"));
    window.dispatchEvent(new CustomEvent("flick:dm-sync-request", { detail: { reason } }));
  }

  if (result.failed > 0) {
    scheduleBackoffRetry(userId);
  } else {
    retryAttempt = 0;
    clearRetryTimer();
  }

  const isHidden = typeof document !== "undefined" && document.hidden;
  setConnectionState(
    typeof navigator !== "undefined" && !navigator.onLine
      ? "offline"
      : isHidden
        ? "background"
        : "connected",
  );
}

export async function triggerManualBackgroundSync(userId: string | null): Promise<{
  sent: number;
  failed: number;
  skipped: number;
}> {
  const bridge = getAndroidBridge();
  if (bridge?.triggerBackgroundSync) {
    try {
      bridge.triggerBackgroundSync("manual");
    } catch {
      /* ignore bridge error */
    }
  }
  if (!userId) return { sent: 0, failed: 0, skipped: 0 };

  setConnectionState("reconnecting");
  const result = await flushPendingOutbox(userId);
  void flushNotifyQueue();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("flick:notifications-updated"));
    window.dispatchEvent(new CustomEvent("flick:dm-sync-request", { detail: { reason: "manual" } }));
  }
  setConnectionState(
    typeof navigator !== "undefined" && !navigator.onLine
      ? "offline"
      : typeof document !== "undefined" && document.hidden
        ? "background"
        : "connected",
  );
  return result;
}

export function openNativeBatterySettings(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.openBatteryOptimizationSettings) return false;
  try {
    bridge.openBatteryOptimizationSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeNotificationSettings(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.openNotificationSettings) return false;
  try {
    bridge.openNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeFullScreenIntentSettings(): boolean {
  const bridge = getAndroidBridge();
  if (!bridge?.openFullScreenIntentSettings) return openNativeNotificationSettings();
  try {
    bridge.openFullScreenIntentSettings();
    return true;
  } catch {
    return false;
  }
}

/**
 * Initialize event-driven background lifecycle for the signed-in user.
 * No aggressive polling timers — reacts strictly to OS connectivity,
 * lifecycle resume/pause, preference updates, and WorkManager sync hints.
 */
export function initBackgroundManager(userId: string): () => void {
  if (typeof window === "undefined") return () => {};
  activeUserId = userId;
  retryAttempt = 0;
  clearRetryTimer();

  // Push user config straight to native Android (WorkManager + optional FaratechServices)
  pushNativeBackgroundConfig(userId);

  setConnectionState(
    !navigator.onLine ? "offline" : document.hidden ? "background" : "connected",
  );

  // Initial outbox reconciliation on boot if online and sync enabled
  if (navigator.onLine && readAppPrefs().backgroundSyncEnabled) {
    void runSyncCycle(userId, "app_start");
  }

  const onPrefsChanged = () => {
    pushNativeBackgroundConfig(activeUserId);
    emitBackgroundState();
  };

  const onOnline = () => {
    retryAttempt = 0;
    void runSyncCycle(userId, "browser_online");
  };

  const onOffline = () => {
    clearRetryTimer();
    setConnectionState("offline");
  };

  const onConnectivityRestored = (e: Event) => {
    const connected = Boolean((e as CustomEvent<{ connected?: boolean }>).detail?.connected);
    if (connected) {
      retryAttempt = 0;
      void runSyncCycle(userId, "network_restored");
    } else {
      clearRetryTimer();
      setConnectionState("offline");
    }
  };

  const onNativeSyncRequest = () => {
    void runSyncCycle(userId, "workmanager");
  };

  const onSystemPause = () => {
    if (navigator.onLine) {
      setConnectionState("background");
    }
  };

  const onSystemResume = () => {
    pushNativeBackgroundConfig(activeUserId);
    if (navigator.onLine) {
      void runSyncCycle(userId, "system_resume");
    } else {
      setConnectionState("offline");
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      onSystemPause();
    } else {
      onSystemResume();
    }
  };

  const onOutboxUpdated = () => {
    emitBackgroundState();
  };

  window.addEventListener("flick:app-prefs-changed", onPrefsChanged);
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  window.addEventListener("flick:connectivity-restored", onConnectivityRestored);
  window.addEventListener("flick:native-sync-request", onNativeSyncRequest);
  window.addEventListener("flick:system-pause", onSystemPause);
  window.addEventListener("flick:system-resume", onSystemResume);
  window.addEventListener(OUTBOX_EVENT, onOutboxUpdated);
  document.addEventListener("visibilitychange", onVisibilityChange);

  return () => {
    clearRetryTimer();
    window.removeEventListener("flick:app-prefs-changed", onPrefsChanged);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("flick:connectivity-restored", onConnectivityRestored);
    window.removeEventListener("flick:native-sync-request", onNativeSyncRequest);
    window.removeEventListener("flick:system-pause", onSystemPause);
    window.removeEventListener("flick:system-resume", onSystemResume);
    window.removeEventListener(OUTBOX_EVENT, onOutboxUpdated);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (activeUserId === userId) {
      activeUserId = null;
    }
  };
}

/**
 * Full background teardown on explicit sign-out:
 * - Stops native foreground status service & cancels WorkManager jobs
 * - Invalidates OneSignal/FCM push association for the user
 * - Clears user-scoped device JSON preferences
 */
export async function cleanupBackgroundOnLogout(): Promise<void> {
  clearRetryTimer();
  activeUserId = null;
  retryAttempt = 0;

  const bridge = getAndroidBridge();
  if (bridge?.onUserLoggedOut) {
    try {
      bridge.onUserLoggedOut();
    } catch {
      /* ignore bridge error */
    }
  } else {
    pushNativeBackgroundConfig(null);
  }

  try {
    clearDevicePrefsUser();
  } catch {
    /* ignore */
  }

  try {
    await logoutPushUser();
  } catch {
    /* ignore network error during logout */
  }

  setConnectionState(
    typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connected",
  );
  emitBackgroundState();
}

export function useBackgroundStatus(): BackgroundSnapshot {
  const [snapshot, setSnapshot] = useState<BackgroundSnapshot>(getBackgroundSnapshot);

  useEffect(() => {
    const refresh = () => setSnapshot(getBackgroundSnapshot());
    refresh();

    window.addEventListener(BG_STATE_EVENT, refresh);
    window.addEventListener(OUTBOX_EVENT, refresh);
    window.addEventListener("flick:app-prefs-changed", refresh);
    window.addEventListener("flick:system-resume", refresh);
    window.addEventListener("flick:onesignal-status-changed", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.removeEventListener(BG_STATE_EVENT, refresh);
      window.removeEventListener(OUTBOX_EVENT, refresh);
      window.removeEventListener("flick:app-prefs-changed", refresh);
      window.removeEventListener("flick:system-resume", refresh);
      window.removeEventListener("flick:onesignal-status-changed", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return snapshot;
}
