// Centralized OneSignal orchestrator for the Capacitor native Android/iOS shell.
// Uses the official @onesignal/capacitor-plugin (pure Capacitor 7/8 SDK, no Cordova shim).
// Web push runs separately through src/lib/webPush.ts.
//
// Pipeline:
//   Flick Backend -> OneSignal REST API -> Firebase FCM -> Android Notification Tray
//
// Startup:
//   - Android native: FlickApplication.onCreate() initializes OneSignal via FlickOneSignalManager
//     before any Activity launches (ensures cold-start & background FCM wakeups always work).
//   - JS layer: src/main.tsx calls initOneSignal() once at startup to attach Capacitor
//     click/foreground/subscription listeners immediately.
//   - Auth: loginPushUser(user.id) associates the permanent Supabase UUID as OneSignal external_id;
//     logoutPushUser() detaches it on sign-out.
import { isNativePlatform } from "./platform";
import { ensureNotificationChannels } from "./channels";
import { ONESIGNAL_APP_ID } from "@/config/onesignal";
import { supabase } from "@/integrations/supabase/client";
import { payloadToPath, queuePendingDeepLink, type NotifPayload } from "./deepLink";

type CapacitorOneSignal = (typeof import("@onesignal/capacitor-plugin"))["default"];

interface NativeOneSignalStatus {
  available?: boolean;
  initialized?: boolean;
  subscriptionId?: string;
  hasToken?: boolean;
  isRegistered?: boolean;
  optedIn?: boolean;
  permissionGranted?: boolean;
  canRequestPermission?: boolean;
  externalId?: string;
  onesignalId?: string;
}

interface FlickAndroidOneSignalBridge {
  getOneSignalStatus?: () => string;
  loginOneSignal?: (externalId: string) => void;
  logoutOneSignal?: () => void;
  optInOneSignal?: () => void;
  addOneSignalTag?: (key: string, value: string) => void;
  requestOneSignalPermission?: () => void;
}

let initPromise: Promise<CapacitorOneSignal | null> | null = null;
let currentExternalId: string | null = null;
let clickHandlerBound = false;
let resumeHandlerBound = false;
let nativeStatusListenerBound = false;

function getNativeBridge(): FlickAndroidOneSignalBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickAndroidOneSignalBridge };
    if (win.FlickAndroid && typeof win.FlickAndroid.getOneSignalStatus === "function") {
      return win.FlickAndroid;
    }
  } catch {
    /* noop */
  }
  return null;
}

