// Single-init OneSignal orchestrator for the Capacitor native shell.
// Web preview is a no-op — web push continues to run through src/lib/webPush.ts.
//
// Native Android initializes OneSignal directly in FlickApplication.onCreate()
// through FlickOneSignalManager and exposes window.FlickAndroid.* bridge methods.
// This module prefers the direct native bridge (immune to Cordova JS shim timing),
// still binds Cordova click/foreground listeners when present, refuses to sync
// "local-" placeholder IDs, and avoids competing permission prompts at launch.
import { isNativePlatform } from "./platform";
import { ensureNotificationChannels } from "./channels";
import { ONESIGNAL_APP_ID } from "@/config/onesignal";
import { supabase } from "@/integrations/supabase/client";
import { payloadToPath, queuePendingDeepLink, type NotifPayload } from "./deepLink";

type OneSignalStatic = {
  initialize: (appId: string) => void;
  Notifications: {
    requestPermission: (fallbackToSettings: boolean) => Promise<boolean>;
    addEventListener: (
      event: "click" | "foregroundWillDisplay" | "permissionChange",
      cb: (ev: unknown) => void,
    ) => void;
  };
  User: {
    pushSubscription: {
      getIdAsync: () => Promise<string | null | undefined>;
      getOptedInAsync?: () => Promise<boolean>;
      optIn?: () => void;
      addEventListener: (event: "change", cb: (ev: unknown) => void) => void;
    };
    addTag: (key: string, value: string) => void;
    removeTag: (key: string) => void;
  };
  login: (externalId: string) => void;
  logout: () => void;
};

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

let initPromise: Promise<OneSignalStatic | null> | null = null;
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

async function resolveOneSignalPlugin(): Promise<OneSignalStatic | null> {
  try {
    const win = window as unknown as {
      OneSignal?: OneSignalStatic;
      plugins?: { OneSignal?: OneSignalStatic };
      cordova?: { exec?: unknown };
    };
    // onesignal-cordova-plugin relies on window.cordova.exec; skip silently if absent.
    if (typeof win.cordova?.exec !== "function") {
      return null;
    }
    if (typeof win.plugins?.OneSignal?.initialize === "function") return win.plugins.OneSignal;
    if (typeof win.OneSignal?.initialize === "function") return win.OneSignal;

    const mod = (await import("onesignal-cordova-plugin")) as unknown as {
      default?: Partial<OneSignalStatic>;
    } & Partial<OneSignalStatic>;
    const candidate = mod?.default ?? mod;
    if (typeof candidate?.initialize === "function") return candidate as OneSignalStatic;
  } catch (e) {
    console.warn("[onesignal] plugin resolution failed", e);
  }
  return null;
}

/** Initialize OneSignal listeners once. Native Android already initialized in FlickApplication. */
export function initOneSignal(): Promise<OneSignalStatic | null> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!isNativePlatform()) return null;
    if (!ONESIGNAL_APP_ID) {
      console.warn("[onesignal] ONESIGNAL_APP_ID not configured — see src/config/onesignal.ts");
      return null;
    }

    try {
      await ensureNotificationChannels();
      bindNativeEventListeners();

      const OneSignal = await resolveOneSignalPlugin();
      if (!OneSignal) {
        // Not fatal when FlickAndroid native bridge is present — FlickApplication already initialized SDK.
        if (!getNativeBridge()) {
          console.warn("[onesignal] neither native bridge nor Cordova plugin is available on this build");
        }
        return null;
      }

      OneSignal.initialize(ONESIGNAL_APP_ID);

      // Foreground: suppress duplicate OS toast when active — realtimeNotifications renders Notch banner.
      // Still broadcast refresh hints so badges & inbox update immediately.
      OneSignal.Notifications.addEventListener("foregroundWillDisplay", (raw) => {
        try {
          const ev = raw as {
            notification?: { title?: string; body?: string; additionalData?: NotifPayload };
            preventDefault?: () => void;
          };
          const isVisible =
            typeof document !== "undefined" &&
            document.visibilityState === "visible" &&
            document.hasFocus();
          if (isVisible) {
            ev?.preventDefault?.();
          }
          const n = ev?.notification;
          window.dispatchEvent(
            new CustomEvent("flick:notification-received", { detail: n?.additionalData ?? {} }),
          );
          window.dispatchEvent(new Event("flick:notifications-updated"));
        } catch (e) {
          console.warn("[onesignal] foreground handler failed", e);
        }
      });

      // Tap handler: queue path for cold-start AND dispatch immediately for warm taps.
      if (!clickHandlerBound) {
        clickHandlerBound = true;
        OneSignal.Notifications.addEventListener("click", (raw) => {
          try {
            const ev = raw as {
              notification?: { additionalData?: NotifPayload; launchURL?: string };
              result?: { actionId?: string; url?: string };
            };
            const data = ev?.notification?.additionalData ?? {};
            const actionId = ev?.result?.actionId;
            const senderId = String(
              (data as Record<string, unknown>).senderId ||
                (data as Record<string, unknown>).actorId ||
                "",
            );

            if (actionId === "mark_read" && senderId) {
              window.dispatchEvent(new CustomEvent("flick:mark-read", { detail: { senderId } }));
              return;
            }

            const basePath =
              payloadToPath(data) ??
              (ev?.notification?.launchURL || ev?.result?.url
                ? (() => {
                    try {
                      const rawUrl = ev?.notification?.launchURL || ev?.result?.url || "/";
                      const u = new URL(rawUrl, "https://itzflick.vercel.app");
                      return u.pathname + u.search + u.hash;
                    } catch {
                      return ev?.notification?.launchURL || ev?.result?.url || null;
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
            console.warn("[onesignal] click handler failed", e);
          }
        });
      }

      // Persist subscription id changes back to Supabase for server-side targeting.
      OneSignal.User.pushSubscription.addEventListener("change", () => {
        void syncSubscriptionId();
      });

      OneSignal.Notifications.addEventListener("permissionChange", () => {
        try {
          OneSignal.User.pushSubscription.optIn?.();
        } catch {
          /* noop */
        }
        void syncSubscriptionId();
      });

      return OneSignal;
    } catch (e) {
      console.warn("[onesignal] initialize failed", e);
      return null;
    }
  })();
  return initPromise;
}

/**
 * User-initiated request for the OS notification permission.
 * Initial first-run prompt is driven by FlickOneSignalManager's verification dialog.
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
      console.warn("[onesignal] native requestPermission failed", e);
    }
  }

  const OneSignal = await initOneSignal();
  if (!OneSignal) return false;
  try {
    const granted = await OneSignal.Notifications.requestPermission(true);
    if (granted) {
      try {
        OneSignal.User.pushSubscription.optIn?.();
      } catch {
        /* noop */
      }
      void syncSubscriptionId();
    }
    return granted;
  } catch (e) {
    console.warn("[onesignal] requestPermission failed", e);
    return false;
  }
}

