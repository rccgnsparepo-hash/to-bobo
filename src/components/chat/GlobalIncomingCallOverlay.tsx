import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Phone, PhoneOff, Video, VolumeX } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { callService, type CallSignal } from "@/lib/callService";
import { ActiveCallModal } from "@/components/chat/ActiveCallModal";
import { triggerSuccessHaptic, triggerLightHaptic } from "@/lib/haptics";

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

  // Keep a lightweight set of muted peers so incoming calls from muted chats don't ring audibly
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

  // Listen to incoming call events bridged from the single dm-events-${userId} channel in realtimeNotifications.ts
  useEffect(() => {
    if (!user) return;

    const onIncomingCall = (evt: Event) => {
      const signal = (evt as CustomEvent<CallSignal>).detail;
      if (!signal || signal.callerId === user.id) return;

      // Ignore stale call signals (> 35 seconds old)
      if (Date.now() - signal.createdAt > 35000) return;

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
      }, 35000);
    };

    const onCallEndedOrDeclined = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (!p?.callId) return;
      setIncomingCall((current) => {
        if (current?.callId === p.callId) {
          callService.stopRingtone();
          return null;
        }
        return current;
      });
    };

    const onMutePrefChanged = () => {
      // Immediately stop ringtone if the user mutes sound/voice while ringing
      callService.stopRingtone();
      setRingMuted(true);
    };

    window.addEventListener("flick:incoming-call-signal", onIncomingCall);
    window.addEventListener("flick:call-signal-ended", onCallEndedOrDeclined);
    window.addEventListener("flick:call-signal-declined", onCallEndedOrDeclined);
    window.addEventListener("flick:sound-pref-updated", onMutePrefChanged);
    window.addEventListener("flick:voice-pref-updated", onMutePrefChanged);

    return () => {
      window.removeEventListener("flick:incoming-call-signal", onIncomingCall);
      window.removeEventListener("flick:call-signal-ended", onCallEndedOrDeclined);
      window.removeEventListener("flick:call-signal-declined", onCallEndedOrDeclined);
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
      <AnimatePresence>
        {incomingCall && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xl">
            <motion.div
              initial={{ scale: 0.85, opacity: 0, y: 30 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.85, opacity: 0, y: 30 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              className="w-full max-w-sm rounded-[32px] bg-gradient-to-b from-zinc-900 via-zinc-950 to-black border border-white/15 p-6 shadow-2xl flex flex-col items-center text-center relative overflow-hidden"
            >
              <div className="absolute -top-24 -left-24 w-48 h-48 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-24 -right-24 w-48 h-48 bg-rose-500/20 rounded-full blur-3xl pointer-events-none" />

              {!ringMuted && (
                <button
                  type="button"
                  onClick={toggleSilenceRingtone}
                  className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 grid place-items-center transition"
                  title="Silence ringtone"
                  aria-label="Silence ringtone"
                >
                  <VolumeX className="w-4 h-4" />
                </button>
              )}

              <div className="relative mb-5 mt-2">
                <span className="absolute inset-0 rounded-full bg-emerald-500/25 animate-ping duration-1000" />
                <span className="absolute -inset-2 rounded-full border border-emerald-500/40 animate-pulse" />
                <Avatar
                  url={incomingCall.callerAvatar}
                  name={incomingCall.callerName}
                  size={88}
                  ring
                />
              </div>

              <div className="space-y-1 mb-6">
                <h3 className="text-xl font-extrabold text-white tracking-tight">
                  {incomingCall.callerName}
                </h3>
                <p className="text-xs text-muted-foreground font-mono">
                  @{incomingCall.callerHandle}
                </p>
                <div className="pt-2 flex items-center justify-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    {incomingCall.callType === "video" ? (
                      <Video className="w-3.5 h-3.5 animate-pulse" />
                    ) : (
                      <Phone className="w-3.5 h-3.5 animate-pulse" />
                    )}
                    <span>
                      Incoming {incomingCall.callType === "video" ? "Video" : "Voice"} Call
                      {ringMuted ? " (Silent)" : "…"}
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-center gap-6 w-full pt-2">
                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleDecline}
                    className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white grid place-items-center shadow-lg shadow-rose-600/30 transition cursor-pointer"
                    aria-label="Decline Call"
                  >
                    <PhoneOff className="w-7 h-7" />
                  </button>
                  <span className="text-[11px] font-bold text-zinc-400">Decline</span>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleAccept}
                    className="w-16 h-16 rounded-full bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-white grid place-items-center shadow-lg shadow-emerald-500/30 transition cursor-pointer animate-bounce"
                    aria-label="Accept Call"
                  >
                    {incomingCall.callType === "video" ? (
                      <Video className="w-7 h-7" />
                    ) : (
                      <Phone className="w-7 h-7" />
                    )}
                  </button>
                  <span className="text-[11px] font-bold text-emerald-400">Accept</span>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {activeCallModal && (
        <ActiveCallModal
          open={activeCallModal.open}
          peer={activeCallModal.peer}
          callType={activeCallModal.callType}
          callId={activeCallModal.callId}
          isInitiator={activeCallModal.isInitiator}
          onClose={() => {
            setActiveCallModal(null);
          }}
        />
      )}
    </>
  );
}
