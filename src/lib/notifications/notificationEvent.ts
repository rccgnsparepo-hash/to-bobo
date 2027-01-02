/**
 * Central Flick Notification Event Architecture.
 *
 * Strictly separates:
 *   1. Notification event generation (typed, idempotent envelope)
 *   2. Delivery eligibility (preferences, quiet hours, mute, expiry)
 *   3. Push delivery (existing /api/notify -> OneSignal -> FCM)
 *   4. Native Android presentation (icons, sounds, RemoteInput, grouping)
 *   5. In-app notification display & read-state synchronization
 */

import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import { inQuietHours, readPrefs } from "@/lib/notifications/prefs";
import { isPeerMuted } from "@/lib/notifications/muteStore";
import { isPushCategoryEnabled, getAndroidChannelForKind } from "@/lib/notifications/pushPolicy";

export interface FlickNotificationEvent {
  event_id: string;
  recipient_id: string;
  sender_id: string | null;
  type: string;
  related_content_id: string | null;
  route: string;
  created_at: number;
  read: boolean;
  delivery_eligible: boolean;
  expires_at: number | null;
  channel_id: string;
  dismiss_key: string;
}

const SEEN_EVENT_IDS_KEY = "flick:seen-notif-events:v1";
const MAX_SEEN = 250;

function readSeenIds(): Record<string, number> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(SEEN_EVENT_IDS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function claimNotificationEventId(eventId: string, ttlMs = 15 * 60_000): boolean {
  if (!eventId) return true;
  const now = Date.now();
  const map = readSeenIds();
  if (map[eventId] && now - map[eventId] < ttlMs) {
    return false;
  }
  map[eventId] = now;
  const entries = Object.entries(map)
    .filter(([, ts]) => now - ts < 6 * 3600_000)
    .slice(-MAX_SEEN);
  try {
    localStorage.setItem(SEEN_EVENT_IDS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore storage quota */
  }
  return true;
}

export function evaluateDeliveryEligibility(params: {
  type: string;
  recipientId: string;
  senderId?: string | null;
  expiresAt?: number | null;
  ignoreQuietHours?: boolean;
}): { eligible: boolean; reason?: string } {
  const kind = params.type.toLowerCase();
  if (["typing", "typing_start", "typing_stop", "typing_sent"].includes(kind)) {
    return { eligible: false, reason: "typing_never_pushed" };
  }
  if (!params.recipientId) {
    return { eligible: false, reason: "missing_recipient" };
  }
  if (params.senderId && params.senderId === params.recipientId) {
    return { eligible: false, reason: "self_notification" };
  }
  if (params.expiresAt && Date.now() > params.expiresAt) {
    return { eligible: false, reason: "expired" };
  }
  if (params.senderId && isPeerMuted(params.senderId)) {
    return { eligible: false, reason: "peer_muted" };
  }
  if (!isPushCategoryEnabled(kind)) {
    return { eligible: false, reason: "category_disabled_policy" };
  }
  if (!isNotificationCategoryEnabled(kind)) {
    return { eligible: false, reason: "category_disabled_user" };
  }
  if (!params.ignoreQuietHours && kind !== "call_invite" && inQuietHours(readPrefs())) {
    return { eligible: false, reason: "quiet_hours" };
  }
  return { eligible: true };
}

export function buildNotificationEvent(input: {
  eventId?: string;
  recipientId: string;
  senderId?: string | null;
  type: string;
  relatedContentId?: string | null;
  route?: string;
  ttlMs?: number;
  ignoreQuietHours?: boolean;
}): FlickNotificationEvent {
  const now = Date.now();
  const safeRoute =
    input.route && input.route.startsWith("/") && !input.route.startsWith("//") ? input.route : "/";
  const expiresAt = typeof input.ttlMs === "number" && input.ttlMs > 0 ? now + input.ttlMs : null;
  const eligibility = evaluateDeliveryEligibility({
    type: input.type,
    recipientId: input.recipientId,
    senderId: input.senderId,
    expiresAt,
    ignoreQuietHours: input.ignoreQuietHours,
  });
  const eventId =
    input.eventId ||
    `evt_${input.type}_${input.relatedContentId || input.recipientId}_${Math.floor(now / 1000)}`;

  return {
    event_id: eventId,
    recipient_id: input.recipientId,
    sender_id: input.senderId ?? null,
    type: input.type.toLowerCase(),
    related_content_id: input.relatedContentId ?? null,
    route: safeRoute,
    created_at: now,
    read: false,
    delivery_eligible: eligibility.eligible,
    expires_at: expiresAt,
    channel_id: getAndroidChannelForKind(input.type),
    dismiss_key: input.relatedContentId ? `${input.type}:${input.relatedContentId}` : eventId,
  };
}