function readNativeStatus(): NativeOneSignalStatus | null {
  const bridge = getNativeBridge();
  if (!bridge?.getOneSignalStatus) return null;
  try {
    const raw = bridge.getOneSignalStatus();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as NativeOneSignalStatus;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function isRealSubscriptionId(subId: string | null | undefined): subId is string {
  return typeof subId === "string" && subId.length > 0 && !subId.startsWith("local-");
}

function bindNativeEventListeners() {
  if (!nativeStatusListenerBound) {
    nativeStatusListenerBound = true;
    window.addEventListener("flick:onesignal-status-changed", () => {
      void syncSubscriptionId();
    });
  }
  if (!resumeHandlerBound) {
    resumeHandlerBound = true;
    window.addEventListener("flick:system-resume", () => {
      const bridge = getNativeBridge();
      if (currentExternalId && bridge?.loginOneSignal) {
        try {
          bridge.loginOneSignal(currentExternalId);
          bridge.optInOneSignal?.();
        } catch {
          /* noop */
        }
      }
      void syncSubscriptionId();
    });
  }
}

/** Initialize the OneSignal Capacitor SDK and bind listeners exactly once. */
export function initOneSignal(): Promise<CapacitorOneSignal | null> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!isNativePlatform()) return null;
    if (!ONESIGNAL_APP_ID) {
      console.warn("[PUSH] ONESIGNAL_APP_ID not configured — see src/config/onesignal.ts");
      return null;
    }

    try {
      await ensureNotificationChannels();
      bindNativeEventListeners();

      const mod = await import("@onesignal/capacitor-plugin");
      const OneSignal = mod.default;
      if (!OneSignal || typeof OneSignal.initialize !== "function") {
        if (!getNativeBridge()) {
          console.warn("[PUSH] @onesignal/capacitor-plugin is unavailable on this build");
        }
        return null;
      }

      if (import.meta.env?.DEV) {
        OneSignal.Debug.setLogLevel(mod.LogLevel.Verbose);
      } else {
        OneSignal.Debug.setLogLevel(mod.LogLevel.Warn);
      }

      await OneSignal.initialize(ONESIGNAL_APP_ID);

      // Foreground: suppress duplicate OS toast while user actively views Flick —
      // realtimeNotifications renders the in-app Notch banner instead.
      OneSignal.Notifications.addEventListener("foregroundWillDisplay", (ev) => {
        try {
          const isVisible =
            typeof document !== "undefined" &&
            document.visibilityState === "visible" &&
            document.hasFocus();
          if (isVisible) {
            ev.preventDefault(true);
          }
          const additionalData = (ev.getNotification?.()?.additionalData ?? {}) as NotifPayload;
          window.dispatchEvent(
            new CustomEvent("flick:notification-received", { detail: additionalData }),
          );
          window.dispatchEvent(new Event("flick:notifications-updated"));
        } catch (e) {
          console.warn("[PUSH] foreground handler failed", e);
        }
      });

      // Tap handler: queue path for cold-start AND dispatch immediately for warm taps.
      if (!clickHandlerBound) {
        clickHandlerBound = true;
        OneSignal.Notifications.addEventListener("click", (ev) => {
          try {
            const rawData = (ev.notification?.additionalData ?? {}) as Record<string, unknown>;
            const data = rawData as NotifPayload;
            const actionId = ev.result?.actionId;
            const senderId = String(rawData.senderId || rawData.actorId || "");

            if (actionId === "mark_read" && senderId) {
              window.dispatchEvent(new CustomEvent("flick:mark-read", { detail: { senderId } }));
              return;
            }

            const routeFromData =
              typeof rawData.route === "string" && rawData.route.startsWith("/")
                ? rawData.route
                : null;

            const basePath =
              payloadToPath(data) ??
              routeFromData ??
              (ev.notification?.launchURL || ev.result?.url
                ? (() => {
                    try {
                      const rawUrl = ev.notification?.launchURL || ev.result?.url || "/";
                      const u = new URL(rawUrl, "https://itzflick.vercel.app");
                      return u.pathname + u.search + u.hash;
                    } catch {
                      return ev.notification?.launchURL || ev.result?.url || null;
                    }
                  })()
                : null);

            if (basePath) {
              const path =
                actionId === "reply" && !basePath.includes("focusReply=")
                  ? `${basePath}${basePath.includes("?") ? "&" : "?"}focusReply=1`
                  : basePath;
              queuePendingDeepLink(path);
              window.dispatchEvent(new CustomEvent("flick:notification-open", { detail: { path } }));
            }
          } catch (e) {
            console.warn("[PUSH] click handler failed", e);
          }
        });
      }

      OneSignal.User.pushSubscription.addEventListener("change", () => {
        void syncSubscriptionId();
      });

      OneSignal.Notifications.addEventListener("permissionChange", (granted) => {
        if (granted) {
          void OneSignal.User.pushSubscription.optIn().catch(() => {});
        }
        void syncSubscriptionId();
      });

      console.info("[PUSH] OneSignal Capacitor SDK initialized");
      return OneSignal;
    } catch (e) {
      console.warn("[PUSH] OneSignal initialization failed", e);
      return null;
    }
  })();
  return initPromise;
}

/**
 * User-initiated request for Android 13+ notification permission.
 * First-run verification prompt is owned by FlickOneSignalManager's native dialog.
 */
export async function requestPushPermission(): Promise<boolean> {
  const bridge = getNativeBridge();
  if (bridge?.requestOneSignalPermission) {
    try {
      bridge.requestOneSignalPermission();
      await new Promise((r) => window.setTimeout(r, 800));
      const status = readNativeStatus();
      if (status?.permissionGranted) {
        bridge.optInOneSignal?.();
        void syncSubscriptionId();
        return true;
      }
      return false;
    } catch (e) {
      console.warn("[PUSH] native requestPermission failed", e);
    }
  }

  const OneSignal = await initOneSignal();
  if (!OneSignal) return false;
  try {
    const granted = await OneSignal.Notifications.requestPermission(false);
    if (granted) {
      await OneSignal.User.pushSubscription.optIn().catch(() => {});
      void syncSubscriptionId();
    }
    return granted;
  } catch (e) {
    console.warn("[PUSH] requestPermission failed", e);
    return false;
  }
}

