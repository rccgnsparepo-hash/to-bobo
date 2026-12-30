import { supabase } from "@/integrations/supabase/client";
import { triggerNotchNotification, type NotchNotificationItem } from "@/lib/notchNotification";
import { isNotificationCategoryEnabled, readAppPrefs } from "@/lib/appPrefs";
import { sendSmartNativeNotification } from "@/lib/notifications/smartPush";
import { isPeerMuted } from "@/lib/notifications/muteStore";
import { isPushCategoryEnabled } from "@/lib/notifications/pushPolicy";
import { getAppOrigin } from "@/lib/appLinks";
import { isNativePlatform } from "@/lib/native/platform";

export type NotifyKind =
  | "post"
  | "news"
  | "message"
  | "group_message"
  | "story"
  | "comment"
  | "reply"
  | "like"
  | "mention"
  | "typing"
  | "typing_start"
  | "typing_stop"
  | "typing_sent"
  | "news_video"
  | "breaking_news"
  | "creator_video"
  | "reaction"
  | "follow"
  | "call"
  | "call_invite"
  | "call_cancel"
  | "call_end"
  | "call_missed"
  | "call_answered"
  | "verification"
  | "system"
  | "other";

export type NotifyInput = {
  kind: NotifyKind;
  title?: string;
  message?: string;
  url?: string;
  actor?: { id?: string; handle?: string | null; display_name?: string | null; avatar_url?: string | null } | null;
  data?: Record<string, unknown>;
  /** Specific recipients to target. Empty/undefined = broadcast (news/system only, requires server secret). */
  recipients?: string[];
  /** Optional stable dedupe id so the same logical event won't fire twice. */
  dedupe_id?: string | null;
};

/* ---------- Active user cache (synced from AppShell — zero Supabase auth round-trip in notify()) ---------- */

let activeNotifyUserId: string | null = null;

/** Keep the currently signed-in user id cached locally so notify() never stalls on auth.getUser(). */
export function setNotifyActiveUserId(userId: string | null) {
  activeNotifyUserId = userId && userId.trim() ? userId.trim() : null;
}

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

/* ---------- Offline queue: notifications never get silently dropped ---------- */

const QUEUE_KEY = "flick:notify-queue";
const MAX_DM_QUEUE_AGE_MS = 72 * 60 * 60 * 1000; // 72h for pending DMs
const MAX_OTHER_QUEUE_AGE_MS = 48 * 60 * 60 * 1000; // 48h for other alerts

type QueuedNotifyItem = NotifyInput & { queuedAt?: number };

const readQueue = (): QueuedNotifyItem[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as QueuedNotifyItem[];
    if (!Array.isArray(raw)) return [];
    const now = Date.now();
    return raw.filter((item) => {
      if (!item || typeof item !== "object") return false;
      const age = item.queuedAt ? now - item.queuedAt : 0;
      const maxAge =
        item.kind === "message" || item.kind === "group_message"
          ? MAX_DM_QUEUE_AGE_MS
          : MAX_OTHER_QUEUE_AGE_MS;
      return age <= maxAge;
    });
  } catch {
    return [];
  }
};
const writeQueue = (q: QueuedNotifyItem[]) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-60)));
  } catch {
    /* noop */
  }
};

let queueRetryTimer: number | null = null;
let queueRetryAttempt = 0;

function scheduleQueueRetry() {
  if (typeof window === "undefined" || queueRetryTimer !== null) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const delay = Math.min(3_000 * 2 ** queueRetryAttempt, 60_000);
  queueRetryAttempt = Math.min(queueRetryAttempt + 1, 5);
  queueRetryTimer = window.setTimeout(() => {
    queueRetryTimer = null;
    void flushNotifyQueue();
  }, delay);
}

const enqueue = (input: NotifyInput) => {
  const existing = readQueue();
  // Deduplicate queued items by dedupe_id so retries never stack duplicates
  if (input.dedupe_id && existing.some((q) => q.dedupe_id === input.dedupe_id)) {
    return;
  }
  writeQueue([...existing, { ...input, queuedAt: Date.now() }]);
  scheduleQueueRetry();
};

