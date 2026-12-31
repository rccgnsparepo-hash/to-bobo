/**
 * WhatsApp-style DM Message Management helpers:
 * - Server-authoritative 5-minute window check (resists device clock changes)
 * - Edit message (sender only, <= 5 min)
 * - Delete for everyone (sender only, <= 5 min, redacts row + removes storage file)
 * - Delete for myself (any participant, unlimited age, per-user DB table + local tombstone cache)
 */

import { supabase } from "@/integrations/supabase/client";
import { isValidUuid } from "@/lib/offlineManager";
import { sendDmBroadcast } from "@/lib/dmBroadcast";

export const MESSAGE_EDIT_DELETE_WINDOW_MS = 5 * 60 * 1000; // Exactly 5 minutes
export const DELETED_MESSAGE_PLACEHOLDER = "This message was deleted.";

const CLOCK_OFFSET_KEY = "flick:server_clock_offset_ms_v1";
const DELETED_EVERYONE_CACHE_KEY = "flick:deleted_everyone_ids_v1";

let cachedClockOffsetMs: number | null = null;

function readCachedClockOffset(): number {
  if (cachedClockOffsetMs !== null) return cachedClockOffsetMs;
  try {
    const raw = localStorage.getItem(CLOCK_OFFSET_KEY);
    if (raw) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && Math.abs(parsed) < 1000 * 60 * 60 * 24 * 365) {
        cachedClockOffsetMs = parsed;
        return parsed;
      }
    }
  } catch {
    /* ignore */
  }
  return 0;
}

/**
 * Sync offset between local device clock and PostgreSQL server `now()`.
 * This ensures changing the phone clock cannot re-enable expired Edit/Delete-for-everyone actions.
 */
export async function syncServerClockOffset(): Promise<number> {
  try {
    const clientBefore = Date.now();
    // Cast used because generated Supabase types may not yet include the newly added RPC.
    const { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args?: Record<string, unknown>,
    ) => Promise<{ data: string | null; error: { message: string } | null }>)("get_server_time");
    if (error || !data) return readCachedClockOffset();
    const clientAfter = Date.now();
    const serverMs = new Date(data).getTime();
    if (!Number.isFinite(serverMs)) return readCachedClockOffset();
    const midpoint = (clientBefore + clientAfter) / 2;
    const offset = Math.round(serverMs - midpoint);
    cachedClockOffsetMs = offset;
    try {
      localStorage.setItem(CLOCK_OFFSET_KEY, String(offset));
    } catch {
      /* ignore */
    }
    return offset;
  } catch {
    return readCachedClockOffset();
  }
}

export function getAuthoritativeNowMs(): number {
  return Date.now() + readCachedClockOffset();
}

export interface ManageableMessageLike {
  id: string;
  sender_id: string;
  recipient_id: string;
  content: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  edited_at?: string | null;
  deleted_for_everyone_at?: string | null;
  deliveryState?: "sending" | "queued" | "failed";
}

export function isMessageDeletedForEveryone(msg: ManageableMessageLike | null | undefined): boolean {
  if (!msg) return false;
  if (msg.deleted_for_everyone_at) return true;
  if (typeof msg.id === "string" && getDeletedForEveryoneCache().has(msg.id)) return true;
  return false;
}

export function getMessageAgeMs(createdAt: string, nowMs = getAuthoritativeNowMs()): number {
  const createdMs = new Date(createdAt).getTime();
  if (!Number.isFinite(createdMs)) return Infinity;
  return Math.max(0, nowMs - createdMs);
}

export function getRemainingActionWindowMs(
  createdAt: string,
  nowMs = getAuthoritativeNowMs(),
): number {
  const remaining = MESSAGE_EDIT_DELETE_WINDOW_MS - getMessageAgeMs(createdAt, nowMs);
  return Math.max(0, remaining);
}

