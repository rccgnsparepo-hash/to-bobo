import { getAppOrigin } from "@/lib/appLinks";

export type LiveNotificationEvent = "start" | "update" | "end";

/** Known registered keys in FlickNotificationServiceExtension KEY_MAP (custom keys also supported). */
export type LiveNotificationKey = "progress" | "upload" | "broadcast" | "delivery" | "match" | string;

export type LiveNotificationInput = {
  /** Maps to a stable Android notification ID inside FlickNotificationServiceExtension. */
  key: LiveNotificationKey;
  /** Lifecycle phase: start (create & clear dismissal), update (replace in place), end (cancel). */
  event: LiveNotificationEvent;
  /** Target user IDs (OneSignal external_id). */
  recipients: string[];
  /** Static attributes (always resend on update too — extension keeps no state between pushes). */
  title: string;
  body?: string;
  /** Unique collapse_id per Live Update instance so offline devices only receive the newest state. */
  collapseId?: string;
  /** Short status-bar chip label on Android 16+ (recommended <= 7 chars, e.g. "72%", "LIVE"). */
  shortCriticalText?: string;
  /** Current progress (0..maxProgress). Triggers Android 16 ProgressStyle when provided. */
  currentProgress?: number;
  /** Maximum progress value (defaults to 100). */
  maxProgress?: number;
  /** Deep-link route opened when the user taps the live card. */
  route?: string;
  /** Optional TTL in seconds (backend defaults to 120s for update, default for end). */
  ttl?: number;
};

export type LiveNotificationResult = {
  ok: boolean;
  status: string;
  dispatched: boolean;
  error?: string;
};

function getNotifyEndpoint(): string {
  const override = (
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_NOTIFY_API_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");
  if (override) {
    return override.endsWith("/api/notify") ? override : `${override}/api/notify`;
  }
  return `${getAppOrigin()}/api/notify`;
}

/**
 * Send a structured Android Live Update notification via Flick's /api/notify -> OneSignal REST API
 * -> FCM -> FlickNotificationServiceExtension pipeline using the official `data.live_notification` schema.
 */
export async function sendLiveNotification(
  input: LiveNotificationInput,
): Promise<LiveNotificationResult> {
  const key = input.key.trim();
  const recipients = Array.from(new Set(input.recipients.map((id) => id.trim()).filter(Boolean)));
  if (!key || recipients.length === 0) {
    return { ok: false, status: "INVALID_INPUT", dispatched: false, error: "Missing key or recipients." };
  }

  const eventAttributes: Record<string, unknown> = {
    title: input.title,
    ...(input.body ? { body: input.body } : {}),
    ...(input.route ? { route: input.route } : {}),
    ...(input.shortCriticalText ? { short_critical_text: input.shortCriticalText } : {}),
  };

  const eventUpdates: Record<string, unknown> = {
    ...(typeof input.currentProgress === "number"
      ? { current_progress: Math.round(input.currentProgress) }
      : {}),
    ...(typeof input.maxProgress === "number"
      ? { max_progress: Math.max(1, Math.round(input.maxProgress)) }
      : {}),
    ...(input.body ? { body: input.body } : {}),
    ...(input.shortCriticalText ? { short_critical_text: input.shortCriticalText } : {}),
  };

  try {
    const res = await fetch(getNotifyEndpoint(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "live_update",
        title: input.title,
        message: input.body || (input.event === "end" ? "Finished" : "Updating…"),
        url: input.route ?? "/",
        recipients,
        data: {
          collapse_id: input.collapseId || `live-${key}`,
          ...(typeof input.ttl === "number" ? { ttl: input.ttl } : {}),
          live_notification: {
            key,
            event: input.event,
            ...(input.event !== "end"
              ? {
                  event_attributes: eventAttributes,
                  event_updates: eventUpdates,
                }
              : {}),
          },
        },
      }),
    });

    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: string;
      dispatched?: boolean;
      error?: string;
    } | null;

    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        status: json?.status || "FAILED",
        dispatched: false,
        error: json?.error || `HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      status: json?.status || "ACCEPTED",
      dispatched: Boolean(json?.dispatched),
    };
  } catch (err) {
    return {
      ok: false,
      status: "NETWORK_ERROR",
      dispatched: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

export const startLiveNotification = (input: Omit<LiveNotificationInput, "event">) =>
  sendLiveNotification({ ...input, event: "start" });

export const updateLiveNotification = (input: Omit<LiveNotificationInput, "event">) =>
  sendLiveNotification({ ...input, event: "update" });

export const endLiveNotification = (input: Omit<LiveNotificationInput, "event">) =>
  sendLiveNotification({ ...input, event: "end" });

/** Opens Android 16's Promoted Live Updates permission screen (or notification settings fallback). */
export function openNativeLiveUpdateSettings(): boolean {
  try {
    const win = globalThis as unknown as {
      FlickAndroid?: { openLiveUpdateSettings?: () => void };
    };
    if (win.FlickAndroid?.openLiveUpdateSettings) {
      win.FlickAndroid.openLiveUpdateSettings();
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}
