import { supabase } from "@/integrations/supabase/client";
import { triggerNotchNotification, type NotchNotificationItem } from "@/lib/notchNotification";
import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import { sendSmartNativeNotification } from "@/lib/notifications/smartPush";
import { isPeerMuted } from "@/lib/notifications/muteStore";
import { isPushCategoryEnabled } from "@/lib/notifications/pushPolicy";
import { getAppOrigin } from "@/lib/appLinks";

export type NotifyKind =
  | "post"
  | "news"
  | "message"
  | "story"
  | "comment"
  | "like"
  | "mention"
  | "typing"
  | "reaction"
  | "follow"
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
  /** Specific recipients to drop into the in-app inbox. Empty/undefined = broadcast (only for system/public posts). */
  recipients?: string[];
  /** Optional stable dedupe id so the same logical event won't show twice. */
  dedupe_id?: string | null;
};

/* ---------- Offline queue: notifications never get silently dropped ---------- */

const QUEUE_KEY = "flick:notify-queue";
const readQueue = (): NotifyInput[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as NotifyInput[];
  } catch {
    return [];
  }
};
const writeQueue = (q: NotifyInput[]) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-50)));
  } catch {
    /* noop */
  }
};
const enqueue = (input: NotifyInput) => writeQueue([...readQueue(), input]);

let flushing = false;
/** Drain queued notifications (called on reconnect and after each successful send). */
export async function flushNotifyQueue() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    const queue = readQueue();
    if (!queue.length) return;
    writeQueue([]);
    const failed: NotifyInput[] = [];
    for (const item of queue) {
      const ok = await send(item, 2);
      if (!ok) failed.push(item);
    }
    if (failed.length) writeQueue([...failed, ...readQueue()]);
  } finally {
    flushing = false;
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void flushNotifyQueue();
  });
}