let flushing = false;
/** Drain queued notifications (called on reconnect, resume, WorkManager hint, and backoff). */
export async function flushNotifyQueue() {
  if (flushing || (typeof navigator !== "undefined" && !navigator.onLine)) return;
  flushing = true;
  try {
    const queue = readQueue();
    if (!queue.length) {
      queueRetryAttempt = 0;
      return;
    }
    writeQueue([]);
    const failed: QueuedNotifyItem[] = [];
    for (const item of queue) {
      const ok = await send(item, 2);
      if (!ok) failed.push(item);
    }
    if (failed.length) {
      writeQueue([...failed, ...readQueue()]);
      scheduleQueueRetry();
    } else {
      queueRetryAttempt = 0;
      if (queueRetryTimer !== null && typeof window !== "undefined") {
        window.clearTimeout(queueRetryTimer);
        queueRetryTimer = null;
      }
    }
  } finally {
    flushing = false;
  }
}

if (typeof window !== "undefined") {
  const flushOnReady = () => {
    queueRetryAttempt = 0;
    void flushNotifyQueue();
  };
  window.addEventListener("online", flushOnReady);
  window.addEventListener("flick:connectivity-restored", (e: Event) => {
    if ((e as CustomEvent<{ connected?: boolean }>).detail?.connected !== false) {
      flushOnReady();
    }
  });
  window.addEventListener("flick:native-sync-request", flushOnReady);
  window.addEventListener("flick:system-resume", flushOnReady);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") flushOnReady();
  });
}

const PRIVATE_MESSAGE_NOTIFY_KINDS = new Set<string>(["message", "group_message"]);

