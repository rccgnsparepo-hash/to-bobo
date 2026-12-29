// OneSignal Web Push — the single push provider for browser + installed PWA.
// Backend sends via OneSignal REST using external_id = user id (zero Supabase push tables).
// This module only initializes the SDK, prompts, and links external_id.

import { ONESIGNAL_APP_ID } from "@/config/onesignal";

let initPromise: Promise<boolean> | null = null;

const inIframe = () => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};
const isPreviewHost = () => {
  const h = location.hostname;
  return (
    h.startsWith("id-preview--") ||
    h.startsWith("preview--") ||
    h === "lovableproject.com" ||
    h.endsWith(".lovableproject.com") ||
    h.endsWith(".lovableproject-dev.com") ||
    h.endsWith(".beta.lovable.dev")
  );
};
const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  typeof Notification !== "undefined";

/** Returns true if OneSignal is initialised and ready to talk to. */
export function initWebPush(): Promise<boolean> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (!supported() || inIframe()) return false;
    if (!ONESIGNAL_APP_ID || ONESIGNAL_APP_ID.length < 10) return false;
    try {
      const OneSignal = (await import("react-onesignal")).default;
      await OneSignal.init({
        appId: ONESIGNAL_APP_ID,
        allowLocalhostAsSecureOrigin: true,
        // Isolated scope so Workbox /sw.js at "/" never overwrites OneSignal's worker.
        serviceWorkerPath: "push/onesignal/OneSignalSDKWorker.js",
        serviceWorkerParam: { scope: "/push/onesignal/" },
      });
      // Foreground: let notification show even when tab is focused.
      OneSignal.Notifications.addEventListener("foregroundWillDisplay", (ev: unknown) => {
        try {
          window.dispatchEvent(new CustomEvent("flick:push-received", { detail: ev }));
        } catch {
          /* noop */
        }
      });
      // Click routing — forward to the AppShell router.
      OneSignal.Notifications.addEventListener("click", (ev: unknown) => {
        const e = ev as { notification?: { additionalData?: unknown }; result?: { url?: string } };
        const url = e.result?.url;
        const data = (e.notification?.additionalData ?? {}) as Record<string, unknown>;
        window.dispatchEvent(new CustomEvent("flick:push-navigate", { detail: { url, data } }));
      });
      return true;
    } catch (e) {
      console.warn("[onesignal-web] init failed", e);
      return false;
    }
  })();
  return initPromise;
}

export async function requestWebPushPermission(): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;

  let granted = false;
  try {
    const perm = await Notification.requestPermission();
    granted = perm === "granted";
    if (granted) {
      localStorage.setItem("flick:push-enabled", "true");
    }
  } catch (err) {
    console.warn("[webPush] Notification.requestPermission error:", err);
  }

  try {
    const ok = await initWebPush();
    if (ok) {
      const OneSignal = (await import("react-onesignal")).default;
      await OneSignal.Notifications.requestPermission();
      try {
        await OneSignal.User?.PushSubscription?.optIn();
      } catch {}
    }
  } catch (e) {
    console.warn("[onesignal-web] requestPermission best-effort note:", e);
  }

  return granted || Notification.permission === "granted";
}

let currentWebUserId: string | null = null;

/** Bind the current signed-in user to their OneSignal record (managed directly by OneSignal). */
export async function linkWebPushUser(userId: string) {
  const ok = await initWebPush();
  if (!ok || !userId) return;
  try {
    const OneSignal = (await import("react-onesignal")).default;
    if (currentWebUserId && currentWebUserId !== userId) {
      await unlinkWebPushUser();
    }
    await OneSignal.login(userId);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        await OneSignal.User?.PushSubscription?.optIn();
      } catch {
        /* best effort */
      }
    }
    currentWebUserId = userId;
  } catch (e) {
    console.warn("[onesignal-web] login failed", e);
  }
}

export async function unlinkWebPushUser() {
  try {
    const OneSignal = (await import("react-onesignal")).default;
    await OneSignal.logout();
  } catch {
    /* noop */
  } finally {
    currentWebUserId = null;
  }
}
