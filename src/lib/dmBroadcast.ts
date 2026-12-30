import { supabase } from "@/integrations/supabase/client";
import { recordUserActivity } from "@/lib/presence";

type RealtimeChannel = ReturnType<typeof supabase.channel>;
const activeSendChannels = new Map<string, RealtimeChannel>();

export type DmBroadcastEvent =
  | "new-message"
  | "message-edited"
  | "message-deleted-everyone"
  | "messages-read"
  | "user-typing"
  | "duel-invite"
  | "duel-response"
  | "duel-tap"
  | "incoming-call"
  | "call-accepted"
  | "call-answered"
  | "call-declined"
  | "call-ended";

export interface DuelInvitePayload {
  challengerId: string;
  challengerName: string;
  challengerHandle: string;
  challengerAvatar?: string | null;
  duelId: string;
  timestamp: string;
}

export interface DuelResponsePayload {
  duelId: string;
  challengerId: string;
  opponentId: string;
  accepted: boolean;
  reason?: string;
}

/**
 * Sends a real-time broadcast to a user's personal channel (instant notification / typing / live duels).
 * Caches channel connections and automatically reconnects if channel state dropped.
 */
export async function sendDmBroadcast(
  recipientId: string,
  event: DmBroadcastEvent,
  payload: Record<string, unknown>
): Promise<void> {
  if (!recipientId) return;
  const senderId = (payload.sender_id || payload.senderId || payload.challengerId || payload.opponentId) as string | undefined;
  if (senderId) {
    recordUserActivity(senderId);
  }

  const channelName = `dm-events-${recipientId}`;
  let ch = activeSendChannels.get(channelName);

  const isCriticalCallEvent =
    event === "incoming-call" ||
    event === "call-accepted" ||
    event === "call-answered" ||
    event === "call-declined" ||
    event === "call-ended";

  // If channel is missing or closed/errored, rebuild and subscribe
  const isJoined = ch && ch.state === "joined";

  const ensureSubscribed = async (target: RealtimeChannel): Promise<boolean> => {
    if (target.state === "joined") return true;
    return await new Promise<boolean>((resolve) => {
      let resolved = false;
      const done = (ok: boolean) => {
        if (!resolved) {
          resolved = true;
          resolve(ok);
        }
      };

      const timeoutMs = isCriticalCallEvent ? 1800 : 600;
      const timer = setTimeout(() => done(target.state === "joined"), timeoutMs);

      target.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          clearTimeout(timer);
          done(true);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          clearTimeout(timer);
          done(false);
        }
      });
    });
  };

  if (!ch || !isJoined) {
    if (ch && ch.state !== "joining") {
      try {
        void supabase.removeChannel(ch);
      } catch {}
      activeSendChannels.delete(channelName);
      ch = undefined;
    }

    if (!ch) {
      ch = supabase.channel(channelName, {
        config: {
          broadcast: { ack: isCriticalCallEvent, self: false },
        },
      });
      activeSendChannels.set(channelName, ch);
    }

    await ensureSubscribed(ch);
  }

  try {
    const res = await ch.send({
      type: "broadcast",
      event,
      payload,
    });
    if (isCriticalCallEvent && res !== "ok") {
      // One short retry after brief pause for transient mobile network hiccups
      await new Promise((r) => setTimeout(r, 250));
      await ch.send({
        type: "broadcast",
        event,
        payload,
      });
    }
  } catch (err) {
    console.warn(`[dmBroadcast] Broadcast send error for ${event} to ${recipientId}:`, err);
  }
}
