/**
 * Encodes and parses structured call-history events stored inline in the DM `messages` table.
 * Format: [FLICK_CALL|{...json}]
 * Ensures missed, declined, cancelled, and completed calls always appear inside their chat thread.
 */

export const CALL_MSG_PREFIX = "[FLICK_CALL|";

export interface CallLogPayload {
  callId: string;
  callType: "audio" | "video";
  status: "missed" | "declined" | "ended" | "cancelled";
  durationSec: number;
  callerId: string;
}

export function encodeCallMessage(payload: CallLogPayload): string {
  const safe: CallLogPayload = {
    callId: payload.callId,
    callType: payload.callType === "video" ? "video" : "audio",
    status: payload.status,
    durationSec: Math.max(0, Math.round(payload.durationSec || 0)),
    callerId: payload.callerId,
  };
  return `${CALL_MSG_PREFIX}${JSON.stringify(safe)}]`;
}

export function parseCallMessage(content: string | null | undefined): CallLogPayload | null {
  if (!content || !content.startsWith(CALL_MSG_PREFIX) || !content.endsWith("]")) {
    return null;
  }
  try {
    const raw = content.slice(CALL_MSG_PREFIX.length, -1);
    const obj = JSON.parse(raw) as Partial<CallLogPayload>;
    if (!obj || typeof obj.callId !== "string" || typeof obj.callerId !== "string") {
      return null;
    }
    return {
      callId: obj.callId,
      callType: obj.callType === "video" ? "video" : "audio",
      status:
        obj.status === "missed" ||
        obj.status === "declined" ||
        obj.status === "cancelled" ||
        obj.status === "ended"
          ? obj.status
          : "ended",
      durationSec: typeof obj.durationSec === "number" ? Math.max(0, Math.round(obj.durationSec)) : 0,
      callerId: obj.callerId,
    };
  } catch {
    return null;
  }
}

export function formatCallDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec || 0));
  if (total <= 0) return "";
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

export function formatCallSnippet(payload: CallLogPayload, viewerId?: string): string {
  const label = payload.callType === "video" ? "Video call" : "Voice call";
  const isOutgoing = viewerId ? payload.callerId === viewerId : false;
  const dur = formatCallDuration(payload.durationSec);

  if (payload.status === "missed" || payload.status === "cancelled") {
    return isOutgoing ? `${label} · No answer` : `Missed ${label.toLowerCase()}`;
  }
  if (payload.status === "declined") {
    return isOutgoing ? `${label} · Declined` : `Declined ${label.toLowerCase()}`;
  }
  return dur ? `${label} · ${dur}` : `${label} ended`;
}
