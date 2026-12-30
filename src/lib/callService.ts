/**
 * Real-Time Call Service for Flick
 * Coordinates signaling, call history notifications, and inline DM call log messages.
 * Media transport itself runs separately over WebRTC (STUN/TURN/ICE/DTLS-SRTP).
 */

import { supabase } from "@/integrations/supabase/client";
import { sendDmBroadcast } from "@/lib/dmBroadcast";
import { notificationAudio } from "@/lib/notificationAudio";
import { soundEngine } from "@/lib/soundEngine";
import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import { createLoopingAudio } from "@/lib/audioAssets";
import { encodeCallMessage, type CallLogPayload } from "@/lib/callMessage";
import { getCallPrefs, getCallVibrationPattern } from "@/lib/callPrefs";
import { notify } from "@/lib/notify";
import {
  dismissNativeIncomingCall,
  isNativeCallBridgeAvailable,
  silenceNativeIncomingRinger,
  startNativeActiveCallService,
  stopNativeActiveCallService,
} from "@/lib/native/callBridge";

export type CallType = "audio" | "video";
export type CallStatus = "ringing" | "accepted" | "declined" | "ended" | "busy";

export interface CallSignal {
  callId: string;
  callerId: string;
  callerName: string;
  callerHandle: string;
  callerAvatar?: string | null;
  recipientId: string;
  callType: CallType;
  status: CallStatus;
  createdAt: number;
}

/**
 * Subscribe to a call signaling channel, send an event with ACK for lifecycle events,
 * then remove the temporary channel. Supabase drops broadcasts on unsubscribed channels.
 */
async function sendCallChannelEvent(
  callId: string,
  event: string,
  payload: Record<string, unknown>,
  critical = false
): Promise<void> {
  if (!callId) return;
  const ch = supabase.channel(`space:call:${callId}`, {
    config: { broadcast: { ack: critical, self: false } },
  });
  try {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      const timer = window.setTimeout(finish, critical ? 2200 : 1200);
      ch.subscribe((status) => {
        if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          window.clearTimeout(timer);
          finish();
        }
      });
    });
    let res = await ch.send({
      type: "broadcast",
      event,
      payload,
    });
    if (critical && res !== "ok") {
      for (const delay of [200, 500]) {
        await new Promise((r) => window.setTimeout(r, delay));
        res = await ch.send({ type: "broadcast", event, payload });
        if (res === "ok") break;
      }
    }
  } catch (err) {
    console.warn(`[callService] Failed to send ${event} on call ${callId}:`, err);
  } finally {
    void supabase.removeChannel(ch);
  }
}

class CallService {
  private activeCall: CallSignal | null = null;
  private ringInterval: number | null = null;
  private ringingActive = false;
  private incomingRingAudio = createLoopingAudio("incomingCall", 0.85);
  private terminatedCallIds = new Set<string>();
  private loggedChatCallIds = new Set<string>();
  private answeringCallIds = new Set<string>();