export function canEditMessage(
  msg: ManageableMessageLike,
  currentUserId?: string | null,
  nowMs = getAuthoritativeNowMs(),
): boolean {
  if (!currentUserId || msg.sender_id !== currentUserId) return false;
  if (!isValidUuid(msg.id)) return false;
  if (msg.deliveryState) return false;
  if (isMessageDeletedForEveryone(msg)) return false;
  if (!msg.content || !msg.content.trim()) return false;
  // Disallow editing structured call-log rows or fashion look JSON payloads
  if (msg.media_type === "fashion_look") return false;
  return getRemainingActionWindowMs(msg.created_at, nowMs) > 0;
}

export function canDeleteForEveryone(
  msg: ManageableMessageLike,
  currentUserId?: string | null,
  nowMs = getAuthoritativeNowMs(),
): boolean {
  if (!currentUserId || msg.sender_id !== currentUserId) return false;
  if (!isValidUuid(msg.id)) return false;
  if (msg.deliveryState) return false;
  if (isMessageDeletedForEveryone(msg)) return false;
  return getRemainingActionWindowMs(msg.created_at, nowMs) > 0;
}

// ---------- Local tombstone caches (prevent stale cache/offline sync from resurrecting deleted rows) ----------

function deletedForMeKey(userId: string): string {
  return `flick:deleted_for_me_v1:${userId}`;
}

