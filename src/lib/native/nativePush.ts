// Native Android Push Notifications orchestrator.
// OneSignal is the single remote push provider on Android APK.
// This module only registers Android notification channels and LocalNotifications quick-reply actions.
import { isNativePlatform } from "./platform";
import { ensureNotificationChannels } from "./channels";

let pushInitialized = false;

export async function setupNativeAndroidPush(_userId?: string) {
  if (!isNativePlatform()) return;
  if (pushInitialized) return;
  pushInitialized = true;

  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");

    // 1. Ensure high priority Android notification channels
    await ensureNotificationChannels();

    // 2. Request LocalNotifications permission (safe on Android 13+, no Firebase dependency)
    try {
      await LocalNotifications.requestPermissions();
    } catch {
      /* noop */
    }

    // 3. Local notification tap + lock-screen quick reply routing (always safe without Firebase)
    try {
      await LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
        const data = action.notification.extra as Record<string, unknown> | undefined;
        const targetUrl = (data?.url || data?.deepLink) as string | undefined;
        const senderIdFromUrl =
          typeof targetUrl === "string" && targetUrl.startsWith("/messages/")
            ? targetUrl.split("/")[2]?.split("?")[0] || ""
            : "";
        const recipientId = String(data?.senderId || data?.actorId || senderIdFromUrl || "");

        if (action.actionId === "reply" && action.inputValue?.trim() && recipientId) {
          window.dispatchEvent(
            new CustomEvent("flick:quick-reply", {
              detail: { recipientId, replyText: action.inputValue.trim(), url: targetUrl },
            })
          );
          return;
        }
        if (action.actionId === "mark_read" && recipientId) {
          window.dispatchEvent(
            new CustomEvent("flick:mark-read", { detail: { senderId: recipientId } })
          );
          return;
        }
        if (targetUrl) {
          window.dispatchEvent(
            new CustomEvent("flick:push-navigate", { detail: { url: targetUrl, data } })
          );
        }
      });
    } catch {
      /* noop */
    }

    console.info("[NativePush] Android channels & quick-reply actions ready (remote push via OneSignal).");
  } catch (err) {
    console.warn("[NativePush] initialization skipped or unsupported:", err);
  }
}