function scrubRemoteData(data: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!data || typeof data !== "object") return {};
  const blocked = new Set([
    "content",
    "body",
    "text",
    "message",
    "media_url",
    "file_url",
    "attachment",
    "attachments",
    "reply_snippet",
    "token",
    "access_token",
    "refresh_token",
    "password",
    "secret",
    "sdp",
    "ice",
  ]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (blocked.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/** Dispatch directly to Flick's standalone /api/notify backend -> OneSignal REST API -> FCM. */
async function send(input: NotifyInput, attempts = 3): Promise<boolean> {
  const endpoint = getNotifyEndpoint();
  const origin = getAppOrigin();
  const isPrivateDm = PRIVATE_MESSAGE_NOTIFY_KINDS.has(input.kind);
  const showSenderName = readAppPrefs().showMessagePreviewInPush === true;
  const cleanData = scrubRemoteData(input.data);
  const isCameraFlick = cleanData.is_camera_flick === true;
  const isGroupMessage = input.kind === "group_message";
  const isTypingEvent =
    input.kind === "typing" ||
    input.kind === "typing_start" ||
    input.kind === "typing_stop" ||
    input.kind === "typing_sent";
  const actorLabel =
    input.actor?.display_name?.trim() ||
    (input.actor?.handle ? `@${input.actor.handle.replace(/^@+/, "")}` : "") ||
    "Someone";
  const typingTitle =
    input.kind === "typing_stop"
      ? `${actorLabel} was typing but didn't send a message`
      : input.kind === "typing_sent"
        ? `${actorLabel} sent you a message`
        : `${actorLabel} is typing…`;
  const payload = {
    ...input,
    // STRICT PRIVACY: never transmit private DM bodies, attachments, or typing drafts to the push gateway.
    title: isTypingEvent
      ? typingTitle
      : isPrivateDm
        ? isGroupMessage
          ? "New group message"
          : showSenderName && input.actor?.display_name
            ? `New message from ${input.actor.display_name}`
            : isCameraFlick
              ? "New Flick"
              : "New message"
        : input.title,
    message: isTypingEvent
      ? input.kind === "typing_sent"
        ? "Tap to read your message"
        : "Tap to open chat"
      : isPrivateDm
        ? isGroupMessage
          ? "You have a new group message on Flick."
          : isCameraFlick
            ? "You have a new Flick."
            : "You have a new message on Flick."
        : input.message,
    recipients: input.recipients ?? [],
    data: {
      ...cleanData,
      ...(isPrivateDm ? { show_sender_name: showSenderName } : {}),
      app_origin: origin,
    },
  };

  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = (await res.json()) as Record<string, unknown>;
      } catch {
        parsed = null;
      }

      if (res.ok && parsed?.ok !== false) {
        if (
          parsed?.status === "NO_SUBSCRIBERS" ||
          parsed?.provider_errors ||
          parsed?.provider_recipients === 0
        ) {
          console.warn("[notify] OneSignal delivery warning", {
            endpoint,
            kind: input.kind,
            status: parsed?.status ?? null,
            provider_recipients: parsed?.provider_recipients ?? null,
            provider_errors: parsed?.provider_errors ?? null,
            targeted_count: parsed?.targeted_count ?? null,
          });
        }
        return true;
      }

      console.warn("[notify] dispatch failed", {
        endpoint,
        kind: input.kind,
        status: res.status,
        error: parsed?.error ?? null,
        provider_status: parsed?.provider_status ?? null,
        provider_errors: parsed?.provider_errors ?? null,
        attempt: i + 1,
      });

      // Do not retry non-transient client/config errors (4xx except 429, or 503 missing key)
      if (res.status === 503 || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return false;
      }
    } catch (err) {
      console.warn("[notify] dispatch network error", {
        endpoint,
        kind: input.kind,
        attempt: i + 1,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
  }
  return false;
}

/** Best-effort helper to avoid creating duplicate inbox rows when dedupe_id is present. */
async function insertInboxRowsIfNeeded(rows: any[]) {
  if (!rows.length) return;
  try {
    const dedupeIds = rows.map((r) => (r.data && (r.data as any).dedupe_id) || null).filter(Boolean);
    if (dedupeIds.length === 0) {
      await supabase.from("notifications").insert(rows);
      return;
    }

    const toInsert: any[] = [];
    for (const r of rows) {
      const dedupe = r.data?.dedupe_id ?? null;
      if (!dedupe) {
        toInsert.push(r);
        continue;
      }
      const { data } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", r.user_id)
        .filter("data->>dedupe_id", "eq", String(dedupe));
      if (!data || data.length === 0) toInsert.push(r);
    }
    if (toInsert.length) await supabase.from("notifications").insert(toInsert);
  } catch (e) {
    console.warn("[notify] inbox insert check failed, falling back to insert", e);
    try {
      await supabase.from("notifications").insert(rows);
    } catch {
      /* noop */
    }
  }
}

const recentLocalNotifications = new Map<string, number>();

export async function notify(input: NotifyInput) {
  // Smart typing lifecycle alerts update in place per conversation (no draft leak, no inbox row spam).
  const isTypingLifecycle =
    input.kind === "typing" ||
    input.kind === "typing_start" ||
    input.kind === "typing_stop" ||
    input.kind === "typing_sent";
  if (isTypingLifecycle) {
    if (!isPushCategoryEnabled(input.kind)) return;
    if (!readAppPrefs().typingPushAlerts) return;
    const actorId = input.actor?.id ?? null;
    const clean = (input.recipients ?? []).filter((r) => Boolean(r) && r !== actorId);
    if (clean.length === 0) return;
    const now = Date.now();
    // Rate-limit only typing_start to prevent keystroke spam; stop/sent always pass through
    // to cleanly update or replace the active typing notification in place.
    if ((input.kind === "typing" || input.kind === "typing_start") && input.dedupe_id) {
      const last = recentLocalNotifications.get(input.dedupe_id);
      if (last && now - last < 20_000) return;
      recentLocalNotifications.set(input.dedupe_id, now);
    }
    void send({ ...input, recipients: clean }, 1);
    return;
  }

  const actorId = input.actor?.id ?? null;
  const hadExplicitRecipients = Array.isArray(input.recipients) && input.recipients.length > 0;
  // Strictly strip the actor from their own recipients list so a user can NEVER notify themselves
  const cleanRecipients = hadExplicitRecipients
    ? Array.from(new Set(input.recipients!.filter((r) => Boolean(r) && r !== actorId)))
    : [];

  // If caller targeted specific user(s) and none remain after removing self, stop immediately.
  if (hadExplicitRecipients && cleanRecipients.length === 0) {
    return;
  }

  const sanitizedInput: NotifyInput = {
    ...input,
    recipients: cleanRecipients,
  };

  // Deduplication check: prevent duplicate notifications for the same logical event
  if (sanitizedInput.dedupe_id) {
    const last = recentLocalNotifications.get(sanitizedInput.dedupe_id);
    const now = Date.now();
    if (last && now - last < 15000) {
      return;
    }
    recentLocalNotifications.set(sanitizedInput.dedupe_id, now);
    if (recentLocalNotifications.size > 200) {
      for (const [k, t] of recentLocalNotifications.entries()) {
        if (now - t > 30000) recentLocalNotifications.delete(k);
      }
    }
  }

  try {
    const who = sanitizedInput.actor?.display_name ?? sanitizedInput.actor?.handle ?? "Someone";
    const fallbackTitle =
      sanitizedInput.kind === "like"
        ? `${who} liked your post.`
        : sanitizedInput.kind === "comment"
          ? `${who} commented on your post.`
          : sanitizedInput.kind === "reply"
            ? `${who} replied to your comment.`
            : sanitizedInput.kind === "reaction"
              ? `${who} reacted to your post.`
              : sanitizedInput.kind === "message"
                ? `${who} sent you a message.`
                : sanitizedInput.kind === "group_message"
                  ? "New group message"
                  : sanitizedInput.kind === "story"
                  ? `${who} posted a story.`
                  : sanitizedInput.kind === "post"
                    ? `${who} just posted.`
                    : sanitizedInput.kind === "mention"
                      ? `${who} mentioned you.`
                      : sanitizedInput.kind === "follow"
                        ? `${who} started following you.`
                        : sanitizedInput.kind === "verification"
                          ? `${who} updated verification.`
                          : `${who} sent an update.`;

    const normalizedTitle = sanitizedInput.title ?? fallbackTitle;

    // 1. Dispatch FIRST to Flick's standalone /api/notify backend -> OneSignal REST API -> FCM.
    //    Push delivery has ZERO dependency on Supabase availability or auth latency.
    if (isPushCategoryEnabled(sanitizedInput.kind)) {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        enqueue({ ...sanitizedInput, title: normalizedTitle });
      } else {
        void send({ ...sanitizedInput, title: normalizedTitle }).then((ok) => {
          if (!ok) enqueue({ ...sanitizedInput, title: normalizedTitle });
          else void flushNotifyQueue();
        });
      }
    }

    // 2. Local in-app Notch banner / desktop web notification (uses cached activeNotifyUserId, zero await).
    let shouldShowNotchLocally =
      isNotificationCategoryEnabled(sanitizedInput.kind) && !(actorId && isPeerMuted(actorId));
    const currentUserId = activeNotifyUserId;

    if (!currentUserId) {
      shouldShowNotchLocally = false;
    } else if (actorId && actorId === currentUserId) {
      // NEVER notify yourself for your own post, like, reaction, comment, reply, follow, or message
      shouldShowNotchLocally = false;
    } else if (hadExplicitRecipients && !cleanRecipients.includes(currentUserId)) {
      // Current user is not a recipient of this event (e.g. sender triggering DM/like to someone else)
      shouldShowNotchLocally = false;
    } else if (
      actorId &&
      !["system", "message", "group_message", "follow", "like", "comment", "reply", "reaction", "mention"].includes(
        sanitizedInput.kind,
      )
    ) {
      // For passive feed posts/stories, respect following list
      try {
        const raw = localStorage.getItem(`flick:flicking:${currentUserId}`);
        const following = raw ? (JSON.parse(raw) as string[]) : [];
        if (!following.includes(actorId)) {
          shouldShowNotchLocally = false;
        }
      } catch {
        /* noop */
      }
    }

    if (shouldShowNotchLocally && (sanitizedInput.kind === "message" || sanitizedInput.kind === "group_message") && currentUserId) {
      try {
        const loc = typeof window !== "undefined" ? window.location.pathname : "";
        if (sanitizedInput.kind === "group_message") {
          const gid = (sanitizedInput.data as { group_id?: string } | undefined)?.group_id ?? null;
          if (gid && loc && loc.startsWith(`/messages/group/${gid}`)) {
            shouldShowNotchLocally = false;
          }
        } else {
          const sender = (sanitizedInput.data as { senderId?: string } | undefined)?.senderId ?? actorId ?? null;
          if (sender && loc && loc.startsWith(`/messages/${sender}`)) {
            shouldShowNotchLocally = false;
          }
        }
      } catch {
        /* noop */
      }
    }

    if (shouldShowNotchLocally) {
      const newsData = sanitizedInput.data as
        | { post_id?: string; news_category?: string; urgency?: string; institution?: string }
        | undefined;
      const isInstitutionalNews = Boolean(newsData?.news_category);

      if (isInstitutionalNews) {
        const postIdFromUrl = sanitizedInput.url?.match(/[?&]post=([^&]+)/)?.[1];
        const postId = newsData?.post_id || postIdFromUrl || undefined;
        window.dispatchEvent(
          new CustomEvent("flick:institutional-news-alert", {
            detail: {
              id: postId || sanitizedInput.dedupe_id || `inst-${Date.now()}`,
              postId,
              category: newsData?.news_category,
              institutionName: newsData?.institution || sanitizedInput.actor?.display_name,
              urgency: newsData?.urgency === "breaking" ? "breaking" : "standard",
              headline: sanitizedInput.message || normalizedTitle || "Official Bulletin",
              body: "",
              url: sanitizedInput.url,
              author: sanitizedInput.actor ?? null,
            },
          }),
        );
      } else if (
        sanitizedInput.kind !== "typing" &&
        sanitizedInput.kind !== "typing_start" &&
        sanitizedInput.kind !== "typing_stop" &&
        sanitizedInput.kind !== "typing_sent" &&
        sanitizedInput.kind !== "call" &&
        sanitizedInput.kind !== "call_invite" &&
        sanitizedInput.kind !== "call_cancel" &&
        sanitizedInput.kind !== "call_end" &&
        sanitizedInput.kind !== "call_missed" &&
        sanitizedInput.kind !== "call_answered"
      ) {
        const notchKind: NotchNotificationItem["kind"] =
          sanitizedInput.kind === "reaction"
            ? "like"
            : sanitizedInput.kind === "reply"
              ? "comment"
              : sanitizedInput.kind === "group_message"
                ? "message"
                : sanitizedInput.kind === "news_video" ||
                    sanitizedInput.kind === "breaking_news" ||
                    sanitizedInput.kind === "creator_video"
                  ? "news"
                  : sanitizedInput.kind === "follow" ||
                      sanitizedInput.kind === "verification" ||
                      sanitizedInput.kind === "news" ||
                      sanitizedInput.kind === "other"
                    ? "system"
                    : sanitizedInput.kind;

        triggerNotchNotification({
          kind: notchKind,
          title: sanitizedInput.kind === "group_message" ? "New group message" : normalizedTitle,
          message:
            sanitizedInput.kind === "group_message"
              ? "You have a new group message on Flick."
              : sanitizedInput.message,
          url: sanitizedInput.url,
          actor: sanitizedInput.actor ?? undefined,
          data: sanitizedInput.data,
        });
        window.dispatchEvent(new Event("flick:notifications-updated"));
      }

      // On native Android APK, remote OS push is delivered exclusively by OneSignal + FCM.
      // Only trigger local OS notification fallback on web/desktop when the tab is hidden.
      const isAppVisible =
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        document.hasFocus();
      if (!isNativePlatform() && !isAppVisible && isPushCategoryEnabled(sanitizedInput.kind)) {
        const isPrivateDm = PRIVATE_MESSAGE_NOTIFY_KINDS.has(sanitizedInput.kind);
        const isGroupMsg = sanitizedInput.kind === "group_message";
        const allowPreview = readAppPrefs().showMessagePreviewInPush === true;
        const safeLocalTitle = isGroupMsg
          ? "New group message"
          : isPrivateDm && !allowPreview
            ? "New message"
            : normalizedTitle;
        const safeLocalBody = isGroupMsg
          ? "You have a new group message on Flick."
          : isPrivateDm
            ? (sanitizedInput.data as { is_camera_flick?: boolean } | undefined)?.is_camera_flick
              ? "You have a new Flick."
              : "You have a new message on Flick."
            : sanitizedInput.message ?? "";
        void sendSmartNativeNotification({
          kind: sanitizedInput.kind,
          title: safeLocalTitle,
          body: safeLocalBody,
          url: sanitizedInput.url,
          icon: isPrivateDm && !allowPreview ? undefined : sanitizedInput.actor?.avatar_url,
          tag:
            sanitizedInput.dedupe_id ||
            `${sanitizedInput.kind}:${sanitizedInput.data ? JSON.stringify(sanitizedInput.data).slice(0, 60) : ""}`,
          groupKey:
            sanitizedInput.kind === "group_message"
              ? `grp-${(sanitizedInput.data as { group_id?: string } | undefined)?.group_id || ""}`
              : sanitizedInput.kind === "message"
                ? `dm-${actorId || ""}`
                : `${sanitizedInput.kind}-${sanitizedInput.url || ""}`,
          urgency:
            (sanitizedInput.data as { urgency?: string } | undefined)?.urgency === "breaking"
              ? "critical"
              : sanitizedInput.kind === "message" ||
                  sanitizedInput.kind === "group_message" ||
                  sanitizedInput.kind === "mention"
                ? "normal"
                : "low",
        });
      }
    }

    // 3. Optional non-blocking in-app bell inbox history insert (strictly decoupled from push delivery).
    //    Skip call signalling events and never duplicate private DM text inside the notifications table.
    const isCallControl = sanitizedInput.kind.startsWith("call_");
    if (cleanRecipients.length > 0 && !isCallControl) {
      const isPrivateDm = PRIVATE_MESSAGE_NOTIFY_KINDS.has(sanitizedInput.kind);
      const isGroupMsg = sanitizedInput.kind === "group_message";
      const cleanInboxData = isPrivateDm ? scrubRemoteData(sanitizedInput.data) : (sanitizedInput.data ?? {});
      const rows = cleanRecipients.map((user_id) => ({
        user_id,
        actor_id: actorId,
        kind: sanitizedInput.kind === "reply" ? "comment" : sanitizedInput.kind,
        title: isGroupMsg ? "New group message" : isPrivateDm ? "New message" : normalizedTitle,
        body: isGroupMsg
          ? "You have a new group message on Flick."
          : isPrivateDm
            ? "You have a new message on Flick."
            : sanitizedInput.message ?? null,
        url: sanitizedInput.url ?? null,
        data: { ...cleanInboxData, dedupe_id: sanitizedInput.dedupe_id ?? null } as never,
      }));
      void insertInboxRowsIfNeeded(rows);
    }
  } catch (e) {
    console.warn("notify failed", e);
    if (isPushCategoryEnabled(sanitizedInput.kind)) {
      enqueue(sanitizedInput);
    }
  }
}