/** Associate the device's push subscription with the permanent Supabase user UUID. Idempotent. */
export async function loginPushUser(userId: string) {
  if (!isNativePlatform()) return;
  const OneSignal = await initOneSignal();
  const bridge = getNativeBridge();
  if (!OneSignal && !bridge) return;

  try {
    if (currentExternalId && currentExternalId !== userId) {
      if (bridge?.logoutOneSignal) {
        bridge.logoutOneSignal();
      } else if (OneSignal) {
        await OneSignal.logout();
      }
    }

    if (bridge?.loginOneSignal) {
      bridge.loginOneSignal(userId);
      bridge.optInOneSignal?.();
      bridge.addOneSignalTag?.("platform", "android");
      bridge.addOneSignalTag?.("app", "flick");
    } else if (OneSignal) {
      await OneSignal.login(userId);
      await OneSignal.User.pushSubscription.optIn().catch(() => {});
      await OneSignal.User.addTags({ platform: "android", app: "flick" }).catch(() => {});
    }

    currentExternalId = userId;

    // Sync real server-assigned subscription ID immediately and retry as OneSignal provisions asynchronously.
    await syncSubscriptionId();
    window.setTimeout(() => void syncSubscriptionId(), 4000);
    window.setTimeout(() => void syncSubscriptionId(), 9000);
  } catch (e) {
    console.warn("[PUSH] login failed", e);
  }
}

/** Detach the device from the current user (called on sign-out). */
export async function logoutPushUser() {
  if (!isNativePlatform()) return;
  const OneSignal = await initOneSignal();
  const bridge = getNativeBridge();
  if (!OneSignal && !bridge) return;

  try {
    if (currentExternalId) {
      const nativeStatus = readNativeStatus();
      const subId = isRealSubscriptionId(nativeStatus?.subscriptionId)
        ? nativeStatus!.subscriptionId!
        : await OneSignal?.User.pushSubscription.getIdAsync().catch(() => null);
      if (isRealSubscriptionId(subId)) {
        await Promise.allSettled([
          supabase
            .from("push_subscriptions")
            .delete()
            .eq("user_id", currentExternalId)
            .eq("endpoint", `onesignal:${subId}`),
          // Table is defined in supabase/migrations/20261226000000_news_wire_push_outbox.sql
          (supabase as unknown as { from: (table: string) => any })
            .from("notification_device_registrations")
            .update({
              subscription_status: "logged_out",
              last_active_at: new Date().toISOString(),
            })
            .eq("user_id", currentExternalId)
            .eq("onesignal_subscription_id", subId),
        ]);
      }
    }
    if (bridge?.logoutOneSignal) {
      bridge.logoutOneSignal();
    } else if (OneSignal) {
      await OneSignal.logout();
    }
  } catch (e) {
    console.warn("[PUSH] logout failed", e);
  } finally {
    currentExternalId = null;
  }
}

/** Upsert the current real (non-"local-") OneSignal subscription id into Supabase. */
async function syncSubscriptionId() {
  if (!isNativePlatform() || !currentExternalId) return;
  const bridge = getNativeBridge();
  const nativeStatus = readNativeStatus();
  const OneSignal = !isRealSubscriptionId(nativeStatus?.subscriptionId)
    ? await initOneSignal()
    : null;

  try {
    const rawSubId = isRealSubscriptionId(nativeStatus?.subscriptionId)
      ? nativeStatus!.subscriptionId!
      : await OneSignal?.User.pushSubscription.getIdAsync().catch(() => null);

    // Never persist empty or "local-" pre-registration placeholder IDs.
    if (!isRealSubscriptionId(rawSubId)) return;

    const optedIn =
      nativeStatus && typeof nativeStatus.optedIn === "boolean"
        ? nativeStatus.optedIn && nativeStatus.permissionGranted !== false
        : OneSignal
          ? await OneSignal.User.pushSubscription.getOptedInAsync().catch(() => true)
          : Boolean(bridge ? nativeStatus?.permissionGranted : true);

    const now = new Date().toISOString();
    await Promise.allSettled([
      supabase.from("push_subscriptions").upsert(
        {
          user_id: currentExternalId,
          endpoint: `onesignal:${rawSubId}`,
          p256dh: "onesignal",
          auth: rawSubId,
          user_agent: navigator.userAgent,
          last_seen_at: now,
        },
        { onConflict: "endpoint" },
      ),
      (supabase as unknown as { from: (table: string) => any })
        .from("notification_device_registrations")
        .upsert(
          {
            user_id: currentExternalId,
            onesignal_subscription_id: rawSubId,
            platform: "android",
            permission_status: optedIn ? "granted" : "denied",
            subscription_status: optedIn ? "active" : "unsubscribed",
            user_agent: navigator.userAgent,
            last_registered_at: now,
            last_active_at: now,
          },
          { onConflict: "onesignal_subscription_id" },
        ),
    ]);
  } catch (e) {
    console.warn("[PUSH] syncSubscriptionId failed", e);
  }
}
