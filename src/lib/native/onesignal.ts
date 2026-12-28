// Single-init OneSignal orchestrator for the Capacitor native shell.
// Web preview is a no-op — web push continues to run through src/lib/webPush.ts.
//
// Lifecycle:
//   App launch → Capacitor ready → initOneSignal() (once) → requestPermission
//     → subscription id → optIn() → login(externalUserId) after auth
//     → tap (cold-start OR warm) → queue/dispatch route into React Router
//     → resume → re-verify alias + optIn + subscription sync
//     → sign-out → logout()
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

let initPromise: Promise<OneSignalStatic | null> | null = null;
let currentExternalId: string | null = null;
let clickHandlerBound = false;
let resumeHandlerBound = false;

async function resolveOneSignalPlugin(): Promise<OneSignalStatic | null> {
  try {
    const win = window as unknown as {
      OneSignal?: OneSignalStatic;
      plugins?: { OneSignal?: OneSignalStatic };
    };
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

/** Initialize the OneSignal SDK exactly once. Returns the plugin, or null on web/no-config. */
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

      const OneSignal = await resolveOneSignalPlugin();
      if (!OneSignal) {
        console.warn("[onesignal] native plugin not available on this build");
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
            const senderId = String((data as Record<string, unknown>).senderId || (data as Record<string, unknown>).actorId || "");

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

      if (!resumeHandlerBound) {
        resumeHandlerBound = true;
        window.addEventListener("flick:system-resume", () => {
          try {
            if (currentExternalId) {
              OneSignal.login(currentExternalId);
              OneSignal.User.pushSubscription.optIn?.();
              void syncSubscriptionId();
            }
          } catch {
            /* noop */
          }
        });
      }

      return OneSignal;
    } catch (e) {
      console.warn("[onesignal] initialize failed", e);
      return null;
    }
  })();
  return initPromise;
}

/** Request the OS notification permission and opt the device into push delivery. */
export async function requestPushPermission(): Promise<boolean> {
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
  const OneSignal = await initOneSignal();
  if (!OneSignal) return;
  try {
    if (currentExternalId && currentExternalId !== userId) {
      OneSignal.logout();
    }
    OneSignal.login(userId);
    try {
      OneSignal.User.pushSubscription.optIn?.();
    } catch {
      /* noop */
    }
    currentExternalId = userId;

    // Tag platform for clean debugging/targeting in OneSignal dashboard
    try {
      OneSignal.User.addTag("platform", "android");
      OneSignal.User.addTag("app", "flick");
    } catch {
      /* noop */
    }

    // Defer permission prompt slightly so Home renders smoothly on Android 13+.
    window.setTimeout(() => {
      try {
        void OneSignal.Notifications.requestPermission(false)
          .then((granted) => {
            if (granted) {
              try {
                OneSignal.User.pushSubscription.optIn?.();
              } catch {
                /* noop */
              }
              void syncSubscriptionId();
            }
          })
          .catch(() => {});
      } catch {
        /* noop */
      }
    }, 1500);

    // Sync subscription ID immediately and retry as OneSignal v5 provisions asynchronously
    await syncSubscriptionId();
    window.setTimeout(() => void syncSubscriptionId(), 4000);
    window.setTimeout(() => void syncSubscriptionId(), 9000);
  } catch (e) {
    console.warn("[onesignal] login failed", e);
  }
}

/** Detach the device from the current user (called on sign-out). */
export async function logoutPushUser() {
  const OneSignal = await initOneSignal();
  if (!OneSignal) return;
  try {
    if (currentExternalId) {
      const subId = await OneSignal.User.pushSubscription.getIdAsync().catch(() => null);
      if (subId) {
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
    OneSignal.logout();
  } catch (e) {
    console.warn("[onesignal] logout failed", e);
  } finally {
    currentExternalId = null;
  }
}

/** Upsert the current OneSignal subscription id into `push_subscriptions` and `notification_device_registrations`. */
async function syncSubscriptionId() {
  const OneSignal = await initOneSignal();
  if (!OneSignal || !currentExternalId) return;
  try {
    const subId = await OneSignal.User.pushSubscription.getIdAsync();
    if (!subId) return;
    const optedIn =
      typeof OneSignal.User.pushSubscription.getOptedInAsync === "function"
        ? await OneSignal.User.pushSubscription.getOptedInAsync().catch(() => true)
        : true;
    const now = new Date().toISOString();
    await Promise.allSettled([
      supabase.from("push_subscriptions").upsert(
        {
          user_id: currentExternalId,
          endpoint: `onesignal:${subId}`,
          p256dh: "onesignal",
          auth: subId,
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
            onesignal_subscription_id: subId,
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
