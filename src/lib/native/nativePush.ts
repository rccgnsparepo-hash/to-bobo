// Native Android Push Notifications orchestrator.
// Configures Capacitor PushNotifications, Android channels, and LocalNotifications for the APK.
import { isNativePlatform } from "./platform";
import { ensureNotificationChannels } from "./channels";
import { supabase } from "@/integrations/supabase/client";
import { triggerNotchNotification } from "@/lib/notchNotification";

let pushInitialized = false;
let activeNativeUserId: string | null = null;
let cachedFcmToken: string | null = null;

async function persistFcmToken(userId: string, token: string) {
  try {
    await (supabase as any)
      .from("profiles")
      .update({ fcm_token: token })
      .eq("id", userId);
  } catch {
    /* optional column */
  }
  try {
    await supabase.from("push_subscriptions").upsert(
      {
        user_id: userId,
        endpoint: `fcm-android:${token}`,
        p256dh: "fcm",
        auth: "fcm",
        user_agent: navigator.userAgent,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );
  } catch {
    /* optional table sync */
  }
}

function hasNativeFirebase(): boolean {
  try {
    const win = globalThis as unknown as { FlickAndroid?: { hasFirebase?: () => boolean } };
    return win.FlickAndroid?.hasFirebase?.() === true;
  } catch {
    return false;
  }
}

export async function setupNativeAndroidPush(userId?: string) {
  if (!isNativePlatform()) return;
  activeNativeUserId = userId || null;

  // If already initialized and user switched accounts, just bind the cached token to the new user
  if (pushInitialized) {
    if (userId && cachedFcmToken) {
      await persistFcmToken(userId, cachedFcmToken);
    }
    return;
  }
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

    // 3. Local notification tap routing (always safe without Firebase)
    try {
      await LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
        const data = action.notification.extra as Record<string, unknown> | undefined;
        const targetUrl = (data?.url || data?.deepLink) as string | undefined;
        if (targetUrl) {
          window.dispatchEvent(
            new CustomEvent("flick:push-navigate", { detail: { url: targetUrl, data } })
          );
        }
      });
    } catch {
      /* noop */
    }

    // 4. Only register Capacitor FCM PushNotifications when google-services.json initialized Firebase.
    // Calling PushNotifications.register() without FirebaseApp throws an uncaught native
    // IllegalStateException on Android that immediately closes the APK after granting permission.
    if (!hasNativeFirebase()) {
      console.info("[NativePush] Firebase not configured in APK — using OneSignal + LocalNotifications safely.");
      return;
    }

    const { PushNotifications } = await import("@capacitor/push-notifications");

    const permStatus = await PushNotifications.requestPermissions();
    if (permStatus.receive === "granted") {
      await PushNotifications.register();
    }

    // 5. Handle device FCM token registration
    await PushNotifications.addListener("registration", async (token) => {
      cachedFcmToken = token.value;
      if (activeNativeUserId) {
        await persistFcmToken(activeNativeUserId, token.value);
      }
    });

    await PushNotifications.addListener("registrationError", (err) => {
      console.warn("[NativePush] Registration error:", err.error);
    });

    // 4. Foreground push handling — block self-actions and typing
    await PushNotifications.addListener("pushNotificationReceived", async (notification) => {
      const data = (notification.data || {}) as Record<string, unknown>;
      const senderId = String(data.senderId || data.actorId || "");
      if (activeNativeUserId && senderId && senderId === activeNativeUserId) {
        return;
      }
      if (
        data.kind === "typing" ||
        notification.title?.toLowerCase().includes("is typing") ||
        notification.body?.toLowerCase().includes("is typing")
      ) {
        return;
      }

      const targetUrl = String(data.url || data.deepLink || "/");
      const kind = (data.kind as string) || "message";
      const channelId =
        kind === "message"
          ? "messages"
          : kind === "like" || kind === "reaction"
            ? "likes"
            : kind === "story"
              ? "stories"
              : "posts";

      triggerNotchNotification({
        kind: (kind === "reaction" ? "like" : kind === "follow" ? "system" : kind) as never,
        title: notification.title || "Flick",
        message: notification.body || "",
        url: targetUrl,
        actor: senderId ? { id: senderId } : undefined,
      });

      try {
        await LocalNotifications.schedule({
          notifications: [
            {
              title: notification.title || "Flick",
              body: notification.body || "",
              id: Math.floor(Math.random() * 1000000),
              schedule: { at: new Date(Date.now() + 80) },
              channelId,
              smallIcon: "ic_launcher",
              extra: { ...data, url: targetUrl },
            },
          ],
        });
      } catch (e) {
        console.warn("[NativePush] LocalNotification schedule error:", e);
      }
    });

    // 5. Handle push notification tap routing
    await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const data = action.notification.data as Record<string, unknown> | undefined;
      const targetUrl = (data?.url || data?.deepLink || data?.route) as string | undefined;
      if (targetUrl) {
        window.dispatchEvent(
          new CustomEvent("flick:push-navigate", { detail: { url: targetUrl, data } })
        );
      }
    });
  } catch (err) {
    console.warn("[NativePush] initialization skipped or unsupported:", err);
  }
}