  constructor() {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("flick:logged_call_ids_v1");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            parsed.slice(-80).forEach((id) => {
              if (typeof id === "string") this.loggedChatCallIds.add(id);
            });
          }
        }
      } catch {}
    }
  }

  private persistLoggedCallIds(): void {
    if (typeof window === "undefined") return;
    try {
      const list = Array.from(this.loggedChatCallIds).slice(-80);
      this.loggedChatCallIds = new Set(list);
      localStorage.setItem("flick:logged_call_ids_v1", JSON.stringify(list));
    } catch {}
  }

  public getActiveCall(): CallSignal | null {
    return this.activeCall;
  }

  public isCallTerminated(callId?: string): boolean {
    if (!callId) return false;
    return this.terminatedCallIds.has(callId);
  }

  public markCallTerminated(callId?: string): void {
    if (!callId) return;
    this.terminatedCallIds.add(callId);
    if (this.terminatedCallIds.size > 150) {
      const oldest = this.terminatedCallIds.values().next().value;
      if (oldest) this.terminatedCallIds.delete(oldest);
    }
  }

  /**
   * Insert a single structured call-event message inside the pair's DM thread.
   * Deduplicated per callId so both caller and callee never create duplicate entries.
   */
  public async recordCallChatMessage(params: {
    callId: string;
    callerId: string;
    recipientId: string;
    callType: CallType;
    status: CallLogPayload["status"];
    durationSec: number;
  }): Promise<void> {
    if (!params.callId || !params.callerId || !params.recipientId) return;
    if (params.callerId === params.recipientId) return;
    if (this.loggedChatCallIds.has(params.callId)) return;
    this.loggedChatCallIds.add(params.callId);

    const encoded = encodeCallMessage({
      callId: params.callId,
      callType: params.callType,
      status: params.status,
      durationSec: params.durationSec,
      callerId: params.callerId,
    });

    try {
      // Check if already logged in DB (guards against cross-device double-logging)
      const { data: existing } = await supabase
        .from("messages")
        .select("id")
        .or(
          `and(sender_id.eq.${params.callerId},recipient_id.eq.${params.recipientId}),and(sender_id.eq.${params.recipientId},recipient_id.eq.${params.callerId})`
        )
        .ilike("content", `%${params.callId}%`)
        .limit(1);

      if (existing && existing.length > 0) return;

      const { data: inserted, error } = await supabase
        .from("messages")
        .insert({
          sender_id: params.callerId,
          recipient_id: params.recipientId,
          content: encoded,
          media_type: null,
          media_url: null,
          expires_at: null,
        })
        .select("id, sender_id, recipient_id, content, created_at")
        .maybeSingle();

      if (error) {
        console.warn("[callService] Could not insert call chat entry (retrying once):", error.message);
        await new Promise((r) => window.setTimeout(r, 900));
        const retry = await supabase
          .from("messages")
          .insert({
            sender_id: params.callerId,
            recipient_id: params.recipientId,
            content: encoded,
            media_type: null,
            media_url: null,
            expires_at: null,
          })
          .select("id, sender_id, recipient_id, content, created_at")
          .maybeSingle();
        if (retry.error || !retry.data) {
          this.loggedChatCallIds.delete(params.callId);
          return;
        }
        this.persistLoggedCallIds();
        window.dispatchEvent(new CustomEvent("flick:dm-message-updated", { detail: retry.data }));
        void sendDmBroadcast(params.recipientId, "new-message", retry.data as Record<string, unknown>);
        void sendDmBroadcast(params.callerId, "new-message", retry.data as Record<string, unknown>);
        return;
      }

      this.persistLoggedCallIds();
      if (inserted) {
        // Notify both local UI and remote peer so the chat updates live
        window.dispatchEvent(new CustomEvent("flick:dm-message-updated", { detail: inserted }));
        void sendDmBroadcast(params.recipientId, "new-message", inserted as Record<string, unknown>);
        void sendDmBroadcast(params.callerId, "new-message", inserted as Record<string, unknown>);
      }
    } catch {
      this.loggedChatCallIds.delete(params.callId);
    }
  }

  /**
   * Start an outgoing call to any user
   */
  public async initiateCall(
    caller: { id: string; name: string; handle: string; avatarUrl?: string | null },
    recipient: { id: string; name: string; handle: string; avatarUrl?: string | null },
    callType: CallType
  ): Promise<CallSignal> {
    const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const signal: CallSignal = {
      callId,
      callerId: caller.id,
      callerName: caller.name,
      callerHandle: caller.handle,
      callerAvatar: caller.avatarUrl,
      recipientId: recipient.id,
      callType,
      status: "ringing",
      createdAt: Date.now(),
    };

    // Clear any stale previous ringing call so ghost overlays never block a fresh call
    if (this.activeCall && this.activeCall.status === "ringing") {
      this.markCallTerminated(this.activeCall.callId);
      this.stopRingtone();
    }

    this.activeCall = signal;

    // 1. Send instant real-time broadcast to recipient's personal dm-events channel
    await sendDmBroadcast(recipient.id, "incoming-call", { ...signal });

    // 2. Also send to dedicated call channel (critical ACK delivery)
    void sendCallChannelEvent(callId, "call:signal", { ...signal }, true);

    // 3. Send high-priority OneSignal/FCM native incoming-call wakeup (signalling ONLY, never SDP/ICE/media!)
    void notify({
      kind: "call_invite",
      title: `Incoming ${callType} call`,
      message: `${caller.name || caller.handle || "Someone"} is calling you on Flick`,
      actor: {
        id: caller.id,
        display_name: caller.name || "Flick User",
        handle: caller.handle || "",
        avatar_url: caller.avatarUrl ?? null,
      },
      data: {
        call_event: "invite",
        call_id: callId,
        call_type: callType,
        expires_at: Date.now() + 45_000,
      },
      recipients: [recipient.id],
      url: `/messages/${caller.id}`,
      dedupe_id: `call_invite:${callId}`,
    });

    // Notify local caller UI
    window.dispatchEvent(new CustomEvent("flick:call-started", { detail: signal }));

    return signal;
  }

  /**
   * Recipient answers the incoming call (guarded against rapid double-taps).
   * Also notifies any other devices signed into the recipient's account to stop ringing.
   */
  public async answerCall(signal: CallSignal): Promise<void> {
    if (this.isCallTerminated(signal.callId)) return;
    if (this.answeringCallIds.has(signal.callId)) return;
    this.answeringCallIds.add(signal.callId);

    this.stopRingtone();
    dismissNativeIncomingCall(signal.callId);
    startNativeActiveCallService({
      callerName: signal.callerName,
      callType: signal.callType,
      callId: signal.callId,
      callerId: signal.callerId,
    });
    const accepted: CallSignal = { ...signal, status: "accepted" };
    this.activeCall = accepted;

    // Cross-device conflict protection: silence/dismiss any other device logged into recipient's account
    if (accepted.recipientId) {
      void notify({
        kind: "call_answered",
        actor: {
          id: accepted.recipientId,
          display_name: "Flick Call",
        },
        data: {
          call_event: "answered",
          call_id: accepted.callId,
          call_type: accepted.callType,
        },
        recipients: [accepted.recipientId],
        url: `/messages/${accepted.callerId}`,
        dedupe_id: `call_answered:${accepted.callId}`,
      });
    }

    await Promise.all([
      sendDmBroadcast(accepted.callerId, "call-accepted", {
        callId: accepted.callId,
        peerId: accepted.recipientId,
      }),
      accepted.recipientId
        ? sendDmBroadcast(accepted.recipientId, "call-answered", {
            callId: accepted.callId,
            peerId: accepted.recipientId,
          })
        : Promise.resolve(),
      sendCallChannelEvent(
        accepted.callId,
        "call:accepted",
        {
          callId: accepted.callId,
          peerId: accepted.recipientId,
        },
        true
      ),
    ]);

    window.dispatchEvent(new CustomEvent("flick:call-accepted", { detail: accepted }));
  }

  /**
   * Silence incoming ringer & vibration (native + web) without declining or dismissing the alert.
   */
  public silenceIncomingCall(callId?: string): void {
    this.stopRingtone();
    silenceNativeIncomingRinger(callId);
  }

  /**
   * Persist a real call event in Supabase `notifications` for missed-call alerts
   * and cross-device call history without needing a separate calls table.
   */
  private async recordCallNotification(params: {
    userId: string;
    actorId: string;
    callId: string;
    callType: CallType;
    status: "missed" | "declined" | "ended";
    direction: "incoming" | "outgoing";
    durationSec?: number;
    peerName?: string;
    peerHandle?: string;
    markRead?: boolean;
  }): Promise<void> {
    if (!params.userId) return;
    const kindLabel = params.callType === "video" ? "Video call" : "Voice call";
    const title =
      params.status === "missed"
        ? `Missed ${kindLabel.toLowerCase()}`
        : params.status === "declined"
          ? `${kindLabel} declined`
          : `${kindLabel} ended`;

    const dur = Math.max(0, Math.round(params.durationSec || 0));
    const mins = Math.floor(dur / 60);
    const secs = dur % 60;
    const durText = dur > 0 ? `${mins > 0 ? `${mins}m ` : ""}${secs}s` : "";
    const body =
      params.direction === "outgoing"
        ? params.status === "missed"
          ? "No answer"
          : params.status === "declined"
            ? "Declined"
            : durText
              ? `Duration · ${durText}`
              : "Call ended"
        : params.status === "missed"
          ? `${params.peerName || "Someone"} tried to reach you`
          : params.status === "declined"
            ? "Missed call"
            : durText
              ? `Duration · ${durText}`
              : "Call ended";

    try {
      await supabase.from("notifications").insert({
        user_id: params.userId,
        actor_id: params.actorId || null,
        kind: "call",
        title,
        body,
        url: params.actorId ? `/messages/${params.actorId}` : "/space?tab=calls",
        read_at: params.markRead ? new Date().toISOString() : null,
        data: {
          call_id: params.callId,
          call_type: params.callType,
          status: params.status,
          direction: params.direction,
          duration_sec: dur,
          peer_id: params.actorId,
          peer_name: params.peerName || null,
          peer_handle: params.peerHandle || null,
        },
      });
      window.dispatchEvent(new Event("flick:call-history-updated"));
      window.dispatchEvent(new Event("flick:notifications-updated"));
    } catch {
      /* offline or RLS restricted — don't break call teardown */
    }
  }

  /**
   * Recipient declines or caller cancels an incoming/ringing call
   */
  public async declineCall(
    signal: CallSignal,
    reason = "declined",
    actorUserId?: string
  ): Promise<void> {
    this.stopRingtone();
    this.markCallTerminated(signal.callId);
    dismissNativeIncomingCall(signal.callId);
    stopNativeActiveCallService();

    const declined: CallSignal = { ...signal, status: "declined" };
    if (this.activeCall?.callId === declined.callId) {
      this.activeCall = null;
    }

    const isCallerCancel = Boolean(actorUserId && actorUserId === declined.callerId);
    const targetPeerId = isCallerCancel ? declined.recipientId : declined.callerId;
    const isMissed = reason === "timeout" || isCallerCancel;

    if (targetPeerId) {
      void notify({
        kind: isCallerCancel ? "call_cancel" : "call_end",
        actor: {
          id: actorUserId || declined.recipientId,
          display_name: declined.callerName,
        },
        data: {
          call_event: isCallerCancel ? "cancel" : "end",
          call_id: declined.callId,
          call_type: declined.callType,
        },
        recipients: [targetPeerId],
        url: `/messages/${actorUserId || declined.callerId}`,
        dedupe_id: `call_cancel:${declined.callId}:${isCallerCancel ? "caller" : "peer"}`,
      });
    }

    await Promise.all([
      targetPeerId
        ? sendDmBroadcast(targetPeerId, "call-declined", {
            callId: declined.callId,
            reason,
          })
        : Promise.resolve(),
      sendCallChannelEvent(
        declined.callId,
        "call:declined",
        {
          callId: declined.callId,
          reason,
        },
        true
      ),
      // Missed-call alert for the recipient (unread in their notification bell)
      isMissed && declined.recipientId
        ? this.recordCallNotification({
            userId: declined.recipientId,
            actorId: declined.callerId,
            callId: declined.callId,
            callType: declined.callType,
            status: "missed",
            direction: "incoming",
            peerName: declined.callerName,
            peerHandle: declined.callerHandle,
            markRead: false,
          })
        : Promise.resolve(),
      // History entry for the caller (always read, outgoing — never triggers an alert)
      declined.callerId
        ? this.recordCallNotification({
            userId: declined.callerId,
            actorId: declined.recipientId,
            callId: declined.callId,
            callType: declined.callType,
            status: isMissed ? "missed" : "declined",
            direction: "outgoing",
            markRead: true,
          })
        : Promise.resolve(),
      // Inline chat log entry inside the DM conversation
      this.recordCallChatMessage({
        callId: declined.callId,
        callerId: declined.callerId,
        recipientId: declined.recipientId,
        callType: declined.callType,
        status: isMissed ? "missed" : "declined",
        durationSec: 0,
      }),
    ]);

    window.dispatchEvent(new CustomEvent("flick:call-declined", { detail: declined }));
  }

  /**
   * Ends an active call from either party
   */
  public async endCall(
    callId: string,
    peerId: string,
    durationSec = 0,
    meta?: {
      callType?: CallType;
      currentUserId?: string;
      isInitiator?: boolean;
      callerName?: string;
      callerHandle?: string;
      reason?: string;
    }
  ): Promise<void> {
    this.stopRingtone();
    this.markCallTerminated(callId);
    dismissNativeIncomingCall(callId);
    stopNativeActiveCallService();

    const prev = this.activeCall?.callId === callId ? this.activeCall : null;
    if (prev) {
      this.activeCall = null;
    }

    const callType: CallType = meta?.callType ?? prev?.callType ?? "audio";
    const isCallerSide = Boolean(meta?.isInitiator);
    const wasNeverAnswered = durationSec <= 0 && (isCallerSide || prev?.status === "ringing");
    const myId = meta?.currentUserId;
    const callerId = isCallerSide ? myId || prev?.callerId || "" : peerId || prev?.callerId || "";
    const recipientId = isCallerSide ? peerId || prev?.recipientId || "" : myId || prev?.recipientId || "";

    if (peerId) {
      void notify({
        kind: wasNeverAnswered && isCallerSide ? "call_cancel" : "call_end",
        actor: {
          id: myId || callerId,
          display_name: meta?.callerName || prev?.callerName || "Flick User",
        },
        data: {
          call_event: wasNeverAnswered && isCallerSide ? "cancel" : "end",
          call_id: callId,
          call_type: callType,
        },
        recipients: [peerId],
        url: `/messages/${myId || callerId}`,
        dedupe_id: `call_end:${callId}:${myId || "peer"}`,
      });
    }

    await Promise.all([
      peerId
        ? sendDmBroadcast(peerId, "call-ended", {
            callId,
            durationSec,
            reason: meta?.reason || "ended",
          })
        : Promise.resolve(),
      sendCallChannelEvent(
        callId,
        "call:ended",
        {
          callId,
          durationSec,
          reason: meta?.reason || "ended",
        },
        true
      ),
      myId
        ? this.recordCallNotification({
            userId: myId,
            actorId: peerId,
            callId,
            callType,
            status: wasNeverAnswered ? "missed" : "ended",
            direction: isCallerSide ? "outgoing" : "incoming",
            durationSec,
            markRead: true,
          })
        : Promise.resolve(),
      // Only send an unread missed-call alert to the RECIPIENT when the caller hung up before answer
      peerId && isCallerSide && wasNeverAnswered
        ? this.recordCallNotification({
            userId: peerId,
            actorId: myId || "",
            callId,
            callType,
            status: "missed",
            direction: "incoming",
            durationSec: 0,
            peerName: meta?.callerName || prev?.callerName,
            peerHandle: meta?.callerHandle || prev?.callerHandle,
            markRead: false,
          })
        : Promise.resolve(),
      // Record inline call event inside the DM chat thread (deduplicated per callId)
      callerId && recipientId
        ? this.recordCallChatMessage({
            callId,
            callerId,
            recipientId,
            callType,
            status: wasNeverAnswered ? "missed" : "ended",
            durationSec,
          })
        : Promise.resolve(),
    ]);

    window.dispatchEvent(
      new CustomEvent("flick:call-ended", { detail: { callId, durationSec } })
    );
  }

  /**
   * Play looping incoming call ringtone while respecting Call Settings prefs & native APK ownership.
   * On Android APK, FlickCallManager already runs a single controlled MediaPlayer + distinct
   * voice/video VibrationEffect, so we avoid starting a second overlapping web audio/vibration loop.
   */
  public playIncomingRingtone(options?: { muted?: boolean; callType?: CallType }): void {
    if (typeof window === "undefined") return;
    this.stopRingtone();

    if (options?.muted || isNativeCallBridgeAvailable()) {
      return;
    }

    const prefs = getCallPrefs();
    if (!prefs.ringtoneEnabled && !prefs.vibrationEnabled) {
      return;
    }
    if (!isNotificationCategoryEnabled("message") && !prefs.ringtoneEnabled) {
      return;
    }

    this.ringingActive = true;
    const pattern = getCallVibrationPattern(
      options?.callType === "video" ? "video" : "audio",
      prefs.videoVibrateDistinct,
    );

    const buzz = () => {
      if (!this.ringingActive || !prefs.vibrationEnabled) return;
      if ("vibrate" in navigator) {
        try {
          navigator.vibrate(pattern);
        } catch {}
      }
    };

    if (prefs.ringtoneEnabled && soundEngine.isSoundEnabled()) {
      void this.incomingRingAudio.start(0.85).then((ok) => {
        if (!ok && this.ringingActive && prefs.ringtoneEnabled && soundEngine.isSoundEnabled()) {
          soundEngine.play("message_received");
        }
      });
    }

    if (prefs.vibrationEnabled) {
      buzz();
      this.ringInterval = window.setInterval(buzz, 2800);
    }
  }

  public stopRingtone(): void {
    this.ringingActive = false;
    if (this.ringInterval !== null) {
      window.clearInterval(this.ringInterval);
      this.ringInterval = null;
    }
    this.incomingRingAudio.stop();
    try {
      notificationAudio.stopVoice();
    } catch {}
    if (typeof window !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(0);
      } catch {}
    }
  }
}

export const callService = new CallService();
