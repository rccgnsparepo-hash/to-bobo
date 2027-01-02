import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Standalone Flick Push Notification Dispatcher (ZERO Supabase dependency).
 *
 * Pipeline:
 *   FLICK App Event -> POST /api/notify -> OneSignal REST API -> Firebase FCM -> Native Android Tray
 *
 * Security:
 * - Keeps ONESIGNAL_REST_API_KEY strictly server-side (process.env only).
 * - Strips actor.id from recipients so users never receive pushes for their own actions.
 * - Blocks unauthenticated global broadcasts (requires NOTIFY_SERVER_SECRET or NEWS_WIRE_CRON_SECRET).
 * - Never logs private message bodies or secret keys.
 */

const DEFAULT_ONESIGNAL_APP_ID = "050ecfbd-c43d-453d-a578-2f3ece4649ea";
const DEFAULT_APP_ORIGIN = "https://itzflick.vercel.app";

type NotifyBody = {
  kind?: string;
  title?: string;
  message?: string;
  url?: string;
  actor?: {
    id?: string;
    handle?: string | null;
    display_name?: string | null;
    avatar_url?: string | null;
  } | null;
  data?: Record<string, unknown>;
  recipients?: string[];
  dedupe_id?: string | null;
};

const DISABLED_REMOTE_CATEGORIES = new Set<string>([
  "typing",
  "typing_start",
  "typing_stop",
  "typing_sent",
]);

const PRIVATE_MESSAGE_KINDS = new Set<string>([
  "message",
  "dm",
  "direct_message",
  "group_message",
  "message_reply",
  "message_reaction",
  "story_reply",
]);

const CALL_EVENT_KINDS = new Set<string>([
  "call_invite",
  "call_cancel",
  "call_end",
  "call_missed",
  "call_answered",
]);

const ALLOWED_MEDIA_TYPES = new Set<string>([
  "image",
  "video",
  "audio",
  "voice",
  "file",
  "sticker",
  "flick",
  "music",
]);

const ALLOWED_DATA_KEYS = new Set<string>([
  "post_id",
  "story_id",
  "comment_id",
  "newsWireId",
  "articleId",
  "resourceId",
  "news_category",
  "urgency",
  "institution",
  "is_camera_flick",
  "recipient_id",
  "senderId",
  "sender_handle",
  "sender_name",
  "group_name",
  "message_id",
  "actorId",
  "conversation_id",
  "group_id",
  "media_label",
  "file_name",
  "duration_sec",
  "sent_at",
  "hide_content",
  "hide_sender",
  "hide_avatar",
  "lock_screen_private",
  "video_id",
  "video_category",
  "creator_id",
  "creator_name",
  "source_label",
  "reaction",
  "update_id",
  "event_id_ref",
  "alumni_section",
  "app_origin",
]);

const DM_TTL_SECONDS = 259200; // 72h pending delivery window when device is offline/powered off
const SOCIAL_TTL_SECONDS = 172800; // 48h
const CALL_INVITE_TTL_SECONDS = 45; // Short expiry so stale invites never ring later
const CALL_SIGNAL_TTL_SECONDS = 30;

function resolveSmallIconForKind(kind: string): string {
  switch (kind) {
    case "message":
    case "dm":
    case "direct_message":
    case "message_reply":
    case "message_reaction":
      return "ic_notif_message";
    case "group_message":
      return "ic_notif_group";
    case "call":
    case "call_invite":
    case "call_answered":
      return "ic_notif_call_incoming";
    case "call_missed":
      return "ic_notif_call_missed";
    case "like":
    case "like_comment":
    case "reaction":
      return "ic_notif_like";
    case "comment":
    case "reply":
    case "post":
      return "ic_notif_comment";
    case "follow":
    case "friend_request":
      return "ic_notif_follow";
    case "story":
    case "story_reply":
    case "story_reaction":
    case "like_story":
      return "ic_notif_story";
    case "mention":
    case "tag":
    case "story_mention":
      return "ic_notif_mention";
    case "news":
    case "news_wire":
    case "news_video":
    case "creator_video":
    case "breaking_news":
      return "ic_notif_news";
    case "music":
    case "music_release":
    case "artist_update":
      return "ic_notif_music";
    case "product_update":
    case "feature_announcement":
    case "app_update":
    case "whats_new":
      return "ic_notif_update";
    case "mtu_space":
    case "alumni":
    case "alumni_announcement":
    case "alumni_event":
    case "alumni_opportunity":
    case "alumni_reply":
      return "ic_notif_mtu";
    default:
      return "ic_stat_onesignal_default";
  }
}

