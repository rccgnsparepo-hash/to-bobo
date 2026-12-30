import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Loader2,
  MessageSquare,
  Phone,
  PhoneOff,
  User,
  Video,
  VolumeX,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { callService, type CallSignal } from "@/lib/callService";
import { callSessionManager } from "@/lib/callSessionManager";
import { useCallPrefs } from "@/lib/callPrefs";
import { PersistentCallOverlay } from "@/components/chat/PersistentCallOverlay";
import { triggerSuccessHaptic, triggerLightHaptic } from "@/lib/haptics";
import { consumePendingNativeCallAction } from "@/lib/native/callBridge";

export function GlobalIncomingCallOverlay() {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { prefs } = useCallPrefs();
  const [incomingCall, setIncomingCall] = useState<CallSignal | null>(null);
  const [ringMuted, setRingMuted] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const timeoutTimerRef = useRef<number | null>(null);
  const mutedRef = useRef<Set<string>>(new Set());
  const profileRef = useRef(profile);
  const acceptingRef = useRef<string | null>(null);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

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

    const getActor = () => ({
      id: user.id,
      display_name: profileRef.current?.display_name || "Flick User",
      handle: profileRef.current?.handle || "",
      avatar_url: profileRef.current?.avatar_url ?? null,
    });

    const onIncomingCall = (evt: Event) => {
      const signal = (evt as CustomEvent<CallSignal>).detail;
      if (!signal || signal.callerId === user.id) return;
      if (callService.isCallTerminated(signal.callId)) return;
      if (Date.now() - signal.createdAt > 40000) return;

      // Prevent duplicate incoming call screen if already ringing or active for the same call
      const currentSnap = callSessionManager.getSnapshot();
      if (currentSnap.active && currentSnap.callId === signal.callId) return;

      const isPeerMuted = mutedRef.current.has(signal.callerId);
      setRingMuted(isPeerMuted);
      setAcceptingId(null);
      acceptingRef.current = null;
      callService.playIncomingRingtone({ muted: isPeerMuted, callType: signal.callType });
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
      }, 42000);
    };

    const onCallDismissSignal = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (!p?.callId) return;
      callService.markCallTerminated(p.callId);
      if (acceptingRef.current === p.callId) {
        acceptingRef.current = null;
        setAcceptingId(null);
      }
      setIncomingCall((current) => {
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
        const snap = callSessionManager.getSnapshot();
        if (snap.active && (!pending.callId || snap.callId === pending.callId)) {
          callSessionManager.endCallByUser();
        }
        return;
      }

      if (pending.action === "silence") {
        callService.silenceIncomingCall(pending.callId);
        setRingMuted(true);
        return;
      }

      if (pending.action === "open_chat") {
        callService.silenceIncomingCall(pending.callId);
        setRingMuted(true);
        if (pending.callerId) {
          navigate(`/messages/${pending.callerId}`);
        }
        return;
      }

      if (pending.action === "open_profile") {
        callService.silenceIncomingCall(pending.callId);
        setRingMuted(true);
        if (pending.callerHandle) {
          navigate(`/u/${pending.callerHandle.replace(/^@+/, "")}`);
        } else if (pending.callerId) {
          navigate(`/messages/${pending.callerId}`);
        }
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
        if (acceptingRef.current === signal.callId) return;
        acceptingRef.current = signal.callId;
        if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
        setIncomingCall(null);
        // Attach session immediately so Connecting UI renders without waiting for network ACK
        callSessionManager.acceptIncomingCall(getActor(), signal);
        void callService.answerCall(signal);
      }
    };

    processPendingNativeAction();

    window.addEventListener("flick:incoming-call-signal", onIncomingCall);
    window.addEventListener("flick:call-signal-ended", onCallDismissSignal);
    window.addEventListener("flick:call-signal-declined", onCallDismissSignal);
    window.addEventListener("flick:call-answered-elsewhere", onCallDismissSignal);
    window.addEventListener("flick:native-call-action", processPendingNativeAction);
    window.addEventListener("flick:system-resume", processPendingNativeAction);
    window.addEventListener("flick:sound-pref-updated", onMutePrefChanged);
    window.addEventListener("flick:voice-pref-updated", onMutePrefChanged);

    return () => {
      window.removeEventListener("flick:incoming-call-signal", onIncomingCall);
      window.removeEventListener("flick:call-signal-ended", onCallDismissSignal);
      window.removeEventListener("flick:call-signal-declined", onCallDismissSignal);
      window.removeEventListener("flick:call-answered-elsewhere", onCallDismissSignal);
      window.removeEventListener("flick:native-call-action", processPendingNativeAction);
      window.removeEventListener("flick:system-resume", processPendingNativeAction);
      window.removeEventListener("flick:sound-pref-updated", onMutePrefChanged);
      window.removeEventListener("flick:voice-pref-updated", onMutePrefChanged);
      callService.stopRingtone();
      if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    };
  }, [user, navigate]);

  const handleAccept = async () => {
    if (!incomingCall || !user) return;
    if (acceptingRef.current === incomingCall.callId) return;
    acceptingRef.current = incomingCall.callId;
    setAcceptingId(incomingCall.callId);

    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    triggerSuccessHaptic();

    const signal = incomingCall;
    callService.silenceIncomingCall(signal.callId);
    setIncomingCall(null);

    callSessionManager.acceptIncomingCall(
      {
        id: user.id,
        display_name: profile?.display_name || "Flick User",
        handle: profile?.handle || "",
        avatar_url: profile?.avatar_url ?? null,
      },
      signal,
    );
    await callService.answerCall(signal);
  };

  const handleDecline = async () => {
    if (!incomingCall) return;
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    triggerLightHaptic();

    const signal = incomingCall;
    setIncomingCall(null);
    setAcceptingId(null);
    acceptingRef.current = null;
    await callService.declineCall(signal, "declined", user?.id);
  };

  const handleSilence = () => {
    if (!incomingCall) return;
    triggerLightHaptic();
    callService.silenceIncomingCall(incomingCall.callId);
    setRingMuted(true);
  };

  const handleOpenChat = () => {
    if (!incomingCall) return;
    callService.silenceIncomingCall(incomingCall.callId);
    setRingMuted(true);
    navigate(`/messages/${incomingCall.callerId}`);
  };

  const handleOpenProfile = () => {
    if (!incomingCall) return;
    callService.silenceIncomingCall(incomingCall.callId);
    setRingMuted(true);
    if (incomingCall.callerHandle) {
      navigate(`/u/${incomingCall.callerHandle.replace(/^@+/, "")}`);
    } else {
      navigate(`/messages/${incomingCall.callerId}`);
    }
  };

  const isVideo = incomingCall?.callType === "video";
  const isFullscreenStyle = prefs.incomingPopupStyle === "fullscreen";
  const isAccepting = Boolean(incomingCall && acceptingId === incomingCall.callId);

  return (
    <>
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {incomingCall && isFullscreenStyle && (
              <motion.div
                key="incoming-fullscreen"
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={{ duration: 0.22 }}
                className="fixed inset-0 z-[99999] flex flex-col items-center justify-between px-6 pt-[max(3.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))] text-white select-none"
                style={{
                  background: isVideo
                    ? "linear-gradient(180deg, #0b1929 0%, #09090b 52%, #050506 100%)"
                    : "linear-gradient(180deg, #141c09 0%, #09090b 52%, #050506 100%)",
                }}
              >
                <div className="flex flex-col items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[11px] font-bold tracking-[0.14em] uppercase border ${
                      isVideo
                        ? "bg-sky-500/15 text-sky-300 border-sky-400/35"
                        : "bg-snap/15 text-snap border-snap/35"
                    }`}
                  >
                    {isVideo ? <Video className="w-3.5 h-3.5" /> : <Phone className="w-3.5 h-3.5" />}
                    <span>{isVideo ? "Flick Video Call" : "Flick Voice Call"}</span>
                  </span>
                </div>

                <div className="flex flex-col items-center text-center">
                  <div className="relative mb-6">
                    <span
                      className={`absolute -inset-6 rounded-full animate-ping opacity-20 ${
                        isVideo ? "bg-sky-400" : "bg-snap"
                      }`}
                    />
                    <span
                      className={`absolute -inset-3 rounded-full border-2 animate-pulse ${
                        isVideo ? "border-sky-400/40" : "border-snap/40"
                      }`}
                    />
                    <Avatar
                      url={incomingCall.callerAvatar}
                      name={incomingCall.callerName}
                      size={112}
                      ring
                    />
                  </div>
                  <h2 className="text-3xl font-bold tracking-tight text-white">
                    {incomingCall.callerName}
                  </h2>
                  {incomingCall.callerHandle && (
                    <p className="text-sm text-white/60 mt-1">
                      @{incomingCall.callerHandle.replace(/^@+/, "")}
                    </p>
                  )}
                  <p
                    className={`text-sm font-semibold mt-3 ${
                      isVideo ? "text-sky-300" : "text-snap"
                    }`}
                  >
                    {ringMuted
                      ? "Ringer silenced · Tap Accept to join"
                      : isVideo
                        ? "Incoming video call · Ringing…"
                        : "Incoming voice call · Ringing…"}
                  </p>
                </div>

                <div className="w-full max-w-sm space-y-5">
                  <div className="grid grid-cols-3 gap-2.5">
                    <button
                      type="button"
                      onClick={handleSilence}
                      disabled={ringMuted}
                      className={`py-2.5 px-2 rounded-2xl border text-xs font-semibold flex flex-col items-center gap-1 transition ${
                        ringMuted
                          ? "bg-white/5 border-white/10 text-white/40"
                          : "bg-white/10 hover:bg-white/15 border-white/15 text-white"
                      }`}
                    >
                      <VolumeX className="w-4 h-4" />
                      <span>{ringMuted ? "Silenced" : "Silence"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenChat}
                      className="py-2.5 px-2 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex flex-col items-center gap-1 transition"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>Message</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenProfile}
                      className="py-2.5 px-2 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white flex flex-col items-center gap-1 transition"
                    >
                      <User className="w-4 h-4" />
                      <span>Profile</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => void handleDecline()}
                      disabled={isAccepting}
                      className="h-16 rounded-2xl bg-rose-500 hover:bg-rose-600 active:scale-[0.98] disabled:opacity-60 text-white font-bold text-base flex items-center justify-center gap-2.5 shadow-xl shadow-rose-500/25 transition"
                    >
                      <PhoneOff className="w-5 h-5" />
                      <span>Decline</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAccept()}
                      disabled={isAccepting}
                      className="h-16 rounded-2xl bg-emerald-500 hover:bg-emerald-600 active:scale-[0.98] disabled:opacity-75 text-white font-bold text-base flex items-center justify-center gap-2.5 shadow-xl shadow-emerald-500/25 transition"
                    >
                      {isAccepting ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      ) : isVideo ? (
                        <Video className="w-5 h-5" />
                      ) : (
                        <Phone className="w-5 h-5 fill-white" />
                      )}
                      <span>{isAccepting ? "Accepting…" : isVideo ? "Accept Video" : "Accept Call"}</span>
                    </button>
                  </div>
                </div>
              </motion.div>
            )}

            {incomingCall && !isFullscreenStyle && (
              <div
                key="incoming-banner"
                className="fixed top-0 inset-x-0 pt-[max(0.85rem,env(safe-area-inset-top))] md:pt-5 z-[99999] pointer-events-none flex justify-center px-3 md:px-4"
              >
                <motion.div
                  initial={{ opacity: 0, y: -44, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -36, scale: 0.94 }}
                  transition={{ type: "spring", damping: 28, stiffness: 360 }}
                  className="pointer-events-auto w-full max-w-md rounded-[22px] bg-[#0e0f11]/98 border border-white/15 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.88)] backdrop-blur-2xl overflow-hidden text-white"
                >
                  <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2 border-b border-white/[0.08]">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full animate-pulse ${
                          isVideo ? "bg-sky-400" : "bg-snap"
                        }`}
                      />
                      <span className="text-xs font-bold tracking-wide uppercase text-white/90">
                        {isVideo ? "Incoming Video Call" : "Incoming Voice Call"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleSilence}
                        disabled={ringMuted}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium text-white/80 disabled:opacity-45 flex items-center gap-1"
                        title="Silence ringer"
                      >
                        <VolumeX className="w-3 h-3" />
                        <span>{ringMuted ? "Silent" : "Silence"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenChat}
                        className="w-7 h-7 rounded-lg hover:bg-white/10 text-white/75 grid place-items-center"
                        title="Open chat"
                        aria-label="Open chat"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenProfile}
                        className="w-7 h-7 rounded-lg hover:bg-white/10 text-white/75 grid place-items-center"
                        title="Open profile"
                        aria-label="Open profile"
                      >
                        <User className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        <span
                          className={`absolute -inset-1 rounded-full animate-ping opacity-35 ${
                            isVideo ? "bg-sky-400" : "bg-snap"
                          }`}
                        />
                        <Avatar
                          url={incomingCall.callerAvatar}
                          name={incomingCall.callerName}
                          size={48}
                        />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-white truncate leading-snug">
                          {incomingCall.callerName}
                        </h3>
                        <p className="text-xs text-white/60 truncate">
                          {incomingCall.callerHandle
                            ? `@${incomingCall.callerHandle.replace(/^@+/, "")}`
                            : "Calling you on Flick"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDecline()}
                        disabled={isAccepting}
                        className="h-11 px-3 rounded-xl bg-rose-500 hover:bg-rose-600 active:scale-95 text-white flex items-center gap-1.5 text-xs font-bold shadow-lg shadow-rose-500/25 transition"
                        aria-label="Decline call"
                      >
                        <PhoneOff className="w-4 h-4" />
                        <span className="hidden sm:inline">Decline</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAccept()}
                        disabled={isAccepting}
                        className="h-11 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white flex items-center gap-1.5 text-xs font-bold shadow-lg shadow-emerald-500/25 transition"
                        aria-label="Accept call"
                      >
                        {isAccepting ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : isVideo ? (
                          <Video className="w-4 h-4" />
                        ) : (
                          <Phone className="w-4 h-4 fill-white" />
                        )}
                        <span>{isAccepting ? "…" : "Accept"}</span>
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )}

      {/* Globally mounted persistent call overlay — survives ALL Flick route navigation */}
      <PersistentCallOverlay />
    </>
  );
}