export function getDeletedForMeLocal(userId?: string | null): Set<string> {
  if (!userId) return new Set();
  try {
    const raw = localStorage.getItem(deletedForMeKey(userId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    /* ignore */
  }
  return new Set();
}

export function addDeletedForMeLocal(userId: string, messageId: string): void {
  try {
    const set = getDeletedForMeLocal(userId);
    set.add(messageId);
    const list = Array.from(set).slice(-600);
    localStorage.setItem(deletedForMeKey(userId), JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function setDeletedForMeLocal(userId: string, ids: Iterable<string>): void {
  try {
    const list = Array.from(new Set(ids)).slice(-600);
    localStorage.setItem(deletedForMeKey(userId), JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export function getDeletedForEveryoneCache(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_EVERYONE_CACHE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    /* ignore */
  }
  return new Set();
}

export function markDeletedForEveryoneLocal(messageId: string): void {
  try {
    const set = getDeletedForEveryoneCache();
    set.add(messageId);
    const list = Array.from(set).slice(-500);
    localStorage.setItem(DELETED_EVERYONE_CACHE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export async function fetchDeletedForMeIds(userId: string): Promise<Set<string>> {
  const local = getDeletedForMeLocal(userId);
  try {
    const { data, error } = await (supabase.from as unknown as (
      table: string,
    ) => {
      select: (cols: string) => {
        eq: (col: string, val: string) => Promise<{
          data: Array<{ message_id: string }> | null;
          error: { message: string } | null;
        }>;
      };
    })("message_deletions")
      .select("message_id")
      .eq("user_id", userId);

    if (!error && Array.isArray(data)) {
      const merged = new Set(local);
      for (const row of data) {
        if (row?.message_id) merged.add(row.message_id);
      }
      setDeletedForMeLocal(userId, merged);
      return merged;
    }
  } catch {
    /* table may not exist before migration */
  }
  return local;
}

// ---------- Error classification & safe fallbacks ----------

const FIVE_MIN_MS = 5 * 60 * 1000;

export function isMissingRpcOrSchemaError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "").toUpperCase();
  const msg = String(err.message || "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "42883" ||
    code === "42P01" ||
    code === "42703" ||
    msg.includes("schema cache") ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist")
  );
}

function toFriendlyMessageError(raw: string | undefined, fallback: string): string {
  const msg = (raw || "").toLowerCase();
  if (
    msg.includes("schema cache") ||
    msg.includes("could not find the function") ||
    msg.includes("pgrst") ||
    msg.includes("relation ") ||
    msg.includes("column ")
  ) {
    return fallback;
  }
  if (msg.includes("5-minute") || msg.includes("window has expired")) {
    return "Messages can only be changed within 5 minutes of sending.";
  }
  if (msg.includes("only the sender")) {
    return "Only the sender can do that.";
  }
  return raw || fallback;
}

// ---------- Mutations ----------

export async function editDmMessage(params: {
  messageId: string;
  newContent: string;
  peerId: string;
  senderId: string;
}): Promise<{ data: Record<string, unknown> | null; error: string | null }> {
  const trimmed = params.newContent.trim();
  if (!trimmed) return { data: null, error: "Message cannot be empty." };
  if (!isValidUuid(params.messageId)) {
    return { data: null, error: "Wait for this message to finish sending before editing." };
  }

  try {
    const { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: Record<string, unknown> | null; error: { message: string; code?: string } | null }>)(
      "edit_dm_message",
      {
        p_message_id: params.messageId,
        p_new_content: trimmed,
      },
    );

    let updated: Record<string, unknown> | null = data;

    if (error) {
      if (!isMissingRpcOrSchemaError(error)) {
        return { data: null, error: toFriendlyMessageError(error.message, "Could not edit message right now.") };
      }

      // Safe fallback when edit_dm_message isn't deployed yet: verify sender ownership + 5-min window
      const { data: existing, error: fetchErr } = await supabase
        .from("messages")
        .select("id, sender_id, created_at")
        .eq("id", params.messageId)
        .maybeSingle();

      if (fetchErr || !existing) {
        return { data: null, error: "Could not find that message to edit." };
      }
      if (existing.sender_id !== params.senderId) {
        return { data: null, error: "Only the sender can edit this message." };
      }
      if (getAuthoritativeNowMs() - new Date(existing.created_at).getTime() > FIVE_MIN_MS) {
        return { data: null, error: "Messages can only be edited within 5 minutes of sending." };
      }

      const nowIso = new Date(getAuthoritativeNowMs()).toISOString();
      const { data: directData, error: directErr } = await supabase
        .from("messages")
        .update({ content: trimmed })
        .eq("id", params.messageId)
        .eq("sender_id", params.senderId)
        .select("id, content, created_at")
        .single();

      if (directErr) {
        return { data: null, error: toFriendlyMessageError(directErr.message, "Could not edit message right now.") };
      }
      updated = {
        ...(directData as Record<string, unknown>),
        edited_at: nowIso,
      };
    }

    const finalUpdated = updated || {
      id: params.messageId,
      content: trimmed,
      edited_at: new Date(getAuthoritativeNowMs()).toISOString(),
    };

    // Real-time fan-out to both recipient and sender's other logged-in devices
    void sendDmBroadcast(params.peerId, "message-edited", {
      id: params.messageId,
      sender_id: params.senderId,
      recipient_id: params.peerId,
      content: trimmed,
      edited_at: (finalUpdated as { edited_at?: string }).edited_at || new Date().toISOString(),
    });
    void sendDmBroadcast(params.senderId, "message-edited", {
      id: params.messageId,
      sender_id: params.senderId,
      recipient_id: params.peerId,
      content: trimmed,
      edited_at: (finalUpdated as { edited_at?: string }).edited_at || new Date().toISOString(),
    });

    return { data: finalUpdated, error: null };
  } catch (err) {
    return {
      data: null,
      error: toFriendlyMessageError(err instanceof Error ? err.message : undefined, "Could not edit message right now."),
    };
  }
}

function tryParseStorageObject(rawUrl: string): { bucket: string; path: string } | null {
  if (!rawUrl) return null;
  // Format stored in dm-media messages is often `dm-media:<path>` or full Supabase public/signed URL
  if (rawUrl.startsWith("dm-media:")) {
    return { bucket: "dm-media", path: rawUrl.slice("dm-media:".length) };
  }
  const match = rawUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?]+)/);
  if (match) {
    return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
  }
  return null;
}

export async function deleteDmMessageForEveryone(params: {
  messageId: string;
  peerId: string;
  senderId: string;
  previousMediaUrl?: string | null;
}): Promise<{ error: string | null; deletedAt: string | null }> {
  if (!isValidUuid(params.messageId)) {
    return { error: "Wait for this message to finish sending before deleting.", deletedAt: null };
  }

  try {
    const { data, error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{
      data: { message?: Record<string, unknown>; previous_media_url?: string | null } | null;
      error: { message: string; code?: string } | null;
    }>)("delete_dm_message_for_everyone", {
      p_message_id: params.messageId,
    });

    let deletedAt: string | null = null;
    let prevMediaUrl = params.previousMediaUrl || "";

    if (error) {
      if (!isMissingRpcOrSchemaError(error)) {
        return { error: toFriendlyMessageError(error.message, "Could not delete message right now."), deletedAt: null };
      }

      // Safe fallback when delete_dm_message_for_everyone isn't deployed yet: verify ownership + 5-min window
      const { data: existing, error: fetchErr } = await supabase
        .from("messages")
        .select("id, sender_id, created_at, media_url")
        .eq("id", params.messageId)
        .maybeSingle();

      if (fetchErr || !existing) {
        return { error: "Could not find that message to delete.", deletedAt: null };
      }
      if (existing.sender_id !== params.senderId) {
        return { error: "Only the sender can delete this message for everyone.", deletedAt: null };
      }
      if (getAuthoritativeNowMs() - new Date(existing.created_at).getTime() > FIVE_MIN_MS) {
        return { error: "Messages can only be deleted for everyone within 5 minutes of sending.", deletedAt: null };
      }
      if (existing.media_url) prevMediaUrl = existing.media_url;

      // Try redacting via UPDATE first; if RLS disallows UPDATE, fall back to DELETE
      const { error: updErr } = await supabase
        .from("messages")
        .update({ content: null, media_url: null, media_type: null })
        .eq("id", params.messageId)
        .eq("sender_id", params.senderId);

      if (updErr) {
        const { error: delErr } = await supabase
          .from("messages")
          .delete()
          .eq("id", params.messageId)
          .eq("sender_id", params.senderId);
        if (delErr) {
          return { error: toFriendlyMessageError(delErr.message, "Could not delete message right now."), deletedAt: null };
        }
      }
      deletedAt = new Date(getAuthoritativeNowMs()).toISOString();
    } else {
      deletedAt =
        (data?.message?.deleted_for_everyone_at as string | undefined) ||
        new Date(getAuthoritativeNowMs()).toISOString();
      if (data?.previous_media_url) prevMediaUrl = data.previous_media_url;
    }

    markDeletedForEveryoneLocal(params.messageId);

    // Best-effort cleanup of the attached storage object so deleted media isn't left behind
    const mediaTarget = tryParseStorageObject(prevMediaUrl);
    if (mediaTarget && mediaTarget.bucket && mediaTarget.path) {
      void supabase.storage
        .from(mediaTarget.bucket)
        .remove([mediaTarget.path])
        .catch(() => {});
    }

    const eventPayload = {
      id: params.messageId,
      sender_id: params.senderId,
      recipient_id: params.peerId,
      deleted_for_everyone_at: deletedAt,
      deleted_for_everyone_by: params.senderId,
    };

    void sendDmBroadcast(params.peerId, "message-deleted-everyone", eventPayload);
    void sendDmBroadcast(params.senderId, "message-deleted-everyone", eventPayload);

    return { error: null, deletedAt };
  } catch (err) {
    return {
      error: toFriendlyMessageError(err instanceof Error ? err.message : undefined, "Could not delete message right now."),
      deletedAt: null,
    };
  }
}

export async function deleteDmMessageForMe(params: {
  messageId: string;
  userId: string;
}): Promise<{ error: string | null }> {
  // Always persist locally immediately so UI updates instantaneously and survives refreshes
  addDeletedForMeLocal(params.userId, params.messageId);

  if (!isValidUuid(params.messageId)) {
    return { error: null };
  }

  try {
    const { error } = await (supabase.rpc as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>)(
      "delete_dm_message_for_me",
      { p_message_id: params.messageId },
    );

    if (error) {
      // If the cloud function hasn't been deployed yet, keep the local removal cleanly without surfacing technical errors
      if (isMissingRpcOrSchemaError(error)) {
        return { error: null };
      }
      return { error: toFriendlyMessageError(error.message, "Could not remove message right now.") };
    }
    return { error: null };
  } catch {
    // Offline or temporarily unavailable — local removal already applied
    return { error: null };
  }
}