const CHANNEL_AND_PRIORITY: Record<
  string,
  { channel: string; sound: string; soundExt: "wav" | "mp3"; priority: number; ttl: number }
> = {
  message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  dm: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  direct_message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  group_message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  message_reply: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  message_reaction: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  call: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: CALL_INVITE_TTL_SECONDS },
  call_invite: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: CALL_INVITE_TTL_SECONDS },
  call_cancel: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: CALL_SIGNAL_TTL_SECONDS },
  call_end: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: CALL_SIGNAL_TTL_SECONDS },
  call_answered: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: CALL_SIGNAL_TTL_SECONDS },
  call_missed: { channel: "calls_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  mention: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  tag: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  comment: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  reply: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  post: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 86400 },
  like: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 86400 },
  like_comment: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 86400 },
  reaction: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 86400 },
  follow: { channel: "social_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  friend_request: { channel: "social_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  story: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  story_reply: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: DM_TTL_SECONDS },
  story_reaction: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 86400 },
  story_mention: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  like_story: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  news: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: 86400 },
  news_wire: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: 86400 },
  news_video: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: 86400 },
  creator_video: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 9, ttl: 86400 },
  breaking_news: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: 43200 },
  music: { channel: "music_v2", sound: "flick_social", soundExt: "wav", priority: 6, ttl: 86400 },
  music_release: { channel: "music_v2", sound: "flick_social", soundExt: "wav", priority: 6, ttl: 86400 },
  artist_update: { channel: "music_v2", sound: "flick_social", soundExt: "wav", priority: 6, ttl: 86400 },
  product_update: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 6, ttl: SOCIAL_TTL_SECONDS },
  feature_announcement: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 6, ttl: SOCIAL_TTL_SECONDS },
  app_update: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 6, ttl: SOCIAL_TTL_SECONDS },
  whats_new: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 6, ttl: SOCIAL_TTL_SECONDS },
  mtu_space: { channel: "mtu_space_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: SOCIAL_TTL_SECONDS },
  alumni: { channel: "mtu_space_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: SOCIAL_TTL_SECONDS },
  alumni_announcement: { channel: "mtu_space_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: SOCIAL_TTL_SECONDS },
  alumni_event: { channel: "mtu_space_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: SOCIAL_TTL_SECONDS },
  alumni_opportunity: { channel: "mtu_space_v2", sound: "flick_notify", soundExt: "wav", priority: 7, ttl: SOCIAL_TTL_SECONDS },
  alumni_reply: { channel: "mtu_space_v2", sound: "flick_social", soundExt: "wav", priority: 8, ttl: SOCIAL_TTL_SECONDS },
  profile_reminder: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 5, ttl: 86400 },
  posting_reminder: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 5, ttl: 43200 },
  reengage_reminder: { channel: "updates_v2", sound: "flick_notify", soundExt: "wav", priority: 5, ttl: 86400 },
  live_update: { channel: "live_updates_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: 120 },
  verification: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  system: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 10, ttl: SOCIAL_TTL_SECONDS },
  other: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 7, ttl: 86400 },
};

// Bounded in-memory deduplication cache (prevents duplicate pushes on double-tap/retry)
const DEDUPE_TTL_MS = 30_000;
const MAX_DEDUPE_ENTRIES = 1_000;
const dedupeCache = new Map<string, number>();

function checkAndClaimDedupe(key: string): boolean {
  const now = Date.now();
  const prev = dedupeCache.get(key);
  if (prev && now - prev < DEDUPE_TTL_MS) {
    return false;
  }
  dedupeCache.set(key, now);
  if (dedupeCache.size > MAX_DEDUPE_ENTRIES) {
    for (const [k, ts] of dedupeCache.entries()) {
      if (now - ts >= DEDUPE_TTL_MS) {
        dedupeCache.delete(k);
      }
    }
  }
  return true;
}

