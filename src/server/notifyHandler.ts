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

const DISABLED_REMOTE_CATEGORIES = new Set<string>(["typing"]);

const CHANNEL_AND_PRIORITY: Record<
  string,
  { channel: string; sound: string; soundExt: "wav" | "mp3"; priority: number; ttl: number }
> = {
  message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: 86400 },
  dm: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: 86400 },
  direct_message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: 86400 },
  group_message: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: 86400 },
  message_reply: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 10, ttl: 86400 },
  message_reaction: { channel: "messages_v2", sound: "flick_message", soundExt: "wav", priority: 8, ttl: 86400 },
  call: { channel: "calls_v2", sound: "flick_call", soundExt: "mp3", priority: 10, ttl: 90 },
  mention: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 10, ttl: 86400 },
  tag: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 9, ttl: 86400 },
  comment: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 9, ttl: 86400 },
  reply: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 9, ttl: 86400 },
  post: { channel: "posts_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  like: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  like_comment: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  reaction: { channel: "likes_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  follow: { channel: "social_v2", sound: "flick_social", soundExt: "wav", priority: 8, ttl: 86400 },
  friend_request: { channel: "social_v2", sound: "flick_social", soundExt: "wav", priority: 8, ttl: 86400 },
  story: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  story_reply: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 9, ttl: 86400 },
  story_reaction: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  story_mention: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 9, ttl: 86400 },
  like_story: { channel: "stories_v2", sound: "flick_social", soundExt: "wav", priority: 7, ttl: 43200 },
  news: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 9, ttl: 86400 },
  news_wire: { channel: "news_v2", sound: "flick_notify", soundExt: "wav", priority: 9, ttl: 86400 },
  verification: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: 86400 },
  system: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 8, ttl: 86400 },
  other: { channel: "account_v2", sound: "flick_notify", soundExt: "wav", priority: 7, ttl: 43200 },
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

function buildFallbackTitle(kind: string, actorName: string): string {
  switch (kind) {
    case "message":
    case "dm":
    case "direct_message":
    case "group_message":
    case "message_reply":
      return `${actorName} sent you a message`;
    case "call":
      return `Incoming call from ${actorName}`;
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
      return `${actorName} · Story`;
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

    const isBroadcastNews = normalizedKind === "news" || normalizedKind === "news_wire";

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
        ? actorId
          ? `/messages/${encodeURIComponent(actorId)}`
          : "/messages"
        : "/";

    const relPath = safeRelativePath(body.url, defaultPath);
    const launchUrl = `${appOrigin}${relPath}`;
    const deepLinkUrl = `flick://${relPath.replace(/^\/+/, "")}`;
    const title = String(body.title || buildFallbackTitle(normalizedKind, actorName)).slice(0, 90);
    const message = String(body.message || "Tap to view on Flick").slice(0, 220);
    const collapseId = dedupeId ? dedupeId.slice(0, 64) : undefined;
    const isDm = policy.channel === "messages_v2";
    const isUrgent = policy.priority >= 10 || dataObj.urgency === "breaking";
    const eventId = dedupeId || `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const osPayload: Record<string, unknown> = {
      app_id: appId,
      headings: { en: title },
      contents: { en: message },
      web_url: launchUrl,
      app_url: deepLinkUrl,
      existing_android_channel_id: policy.channel,
      android_sound: policy.sound,
      ios_sound: `${policy.sound}.${policy.soundExt}`,
      small_icon: "ic_launcher",
      large_icon:
        typeof body.actor?.avatar_url === "string" &&
        body.actor.avatar_url.startsWith("https://")
          ? body.actor.avatar_url
          : undefined,
      android_accent_color: "FFC5E863",
      android_visibility: 1,
      android_group: isDm && actorId ? `dm-${actorId}` : `flick-${policy.channel}`,
      android_group_message: {
        en: isDm ? "$[notif_count] new messages" : "$[notif_count] new notifications",
      },
      priority: isUrgent ? 10 : policy.priority,
      ttl: policy.ttl,
      collapse_id: collapseId,
      data: {
        ...dataObj,
        type: normalizedKind,
        kind: normalizedKind,
        event_id: eventId,
        senderId: actorId ?? (typeof dataObj.senderId === "string" ? dataObj.senderId : null),
        actorId,
        conversation_id:
          typeof dataObj.conversation_id === "string"
            ? dataObj.conversation_id
            : isDm
              ? actorId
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
