import { supabase } from "@/integrations/supabase/client";
import { notify } from "@/lib/notify";
import { sendDmBroadcast } from "@/lib/dmBroadcast";
import { enqueueOutboxMessage } from "@/lib/offlineManager";

export interface QuickReplyActor {
  id: string;
  display_name?: string | null;
  handle?: string | null;
  avatar_url?: string | null;
}

export async function handleLockScreenQuickReply(params: {
  recipientId: string;
  replyText: string;
  actor: QuickReplyActor;
}): Promise<{ ok: boolean; queued?: boolean; error?: string }> {
  const { recipientId, actor } = params;
  const content = params.replyText.trim();
  if (!recipientId || !actor?.id || !content) {
    return { ok: false, error: "Missing reply text or recipient" };
  }

  const localId = `local-qr-${crypto.randomUUID()}`;
  const isOffline = typeof navigator !== "undefined" && !navigator.onLine;

  if (isOffline) {
    enqueueOutboxMessage({
      localId,
      senderId: actor.id,
      recipientId,
      content,
      createdAt: new Date().toISOString(),
    });
    return { ok: true, queued: true };
  }

  const { data, error } = await supabase
    .from("messages")
    .insert({
      sender_id: actor.id,
      recipient_id: recipientId,
      content,
    })
    .select("*")
    .single();

  if (error || !data) {
    enqueueOutboxMessage({
      localId,
      senderId: actor.id,
      recipientId,
      content,
      createdAt: new Date().toISOString(),
      lastError: error?.message || "Send failed",
    });
    return { ok: false, queued: true, error: error?.message };
  }

  const senderTag = actor.handle
    ? `@${actor.handle}`
    : actor.display_name || actor.id.slice(0, 8);

  notify({
    kind: "message",
    title: `${senderTag} · New Chat`,
    message: content.slice(0, 120),
    actor: {
      id: actor.id,
      display_name: actor.display_name || "User",
      handle: actor.handle || "user",
      avatar_url: actor.avatar_url ?? undefined,
    },
    data: { recipient_id: recipientId, senderId: actor.id, is_camera_flick: false },
    recipients: [recipientId],
    url: `/messages/${actor.id}`,
    dedupe_id: `message:${actor.id}:${data.id}`,
  });

  void sendDmBroadcast(recipientId, "new-message", {
    id: data.id,
    sender_id: actor.id,
    recipient_id: recipientId,
    content,
    media_type: null,
    media_url: null,
    senderName: actor.display_name || actor.handle || "Someone",
    senderHandle: actor.handle || "user",
    senderAvatar: actor.avatar_url ?? null,
  });

  return { ok: true };
}

export async function markThreadReadFromNotification(params: {
  senderId: string;
  currentUserId: string;
}): Promise<boolean> {
  if (!params.senderId || !params.currentUserId) return false;
  try {
    const { error } = await supabase
      .from("messages")
      .update({ read_at: new Date().toISOString() })
      .eq("sender_id", params.senderId)
      .eq("recipient_id", params.currentUserId)
      .is("read_at", null);
    if (!error) {
      window.dispatchEvent(new Event("flick:dm-unread-updated"));
      window.dispatchEvent(new Event("flick:dm-messages-read"));
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}