function getEnvConfig() {
  const appId = (
    process.env.ONESIGNAL_APP_ID ||
    process.env.VITE_ONESIGNAL_APP_ID ||
    DEFAULT_ONESIGNAL_APP_ID
  ).trim();
  const restKey = (process.env.ONESIGNAL_REST_API_KEY || "").trim();
  const serverSecret = (
    process.env.NOTIFY_SERVER_SECRET ||
    process.env.NEWS_WIRE_CRON_SECRET ||
    ""
  ).trim();
  const appOrigin = (process.env.PUBLIC_APP_URL || DEFAULT_APP_ORIGIN)
    .trim()
    .replace(/\/+$/, "");
  return { appId, restKey, serverSecret, appOrigin };
}

function constantTimeEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function oneSignalAuthHeader(key: string): string {
  return key.startsWith("os_v2_") ? `Key ${key}` : `Basic ${key}`;
}

function safeRelativePath(raw: string | undefined, fallback: string): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      const u = new URL(trimmed);
      return `${u.pathname}${u.search}${u.hash}` || fallback;
    } catch {
      return fallback;
    }
  }
  if (trimmed.startsWith("flick://")) {
    return `/${trimmed.slice("flick://".length).replace(/^\/+/, "")}`;
  }
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  return trimmed;
}

function sanitizeOutboundData(
  rawData: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawData)) {
    if (!ALLOWED_DATA_KEYS.has(k)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === "boolean" || typeof v === "number") {
      safe[k] = v;
    } else if (typeof v === "string") {
      safe[k] = v.slice(0, 140);
    }
  }
  const mediaType = typeof rawData.media_type === "string" ? rawData.media_type.trim().toLowerCase() : "";
  if (mediaType && ALLOWED_MEDIA_TYPES.has(mediaType)) {
    safe.media_type = mediaType;
  }
  return safe;
}

function buildGenericMessageBody(
  kind: string,
  dataObj: Record<string, unknown>,
): string {
  if (kind === "group_message") return "You have a new group message on Flick.";
  if (kind === "story_reply") return "You have a new story reply on Flick.";
  if (kind === "message_reaction") return "Someone reacted to your message on Flick.";
  if (dataObj.is_camera_flick === true) return "You have a new Flick.";
  return "You have a new message on Flick.";
}

function buildFallbackTitle(kind: string, actorName: string): string {
  switch (kind) {
    case "group_message":
      return "New group message";
    case "message":
    case "dm":
    case "direct_message":
    case "message_reply":
      return "New message";
    case "call":
    case "call_invite":
      return `Incoming call from ${actorName}`;
    case "call_missed":
      return `Missed call from ${actorName}`;
    case "like":
    case "like_comment":
    case "like_story":
      return `${actorName} liked your post`;
    case "reaction":
    case "story_reaction":
    case "message_reaction":
      return `${actorName} reacted`;
    case "comment":
      return `${actorName} commented on your post`;
    case "reply":
      return `${actorName} replied to your comment`;
    case "mention":
    case "tag":
    case "story_mention":
      return `${actorName} mentioned you`;
    case "follow":
    case "friend_request":
      return `${actorName} started following you`;
    case "story":
    case "story_reply":
      return "Flick Story";
    case "news":
    case "news_wire":
      return "FLICK NEWS WIRE";
    default:
      return actorName !== "Someone" ? `${actorName} on Flick` : "Flick";
  }
}

function setCorsHeaders(res: ServerResponse) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Notify-Secret");
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  setCorsHeaders(res);
  res.end(JSON.stringify(data));
}

function parseJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed && typeof preParsed === "object") {
    return Promise.resolve(preParsed as T);
  }
  if (typeof preParsed === "string") {
    try {
      return Promise.resolve(JSON.parse(preParsed) as T);
    } catch {
      return Promise.resolve({} as T);
    }
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 256_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? (JSON.parse(raw) as T) : ({} as T));
      } catch {
        resolve({} as T);
      }
    });
    req.on("error", reject);
  });
}

