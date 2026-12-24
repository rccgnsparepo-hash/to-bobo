// Handles native app lifecycle events tied to notifications:
// - Cold-start deep links via `App.getLaunchUrl()` and `consumePendingDeepLink()`
// - Warm deep links via `App.appUrlOpen` (flick://...)
// - Resume catch-up event when returning from minimized/background state
// - Router bridge: listens for "flick:notification-open" and navigates once.
import { isNativePlatform } from "./platform";
import { consumePendingDeepLink, navigateOnce, normalizePath } from "./deepLink";
import type { NavigateFunction } from "react-router-dom";

let bound = false;
export function bindNotificationRouter(nav: NavigateFunction) {
  // Drain any push tap that arrived during cold start before React Router mounted
  const queued = consumePendingDeepLink();
  if (queued) {
    window.setTimeout(() => navigateOnce(nav, queued), 50);
  }

  const handler = (e: Event) => {
    const detail = (e as CustomEvent<{ path: string }>).detail;
    if (detail?.path) {
      // Clear pending copy so we never double-route later
      consumePendingDeepLink();
      navigateOnce(nav, detail.path);
    }
  };
  window.addEventListener("flick:notification-open", handler);

  if (!bound && isNativePlatform()) {
    bound = true;
    void (async () => {
      try {
        const { App } = await import("@capacitor/app");

        // Handle cold-start OS intent launch URL (e.g. flick://messages/abc)
        try {
          const launch = await App.getLaunchUrl();
          if (launch?.url) {
            navigateOnce(nav, normalizePath(launch.url));
          }
        } catch {
          /* noop */
        }

        App.addListener("appUrlOpen", (ev: { url: string }) => {
          if (!ev?.url) return;
          navigateOnce(nav, normalizePath(ev.url));
        });

        App.addListener("appStateChange", (state: { isActive: boolean }) => {
          if (state?.isActive) {
            window.dispatchEvent(new Event("flick:system-resume"));
            window.dispatchEvent(new Event("flick:notifications-updated"));
          }
        });
      } catch (e) {
        console.warn("[appLifecycle] appUrlOpen unavailable", e);
      }
    })();
  }

  return () => window.removeEventListener("flick:notification-open", handler);
}