/** Associate the device's push subscription with an authenticated user. Idempotent. */
export async function loginPushUser(userId: string) {
  if (!isNativePlatform()) return;
  const OneSignal = await initOneSignal();
  const bridge = getNativeBridge();
  if (!OneSignal && !bridge) return;

  try {
    if (currentExternalId && currentExternalId !== userId) {
      if (bridge?.logoutOneSignal) {
        bridge.logoutOneSignal();
      } else {
        OneSignal?.logout();
      }
    }

    if (bridge?.loginOneSignal) {
      bridge.loginOneSignal(userId);
      bridge.optInOneSignal?.();
      bridge.addOneSignalTag?.("platform", "android");
      bridge.addOneSignalTag?.("app", "flick");
    } else if (OneSignal) {
      OneSignal.login(userId);
      try {
        OneSignal.User.pushSubscription.optIn?.();
      } catch {
        /* noop */
      }
      try {
        OneSignal.User.addTag("platform", "android");
        OneSignal.User.addTag("app", "flick");
      } catch {
        /* noop */
      }
    }

    currentExternalId = userId;

    // Sync real server-assigned subscription ID immediately and retry as OneSignal provisions asynchronously.
    // Do NOT fire a competing requestPermission() timer here — FlickOneSignalManager's verification
    // dialog handles the clean first-run prompt once a real (non-"local-") subscription ID is assigned.
    await syncSubscriptionId();
    window.setTimeout(() => void syncSubscriptionId(), 4000);
    window.setTimeout(() => void syncSubscriptionId(), 9000);
  } catch (e) {
    console.warn("[onesignal] login failed", e);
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
    } else {
      OneSignal?.logout();
    }
  } catch (e) {
    console.warn("[onesignal] logout failed", e);
  } finally {
    currentExternalId = null;
  }
}

/** Upsert the current real (non-"local-") OneSignal subscription id into Supabase. */
async function syncSubscriptionId() {
  if (!isNativePlatform() || !currentExternalId) return;
  const bridge = getNativeBridge();
  const nativeStatus = readNativeStatus();
  const OneSignal = !isRealSubscriptionId(nativeStatus?.subscriptionId) ? await initOneSignal() : null;

  try {
    const rawSubId = isRealSubscriptionId(nativeStatus?.subscriptionId)
      ? nativeStatus!.subscriptionId!
      : await OneSignal?.User.pushSubscription.getIdAsync().catch(() => null);

    // Never persist empty or "local-" pre-registration placeholder IDs.
    if (!isRealSubscriptionId(rawSubId)) return;

    const optedIn =
      nativeStatus && typeof nativeStatus.optedIn === "boolean"
        ? nativeStatus.optedIn && nativeStatus.permissionGranted !== false
        : typeof OneSignal?.User.pushSubscription.getOptedInAsync === "function"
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
    console.warn("[onesignal] syncSubscriptionId failed", e);
  }
}
