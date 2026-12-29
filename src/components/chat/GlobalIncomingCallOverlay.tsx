import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Phone, Video, VolumeX, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { callService, type CallSignal } from "@/lib/callService";
import { ActiveCallModal } from "@/components/chat/ActiveCallModal";
import { triggerSuccessHaptic, triggerLightHaptic } from "@/lib/haptics";
import {
  consumePendingNativeCallAction,
  dismissNativeIncomingCall,
  stopNativeActiveCallService,
} from "@/lib/native/callBridge";

export function GlobalIncomingCallOverlay() {
  const { user } = useAuth();
  const [incomingCall, setIncomingCall] = useState<CallSignal | null>(null);
  const [ringMuted, setRingMuted] = useState(false);
  const [activeCallModal, setActiveCallModal] = useState<{
    open: boolean;
    peer: { id: string; handle: string; display_name: string; avatar_url: string | null };
    callType: "audio" | "video";
    callId: string;
    isInitiator: boolean;
  } | null>(null);

  const timeoutTimerRef = useRef<number | null>(null);
  const mutedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user) return;
    let alive = true;

    const loadMuted = async () => {
      try {
        const [{ data: mc }, { data: um }] = await Promise.all([
          supabase.from("muted_chats").select("peer_id").eq("owner_id", user.id),
          supabase.from("user_mutes").select("muted_user_id").eq("user_id", user.id),
        ]);
        if (!alive) return;
        const next = new Set<string>();
        (mc ?? []).forEach((r: { peer_id: string }) => next.add(r.peer_id));
        (um ?? []).forEach((r: { muted_user_id: string }) => next.add(r.muted_user_id));
        mutedRef.current = next;
      } catch {}
    };

    void loadMuted();

    const onLocalMute = () => void loadMuted();
    window.addEventListener("flick:chat-mute-changed", onLocalMute);
    window.addEventListener("flick:user-muted", onLocalMute);
    window.addEventListener("flick:user-unmuted", onLocalMute);

    return () => {
      alive = false;
      window.removeEventListener("flick:chat-mute-changed", onLocalMute);
      window.removeEventListener("flick:user-muted", onLocalMute);
      window.removeEventListener("flick:user-unmuted", onLocalMute);
    };
  }, [user]);

  useEffect(() => {
    if (!user) return;

    const onIncomingCall = (evt: Event) => {
      const signal = (evt as CustomEvent<CallSignal>).detail;
      if (!signal || signal.callerId === user.id) return;
      if (callService.isCallTerminated(signal.callId)) return;
      if (Date.now() - signal.createdAt > 40000) return;

      const isPeerMuted = mutedRef.current.has(signal.callerId);
      setRingMuted(isPeerMuted);
      callService.playIncomingRingtone({ muted: isPeerMuted });
      setIncomingCall(signal);

      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
      timeoutTimerRef.current = window.setTimeout(() => {
        setIncomingCall((current) => {
          if (current?.callId === signal.callId) {
            void callService.declineCall(signal, "timeout", user.id);
            return null;
          }
          return current;
        });
      }, 36000);
    };

    const onCallEndedOrDeclined = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (!p?.callId) return;
      callService.markCallTerminated(p.callId);
      setIncomingCall((current) => {
        if (current?.callId === p.callId) {
          callService.stopRingtone();
          return null;
        }
        return current;
      });
      setActiveCallModal((current) => {
        if (current?.callId === p.callId) {
          callService.stopRingtone();
          return null;
        }
        return current;
      });
    };

    const onMutePrefChanged = () => {
      callService.stopRingtone();
      setRingMuted(true);
    };

    const processPendingNativeAction = () => {
      const pending = consumePendingNativeCallAction();
      if (!pending || !user) return;
      if (pending.action === "end") {
        stopNativeActiveCallService();
        setActiveCallModal((current) => {
          if (current && (!pending.callId || current.callId === pending.callId)) {
            void callService.endCall(current.callId, current.peer.id, 0, {
              callType: current.callType,
              currentUserId: user.id,
              isInitiator: current.isInitiator,
            });
            return null;
          }
          return current;
        });
        return;
      }

      const signal: CallSignal = {
        callId: pending.callId,
        callerId: pending.callerId || "",
        callerName: pending.callerName || "Flick User",
        callerHandle: pending.callerHandle || "",
        callerAvatar: pending.callerAvatar || null,
        recipientId: user.id,
        callType: pending.callType === "video" ? "video" : "audio",
        status: pending.action === "answer" ? "accepted" : "declined",
        createdAt: pending.createdAt || Date.now(),
      };

      if (pending.action === "decline") {
        setIncomingCall(null);
        void callService.declineCall(signal, "declined", user.id);
        return;
      }

      if (pending.action === "answer" && signal.callerId) {
        if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
        setIncomingCall(null);
        void callService.answerCall(signal);
        setActiveCallModal({
          open: true,
          peer: {
            id: signal.callerId,
            display_name: signal.callerName,
            handle: signal.callerHandle,
            avatar_url: signal.callerAvatar || null,
          },
          callType: signal.callType,
          callId: signal.callId,
          isInitiator: false,
        });
      }
    };

    processPendingNativeAction();

    window.addEventListener("flick:incoming-call-signal", onIncomingCall);
    window.addEventListener("flick:call-signal-ended", onCallEndedOrDeclined);
    window.addEventListener("flick:call-signal-declined", onCallEndedOrDeclined);
    window.addEventListener("flick:native-call-action", processPendingNativeAction);
    window.addEventListener("flick:system-resume", processPendingNativeAction);
    window.addEventListener("flick:sound-pref-updated", onMutePrefChanged);
    window.addEventListener("flick:voice-pref-updated", onMutePrefChanged);

    return () => {
      window.removeEventListener("flick:incoming-call-signal", onIncomingCall);
      window.removeEventListener("flick:call-signal-ended", onCallEndedOrDeclined);
      window.removeEventListener("flick:call-signal-declined", onCallEndedOrDeclined);
      window.removeEventListener("flick:native-call-action", processPendingNativeAction);
      window.removeEventListener("flick:system-resume", processPendingNativeAction);
      window.removeEventListener("flick:sound-pref-updated", onMutePrefChanged);
      window.removeEventListener("flick:voice-pref-updated", onMutePrefChanged);
      callService.stopRingtone();
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    };
  }, [user]);

  const handleAccept = async () => {
    if (!incomingCall) return;
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    triggerSuccessHaptic();

    const signal = incomingCall;
    setIncomingCall(null);
    await callService.answerCall(signal);

    setActiveCallModal({
      open: true,
      peer: {
        id: signal.callerId,
        display_name: signal.callerName,
        handle: signal.callerHandle,
        avatar_url: signal.callerAvatar || null,
      },
      callType: signal.callType,
      callId: signal.callId,
      isInitiator: false,
    });
  };

  const handleDecline = async () => {
    if (!incomingCall) return;
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    triggerLightHaptic();

    const signal = incomingCall;
    setIncomingCall(null);
    await callService.declineCall(signal, "declined", user?.id);
  };

  const toggleSilenceRingtone = () => {
    callService.stopRingtone();
    setRingMuted(true);
  };

  return (
    <>
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {incomingCall && (
              <div className="fixed top-0 inset-x-0 pt-[max(0.9rem,env(safe-area-inset-top))] md:pt-6 z-[9999] pointer-events-none flex justify-center px-3 md:px-4">
                <motion.div
                  initial={{ opacity: 0, y: -40, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -32, scale: 0.94 }}
                  transition={{ type: "spring", damping: 28, stiffness: 360 }}
                  className="pointer-events-auto w-full max-w-md rounded-[22px] bg-[#0e0f11]/98 border border-white/10 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)] backdrop-blur-2xl overflow-hidden text-white"
                >
                  {/* Reference-inspired clean header */}
                  <div className="px-5 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span className="text-sm font-medium text-white/95">
                        {incomingCall.callType === "video" ? "Video Call" : "Audio Call"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {!ringMuted && (
                        <button
                          type="button"
                          onClick={toggleSilenceRingtone}
                          className="w-7 h-7 rounded-lg hover:bg-white/10 text-white/60 hover:text-white grid place-items-center transition"
                          title="Silence ringtone"
                          aria-label="Silence ringtone"
                        >
                          <VolumeX className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleDecline}
                        className="w-7 h-7 rounded-lg hover:bg-white/10 text-white/60 hover:text-white grid place-items-center transition"
                        aria-label="Dismiss call"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Reference-inspired horizontal caller row with rounded-square Red / Green actions */}
                  <div className="px-5 py-4 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="relative shrink-0">
                        <span className="absolute -inset-1 rounded-full bg-emerald-500/20 animate-ping" />
                        <Avatar
                          url={incomingCall.callerAvatar}
                          name={incomingCall.callerName}
                          size={48}
                        />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-white truncate leading-snug">
                          {incomingCall.callerName}
                        </h3>
                        <p className="text-xs text-white/60 truncate">
                          is calling you{ringMuted ? " · Silent" : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={handleDecline}
                        className="w-11 h-11 rounded-xl bg-[#f43f5e] hover:bg-[#e11d48] active:scale-95 text-white grid place-items-center shadow-lg shadow-rose-500/25 transition cursor-pointer"
                        aria-label="Decline call"
                        title="Decline"
                      >
                        <X className="w-5 h-5 stroke-[2.5]" />
                      </button>
                      <button
                        type="button"
                        onClick={handleAccept}
                        className="w-11 h-11 rounded-xl bg-[#10b981] hover:bg-[#059669] active:scale-95 text-white grid place-items-center shadow-lg shadow-emerald-500/25 transition cursor-pointer"
                        aria-label="Accept call"
                        title="Accept"
                      >
                        {incomingCall.callType === "video" ? (
                          <Video className="w-5 h-5" />
                        ) : (
                          <Phone className="w-5 h-5 fill-white" />
                        )}
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {activeCallModal && (
        <ActiveCallModal
          open={activeCallModal.open}
          peer={activeCallModal.peer}
          callType={activeCallModal.callType}
          callId={activeCallModal.callId}
          isInitiator={activeCallModal.isInitiator}
          onClose={() => {
            dismissNativeIncomingCall(activeCallModal.callId);
            stopNativeActiveCallService();
            setActiveCallModal(null);
          }}
        />
      )}
    </>
  );
}