async function postToOneSignal(
  restKey: string,
  payload: Record<string, unknown>,
  maxAttempts = 3,
): Promise<{ ok: boolean; status: number; bodyText: string }> {
  let lastStatus = 0;
  let lastText = "";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: oneSignalAuthHeader(restKey),
        },
        body: JSON.stringify(payload),
      });
      lastStatus = res.status;
      lastText = await res.text();
      if (res.ok) {
        return { ok: true, status: res.status, bodyText: lastText };
      }
      if (res.status !== 429 && res.status < 500) {
        return { ok: false, status: res.status, bodyText: lastText };
      }
    } catch (err) {
      lastStatus = 0;
      lastText = err instanceof Error ? err.message : "network_error";
    }
    if (attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 350 * 2 ** (attempt - 1)));
    }
  }
  return { ok: false, status: lastStatus, bodyText: lastText };
}

export async function handleNotifyMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  if (pathname !== "/api/notify" && pathname !== "/api/notify/health") {
    return false;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    setCorsHeaders(res);
    res.end();
    return true;
  }

  const { appId, restKey, serverSecret, appOrigin } = getEnvConfig();

  // Safe diagnostics endpoint — never reveals any secret value
  if (pathname === "/api/notify/health" || req.method === "GET") {
    const authMode = !restKey ? "missing" : restKey.startsWith("os_v2_") ? "os_v2" : "legacy";
    sendJson(res, restKey ? 200 : 503, {
      ok: Boolean(appId && restKey),
      provider: "onesignal",
      supabaseDependency: false,
      appIdConfigured: Boolean(appId),
      restKeyConfigured: Boolean(restKey),
      authMode,
      endpoint: "https://api.onesignal.com/notifications",
      fcmPriorityMode: "high",
      dmTtlSeconds: DM_TTL_SECONDS,
      dmPrivacyEnforced: true,
      typingPushRemoved: true,
      richMessagePreviewsSupported: true,
      distinctIconsSupported: true,
      newsVideoAlertsSupported: true,
      nativeCallSignallingSupported: true,
      liveNotificationsSupported: true,
      liveChannel: "live_updates_v2",
      liveSchema: "live_notification",
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return true;
  }

  try {
    const body = await parseJsonBody<NotifyBody>(req);
    const normalizedKind = String(body.kind ?? "system").trim().toLowerCase();

    if (DISABLED_REMOTE_CATEGORIES.has(normalizedKind)) {
      sendJson(res, 200, {
        ok: true,
        dispatched: false,
        skipped: "ephemeral_category",
        category: normalizedKind,
      });
      return true;
    }

    if (!appId || !restKey) {
      console.error(
        JSON.stringify({
          service: "flick-notify",
          event: "missing_onesignal_rest_api_key",
          kind: normalizedKind,
        }),
      );
      sendJson(res, 503, {
        ok: false,
        configured: false,
        error: "ONESIGNAL_REST_API_KEY is not configured in the backend environment.",
      });
      return true;
    }

    const headerSecret = String(req.headers["x-notify-secret"] || "").trim();
    const isTrustedServer = Boolean(serverSecret && constantTimeEquals(headerSecret, serverSecret));

    const actorId =
      typeof body.actor?.id === "string" && body.actor.id.trim() ? body.actor.id.trim() : null;
    const actorName =
      body.actor?.display_name?.trim() ||
      (body.actor?.handle ? `@${body.actor.handle.trim()}` : "") ||
      "Someone";

    const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
    const targetIds = Array.from(
      new Set(
        rawRecipients
          .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          .map((id) => id.trim())
          .filter((id) => id !== actorId),
      ),
    ).slice(0, 500);

    const isBroadcastNews =
      normalizedKind === "news" ||
      normalizedKind === "news_wire" ||
      normalizedKind === "breaking_news" ||
      normalizedKind === "news_video";

    if ((!isBroadcastNews || !isTrustedServer) && targetIds.length === 0) {
      sendJson(res, 200, {
        ok: true,
        dispatched: false,
        skipped: isBroadcastNews ? "broadcast_requires_server_secret" : "no_target_recipients",
        category: normalizedKind,
      });
      return true;
    }

    const dedupeId = body.dedupe_id ? String(body.dedupe_id).trim().slice(0, 128) : "";
    if (dedupeId && !checkAndClaimDedupe(`${normalizedKind}:${dedupeId}`)) {
      sendJson(res, 200, {
        ok: true,
        dispatched: false,
        skipped: "duplicate_event",
        category: normalizedKind,
        dedupe_id: dedupeId,
      });
      return true;
    }

    const policy = CHANNEL_AND_PRIORITY[normalizedKind] ?? CHANNEL_AND_PRIORITY.other;
    const dataObj = (body.data ?? {}) as Record<string, unknown>;
    const newsWireId = String(dataObj.newsWireId ?? dataObj.articleId ?? dataObj.resourceId ?? "");
    const defaultPath = isBroadcastNews
      ? newsWireId
        ? `/news/read?id=${encodeURIComponent(newsWireId)}`
        : "/news"
      : policy.channel === "messages_v2"
        ? normalizedKind === "group_message" && typeof dataObj.group_id === "string" && dataObj.group_id.trim()
          ? `/messages/group/${encodeURIComponent(dataObj.group_id.trim())}`
          : actorId
            ? `/messages/${encodeURIComponent(actorId)}`
            : "/messages"
        : "/";

    const relPath = safeRelativePath(body.url, defaultPath);
    const launchUrl = `${appOrigin}${relPath}`;
    const deepLinkUrl = `flick://${relPath.replace(/^\/+/, "")}`;

    const isPrivateMessage = PRIVATE_MESSAGE_KINDS.has(normalizedKind);
    const isDm = policy.channel === "messages_v2" || isPrivateMessage;
    const isCallSignal =
      CALL_EVENT_KINDS.has(normalizedKind) ||
      (normalizedKind === "call" && typeof dataObj.call_event === "string");
    const rawCallEvent = isCallSignal
      ? String(dataObj.call_event || normalizedKind.replace(/^call_/, "") || "invite")
          .trim()
          .toLowerCase()
      : "";
    const callEvent: "invite" | "cancel" | "end" | "missed" | "answered" =
      rawCallEvent === "cancel" ||
      rawCallEvent === "end" ||
      rawCallEvent === "ended" ||
      rawCallEvent === "missed" ||
      rawCallEvent === "answered"
        ? rawCallEvent === "ended"
          ? "end"
          : rawCallEvent
        : "invite";
    const callId = isCallSignal
      ? String(dataObj.call_id || dataObj.callId || dedupeId || "").trim().slice(0, 96)
      : "";
    const callType: "audio" | "video" =
      String(dataObj.call_type || dataObj.callType || "audio").trim().toLowerCase() === "video"
        ? "video"
        : "audio";
    const callExpiresAt = isCallSignal
      ? typeof dataObj.expires_at === "number" && Number.isFinite(dataObj.expires_at)
        ? Math.round(dataObj.expires_at)
        : Date.now() + CALL_INVITE_TTL_SECONDS * 1000
      : 0;
    const safeCallerAvatar =
      typeof body.actor?.avatar_url === "string" && body.actor.avatar_url.startsWith("https://")
        ? body.actor.avatar_url.slice(0, 500)
        : "";

    const convKey = isPrivateMessage
      ? String(dataObj.conversation_id || dataObj.group_id || actorId || "chat").trim().slice(0, 48)
      : "";

    const hideContent = dataObj.hide_content === true;
    const hideSender = dataObj.hide_sender === true;
    const hideAvatar = dataObj.hide_avatar === true;
    const lockScreenPrivate = dataObj.lock_screen_private === true || hideContent || hideSender;
    const groupName =
      typeof dataObj.group_name === "string" && dataObj.group_name.trim()
        ? dataObj.group_name.trim().slice(0, 64)
        : "";
    const mediaLabel =
      typeof dataObj.media_label === "string" && dataObj.media_label.trim()
        ? dataObj.media_label.trim().slice(0, 64)
        : "";

    // Rich WhatsApp/Telegram-style message notifications respecting privacy flags.
    // Private message text is NEVER logged to stdout/stderr.
    const rawPreviewText =
      typeof body.message === "string" && body.message.trim()
        ? body.message.trim().slice(0, 220)
        : "";

    const title = isPrivateMessage
      ? hideSender
        ? normalizedKind === "group_message"
          ? "New group message"
          : "New message"
        : normalizedKind === "group_message" && groupName
          ? groupName
          : actorName !== "Someone"
            ? actorName.slice(0, 64)
            : String(body.title || buildFallbackTitle(normalizedKind, actorName)).slice(0, 64)
      : isCallSignal
        ? callEvent === "invite"
          ? `Incoming ${callType} call`
          : callEvent === "missed"
            ? "Missed call"
            : "Flick Call"
        : String(body.title || buildFallbackTitle(normalizedKind, actorName)).slice(0, 90);

    const message = isPrivateMessage
      ? hideContent
        ? buildGenericMessageBody(normalizedKind, dataObj)
        : rawPreviewText || mediaLabel || buildGenericMessageBody(normalizedKind, dataObj)
      : isCallSignal
        ? callEvent === "invite"
          ? `${actorName} is calling you on Flick`
          : callEvent === "missed"
            ? `Missed ${callType} call from ${actorName}`
            : `Call ${callEvent}`
        : String(body.message || "Tap to view on Flick").slice(0, 220);

    // Explicit non-PII notification `name` so OneSignal Dashboard never displays private text.
    const oneSignalDashboardName = isPrivateMessage
      ? normalizedKind === "group_message"
        ? "flick-group-message-alert"
        : "flick-message-alert"
      : isCallSignal
        ? `flick-call-${callEvent}`
        : `flick-${normalizedKind}`.slice(0, 48);

    const videoCollapseKey =
      (normalizedKind === "news_video" || normalizedKind === "breaking_news" || normalizedKind === "creator_video") &&
      typeof dataObj.video_id === "string" && dataObj.video_id.trim()
        ? `news-${dataObj.video_id.trim()}`.slice(0, 64)
        : undefined;

    const collapseId = isCallSignal && callId
      ? `call-${callId}`.slice(0, 64)
      : videoCollapseKey
        ? videoCollapseKey
        : dedupeId
          ? dedupeId.slice(0, 64)
          : undefined;

    const rawLiveObj =
      !isCallSignal &&
      dataObj.live_notification &&
      typeof dataObj.live_notification === "object"
        ? (dataObj.live_notification as Record<string, unknown>)
        : null;
    const isLiveUpdate =
      !isCallSignal &&
      !isPrivateMessage &&
      (normalizedKind === "live_update" ||
        Boolean(rawLiveObj) ||
        dataObj.live_update === true);
    const liveKey = isLiveUpdate
      ? String(rawLiveObj?.key || dataObj.live_update_id || "progress").trim() || "progress"
      : "";
    const rawLiveEvent = isLiveUpdate
      ? String(rawLiveObj?.event || dataObj.live_update_event || "update").trim().toLowerCase()
      : "";
    const liveEvent: "start" | "update" | "end" =
      rawLiveEvent === "start" || rawLiveEvent === "end" ? rawLiveEvent : "update";
    const liveAttributes = isLiveUpdate
      ? {
          title,
          body: message,
          route: relPath,
          ...(typeof dataObj.short_critical_text === "string" && dataObj.short_critical_text
            ? { short_critical_text: dataObj.short_critical_text }
            : {}),
          ...(rawLiveObj?.event_attributes && typeof rawLiveObj.event_attributes === "object"
            ? (rawLiveObj.event_attributes as Record<string, unknown>)
            : {}),
        }
      : null;
    const liveUpdates = isLiveUpdate
      ? {
          ...(typeof dataObj.progress === "number"
            ? { current_progress: Math.round(dataObj.progress) }
            : {}),
          ...(typeof dataObj.max_progress === "number"
            ? { max_progress: Math.max(1, Math.round(dataObj.max_progress)) }
            : {}),
          ...(typeof dataObj.short_critical_text === "string" && dataObj.short_critical_text
            ? { short_critical_text: dataObj.short_critical_text }
            : {}),
          ...(rawLiveObj?.event_updates && typeof rawLiveObj.event_updates === "object"
            ? (rawLiveObj.event_updates as Record<string, unknown>)
            : {}),
        }
      : null;

    const isUrgent =
      policy.priority >= 10 || dataObj.urgency === "breaking" || isLiveUpdate || isCallSignal;
    const eventId = dedupeId || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Per OneSignal Live Updates docs:
    // - Short ttl (~120s) on `update` so stale queued updates never resurrect a finished activity.
    // - Omit ttl override on `end` so it still arrives after an offline gap.
    const resolvedTtl = isLiveUpdate
      ? liveEvent === "end"
        ? undefined
        : typeof dataObj.ttl === "number"
          ? Math.max(30, Math.min(86400, Math.round(dataObj.ttl)))
          : liveEvent === "update"
            ? 120
            : 3600
      : isCallSignal
        ? callEvent === "invite"
          ? CALL_INVITE_TTL_SECONDS
          : callEvent === "missed"
            ? SOCIAL_TTL_SECONDS
            : CALL_SIGNAL_TTL_SECONDS
        : policy.ttl;

    const safeDataExtras = sanitizeOutboundData(dataObj);

    const smallIconName = resolveSmallIconForKind(normalizedKind);
    const includeAvatar = !isLiveUpdate && !hideAvatar && Boolean(safeCallerAvatar);

    const osPayload: Record<string, unknown> = {
      app_id: appId,
      name: oneSignalDashboardName,
      headings: { en: title },
      contents: { en: message },
      web_url: isLiveUpdate || isCallSignal ? undefined : launchUrl,
      app_url: deepLinkUrl,
      ...(isLiveUpdate || (isCallSignal && callEvent !== "missed") ? { isAndroid: true } : {}),
      existing_android_channel_id: isLiveUpdate ? "live_updates_v2" : policy.channel,
      // Keep Live Updates silent; incoming calls ring via native FlickCallManager.
      android_sound:
        isLiveUpdate || (isCallSignal && callEvent !== "missed") ? undefined : policy.sound,
      ios_sound: isLiveUpdate ? undefined : `${policy.sound}.${policy.soundExt}`,
      small_icon: smallIconName,
      large_icon: includeAvatar ? safeCallerAvatar : undefined,
      android_accent_color: "FFC5E863",
      // Respect lock-screen privacy settings: VISIBILITY_PRIVATE (0) hides sensitive text when locked
      android_visibility: isPrivateMessage && lockScreenPrivate ? 0 : 1,
      android_group:
        isLiveUpdate || isCallSignal
          ? undefined
          : normalizedKind === "group_message" && typeof safeDataExtras.group_id === "string"
            ? `grp-${safeDataExtras.group_id}`
            : isDm && (convKey || actorId)
              ? `dm-${convKey || actorId}`
              : `flick-${policy.channel}`,
      android_group_message:
        isLiveUpdate || isCallSignal
          ? undefined
          : {
              en: isDm ? "$[notif_count] new messages" : "$[notif_count] new notifications",
            },
      priority: isUrgent ? 10 : policy.priority,
      ...(typeof resolvedTtl === "number" ? { ttl: resolvedTtl } : {}),
      content_available: isUrgent || isDm || isLiveUpdate || isCallSignal ? true : undefined,
      collapse_id: isLiveUpdate
        ? (typeof dataObj.collapse_id === "string" && dataObj.collapse_id.trim()
            ? dataObj.collapse_id.trim()
            : `live-${liveKey}`
          ).slice(0, 64)
        : collapseId,
      data: isLiveUpdate
        ? {
            live_notification: {
              key: liveKey,
              event: liveEvent,
              ...(liveEvent !== "end"
                ? {
                    event_attributes: liveAttributes,
                    event_updates: liveUpdates,
                  }
                : {}),
            },
            deepLink: relPath,
            route: relPath,
          }
        : isCallSignal
          ? {
              flick_call: {
                event: callEvent,
                call_id: callId,
                call_type: callType,
                caller_id: actorId ?? "",
                caller_name: actorName.slice(0, 80),
                caller_handle: (body.actor?.handle ?? "").slice(0, 60),
                caller_avatar_url: safeCallerAvatar,
                expires_at: callExpiresAt,
                route: relPath,
              },
              type: normalizedKind,
              kind: "call",
              event_id: eventId,
              route: relPath,
              deepLink: relPath,
            }
          : {
              ...safeDataExtras,
              type: normalizedKind,
              kind: normalizedKind,
              event_id: eventId,
              senderId:
                actorId ?? (typeof safeDataExtras.senderId === "string" ? safeDataExtras.senderId : null),
              sender_handle:
                typeof body.actor?.handle === "string" && body.actor.handle.trim()
                  ? body.actor.handle.trim().replace(/^@+/, "").slice(0, 48)
                  : typeof safeDataExtras.sender_handle === "string"
                    ? safeDataExtras.sender_handle.replace(/^@+/, "").slice(0, 48)
                    : null,
              actorId,
              sender_name: !hideSender && actorName !== "Someone" ? actorName.slice(0, 64) : null,
              sender_avatar_url: includeAvatar ? safeCallerAvatar : null,
              small_icon: smallIconName,
              conversation_id:
                typeof safeDataExtras.conversation_id === "string"
                  ? safeDataExtras.conversation_id
                  : isDm
                    ? convKey || actorId
                    : null,
              route: relPath,
              deepLink: relPath,
              url: relPath,
              dedupe_id: dedupeId || null,
            },
    };

    if (isBroadcastNews && targetIds.length === 0) {
      osPayload.included_segments = ["Subscribed Users"];
    } else {
      osPayload.include_aliases = { external_id: targetIds };
      osPayload.target_channel = "push";
    }

    const osRes = await postToOneSignal(restKey, osPayload, 3);

    let providerMessageId: string | null = null;
    let recipientsCount: number | null = null;
    let providerErrors: unknown = null;
    try {
      const parsed = JSON.parse(osRes.bodyText) as {
        id?: string;
        recipients?: number;
        errors?: unknown;
      };
      providerMessageId = parsed.id ?? null;
      recipientsCount = typeof parsed.recipients === "number" ? parsed.recipients : null;
      providerErrors = parsed.errors ?? null;
    } catch {
      /* non-JSON body */
    }

    const errorsText = Array.isArray(providerErrors)
      ? providerErrors.join(" ")
      : providerErrors
        ? JSON.stringify(providerErrors)
        : "";
    const noSubscribers =
      osRes.ok &&
      !providerMessageId &&
      (/not subscribed|no subscribed/i.test(errorsText) || recipientsCount === 0 || recipientsCount === null);

    const logEvent = !osRes.ok
      ? "onesignal_failed"
      : noSubscribers
        ? "onesignal_no_subscribers"
        : "onesignal_accepted";

    console.info(
      JSON.stringify({
        service: "flick-notify",
        event: logEvent,
        kind: normalizedKind,
        channel: policy.channel,
        targeted: isBroadcastNews && targetIds.length === 0 ? "subscribed_segment" : targetIds.length,
        provider_status: osRes.status,
        provider_message_id: providerMessageId,
        provider_recipients: recipientsCount,
        has_errors: Boolean(providerErrors),
        provider_errors: providerErrors,
      }),
    );

    sendJson(res, osRes.ok ? 200 : 502, {
      ok: osRes.ok,
      dispatched: osRes.ok && !noSubscribers,
      status: !osRes.ok ? "FAILED" : noSubscribers ? "NO_SUBSCRIBERS" : "ACCEPTED",
      provider: "onesignal",
      supabaseDependency: false,
      category: normalizedKind,
      event_id: eventId,
      android_channel: policy.channel,
      android_sound: policy.sound,
      targeted_count: isBroadcastNews && targetIds.length === 0 ? null : targetIds.length,
      provider_status: osRes.status,
      provider_message_id: providerMessageId,
      provider_recipients: recipientsCount,
      provider_errors: providerErrors,
    });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown_error";
    console.error(JSON.stringify({ service: "flick-notify", event: "handler_error", error: msg }));
    sendJson(res, 400, { ok: false, error: msg });
    return true;
  }
}