/** Invoke the push gateway with bounded exponential-backoff retries. */
async function send(input: NotifyInput, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      const origin = getAppOrigin();
      const { error } = await supabase.functions.invoke("notify", {
        body: {
          ...input,
          recipients: input.recipients ?? [],
          data: {
            ...(input.data ?? {}),
            app_origin: origin,
          },
        },
      });
      if (!error) return true;
    } catch {
      /* retry */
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
  // Typing events never dispatch remote OS pushes when push policy disables TYPING.
  if (input.kind === "typing") {
    if (!isPushCategoryEnabled("typing")) return;
    const actorId = input.actor?.id ?? null;
    const clean = (input.recipients ?? []).filter((r) => Boolean(r) && r !== actorId);
    if (clean.length === 0) return;
    if (input.dedupe_id) {
      const last = recentLocalNotifications.get(input.dedupe_id);
      const now = Date.now();
      if (last && now - last < 25_000) return;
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
        ? `${who} liked your flick`
        : sanitizedInput.kind === "comment"
          ? `${who} commented on your flick`
          : sanitizedInput.kind === "reaction"
            ? `${who} reacted to your flick`
            : sanitizedInput.kind === "message"
              ? `${who} · New Chat`
              : sanitizedInput.kind === "story"
                ? `${who} posted a story`
                : sanitizedInput.kind === "post"
                  ? `${who} just flicked`
                  : sanitizedInput.kind === "mention"
                    ? `${who} mentioned you`
                    : sanitizedInput.kind === "follow"
                      ? `${who} started following you`
                      : sanitizedInput.kind === "verification"
                        ? `${who} updated verification`
                        : `${who} sent an update`;

    // 1. Insert in-app inbox rows strictly for OTHER users (non-blocking so callers never stall)
    if (cleanRecipients.length > 0) {
      const rows = cleanRecipients.map((user_id) => ({
        user_id,
        actor_id: actorId,
        kind: sanitizedInput.kind,
        title: sanitizedInput.title ?? fallbackTitle,
        body: sanitizedInput.message ?? null,
        url: sanitizedInput.url ?? null,
        data: { ...(sanitizedInput.data ?? {}), dedupe_id: sanitizedInput.dedupe_id ?? null } as never,
      }));
      void insertInboxRowsIfNeeded(rows);
    }

    // 2. Only show a local banner / OS notification if the current signed-in user is NOT the actor,
    //    is actually an intended recipient, AND has not muted this sender.
    let shouldShowNotchLocally =
      isNotificationCategoryEnabled(sanitizedInput.kind) && !(actorId && isPeerMuted(actorId));
    try {
      const { data: authData } = await supabase.auth.getUser();
      const currentUserId = authData?.user?.id ?? null;

      if (!currentUserId) {
        shouldShowNotchLocally = false;
      } else if (actorId && actorId === currentUserId) {
        // NEVER notify yourself for your own post, like, reaction, comment, follow, or message
        shouldShowNotchLocally = false;
      } else if (hadExplicitRecipients && !cleanRecipients.includes(currentUserId)) {
        // Current user is not a recipient of this event (e.g. sender triggering DM/like to someone else)
        shouldShowNotchLocally = false;
      } else if (actorId && !["system", "message", "follow", "like", "comment", "reaction", "mention"].includes(sanitizedInput.kind)) {
        // For passive feed posts/stories, respect following list
        try {
          const raw = localStorage.getItem(`flick:flicking:${currentUserId}`);
          const following = raw ? (JSON.parse(raw) as string[]) : [];
          if (!following.includes(actorId)) {
            shouldShowNotchLocally = false;
          }
        } catch {}
      }

      if (shouldShowNotchLocally && sanitizedInput.kind === "message" && currentUserId) {
        try {
          const loc = typeof window !== "undefined" ? window.location.pathname : "";
          const sender = (sanitizedInput.data as any)?.senderId ?? actorId ?? null;
          if (sender && loc && loc.startsWith(`/messages/${sender}`)) {
            shouldShowNotchLocally = false;
          }
        } catch {}
      }
    } catch {
      shouldShowNotchLocally = false;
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
              headline: sanitizedInput.message || sanitizedInput.title || "Official Bulletin",
              body: "",
              url: sanitizedInput.url,
              author: sanitizedInput.actor ?? null,
            },
          })
        );
      } else if (sanitizedInput.kind !== "typing") {
        const notchKind: NotchNotificationItem["kind"] =
          sanitizedInput.kind === "reaction"
            ? "like"
            : sanitizedInput.kind === "follow" ||
                sanitizedInput.kind === "verification" ||
                sanitizedInput.kind === "news" ||
                sanitizedInput.kind === "other"
              ? "system"
              : sanitizedInput.kind;

        triggerNotchNotification({
          kind: notchKind,
          title: sanitizedInput.title ?? fallbackTitle,
          message: sanitizedInput.message,
          url: sanitizedInput.url,
          actor: sanitizedInput.actor ?? undefined,
          data: sanitizedInput.data,
        });
        window.dispatchEvent(new Event("flick:notifications-updated"));
      }

      const isAppVisible =
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        document.hasFocus();
      if (!isAppVisible && isPushCategoryEnabled(sanitizedInput.kind)) {
        void sendSmartNativeNotification({
          kind: sanitizedInput.kind,
          title: sanitizedInput.title ?? fallbackTitle,
          body: sanitizedInput.message ?? "",
          url: sanitizedInput.url,
          icon: sanitizedInput.actor?.avatar_url,
          tag:
            sanitizedInput.dedupe_id ||
            `${sanitizedInput.kind}:${sanitizedInput.data ? JSON.stringify(sanitizedInput.data).slice(0, 60) : ""}`,
          groupKey:
            sanitizedInput.kind === "message"
              ? `dm-${actorId || ""}`
              : `${sanitizedInput.kind}-${sanitizedInput.url || ""}`,
          urgency:
            (sanitizedInput.data as { urgency?: string } | undefined)?.urgency === "breaking"
              ? "critical"
              : sanitizedInput.kind === "message" || sanitizedInput.kind === "mention"
                ? "normal"
                : "low",
        });
      }
    }

    // 3. Dispatch to central backend push gateway (Supabase Edge Function -> OneSignal -> FCM / APNs / Web Push)
    //    for every enabled notification category (DMs, likes, comments, replies, follows, mentions, stories, calls, news).
    if (!isPushCategoryEnabled(sanitizedInput.kind)) {
      return;
    }
    if (!navigator.onLine) {
      enqueue(sanitizedInput);
      return;
    }
    void send(sanitizedInput).then((ok) => {
      if (!ok) enqueue(sanitizedInput);
      else void flushNotifyQueue();
    });
  } catch (e) {
    console.warn("notify failed", e);
    if (isPushCategoryEnabled(sanitizedInput.kind)) {
      enqueue(sanitizedInput);
    }
  }
}
