import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Volume2,
  VolumeX,
  Minimize2,
  Maximize2,
  Sparkles,
  Wifi,
  RefreshCw,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { callService } from "@/lib/callService";
import { soundEngine } from "@/lib/soundEngine";

export type CallType = "audio" | "video";

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface ActiveCallModalProps {
  open: boolean;
  peer: {
    id: string;
    handle: string;
    display_name: string;
    avatar_url: string | null;
  };
  callType: CallType;
  callId?: string;
  isInitiator?: boolean;
  onClose: (durationSeconds?: number) => void;
}

export function ActiveCallModal({
  open,
  peer,
  callType: initialType,
  callId,
  isInitiator = true,
  onClose,
}: ActiveCallModalProps) {
  const { user } = useAuth();
  const [callType, setCallType] = useState<CallType>(initialType);
  const [status, setStatus] = useState<"ringing" | "connecting" | "connected">(() =>
    isInitiator ? "ringing" : "connecting"
  );
  const [reconnecting, setReconnecting] = useState(false);
  const [quality, setQuality] = useState<{ level: "good" | "fair" | "poor"; rttMs: number | null } | null>(null);
  const [duration, setDuration] = useState(0);
  const [micMuted, setMicMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(initialType === "audio");
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [peerMicMuted, setPeerMicMuted] = useState(false);
  const [peerVideoOff, setPeerVideoOff] = useState(initialType === "audio");
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const timerRef = useRef<number | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const channelReadyRef = useRef(false);
  const offerSentRef = useRef(false);
  const endedRef = useRef(false);
  const durationRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const peerIdRef = useRef(peer.id);
  const callIdRef = useRef(callId);
  const speakerMutedRef = useRef(speakerMuted);
  const callTypeRef = useRef(callType);
  const userIdRef = useRef(user?.id);
  const isInitiatorRef = useRef(isInitiator);
  const reconnectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    callTypeRef.current = callType;
  }, [callType]);

  useEffect(() => {
    userIdRef.current = user?.id;
  }, [user?.id]);

  useEffect(() => {
    isInitiatorRef.current = isInitiator;
  }, [isInitiator]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    peerIdRef.current = peer.id;
  }, [peer.id]);

  useEffect(() => {
    callIdRef.current = callId;
  }, [callId]);

  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.muted = speakerMuted;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = speakerMuted;
    }
  }, [speakerMuted]);

  const stopMediaAndPeer = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((t) => t.stop());
      remoteStreamRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    pendingCandidatesRef.current = [];
    offerSentRef.current = false;
    setHasRemoteVideo(false);
  }, []);

  const closeOnce = useCallback(
    (notifyRemote: boolean, toastText?: string) => {
      if (endedRef.current) return;
      endedRef.current = true;
      const finalSec = durationRef.current;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      stopMediaAndPeer();
      if (notifyRemote && callIdRef.current && peerIdRef.current) {
        void callService.endCall(callIdRef.current, peerIdRef.current, finalSec, {
          callType: callTypeRef.current,
          currentUserId: userIdRef.current,
          isInitiator: isInitiatorRef.current,
        });
      } else {
        callService.stopRingtone();
      }
      if (toastText) toast(toastText);
      onCloseRef.current(finalSec);
    },
    [stopMediaAndPeer]
  );

  // Sync initial state whenever modal opens
  useEffect(() => {
    if (open) {
      endedRef.current = false;
      offerSentRef.current = false;
      setCallType(initialType);
      setVideoOff(initialType === "audio");
      setPeerVideoOff(initialType === "audio");
      setPeerMicMuted(false);
      setMicMuted(false);
      setSpeakerMuted(false);
      setStatus(isInitiator ? "ringing" : "connecting");
      setReconnecting(false);
      setQuality(null);
      setDuration(0);
      durationRef.current = 0;
      setMinimized(false);
      setHasRemoteVideo(false);
    }
  }, [open, initialType, isInitiator, callId]);

  const sendOnCallChannel = useCallback((event: string, payload: Record<string, unknown>) => {
    const ch = channelRef.current;
    if (!ch || !channelReadyRef.current) return;
    void ch.send({ type: "broadcast", event, payload });
  }, []);

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {}
    }
  }, []);

  const attachRemoteStream = useCallback((stream: MediaStream) => {
    remoteStreamRef.current = stream;
    const hasVideo = stream.getVideoTracks().some((t) => t.readyState === "live" && t.enabled);
    setHasRemoteVideo(hasVideo);

    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = stream;
      remoteVideoRef.current.muted = speakerMutedRef.current;
      void remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = stream;
      remoteAudioRef.current.muted = speakerMutedRef.current;
      void remoteAudioRef.current.play().catch(() => {});
    }
  }, []);

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        sendOnCallChannel("webrtc:ice-candidate", {
          candidate: evt.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (evt) => {
      const [stream] = evt.streams;
      if (stream) {
        attachRemoteStream(stream);
      } else if (evt.track) {
        const s = remoteStreamRef.current || new MediaStream();
        s.addTrack(evt.track);
        attachRemoteStream(s);
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        if (reconnectTimerRef.current) {
          window.clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        setReconnecting(false);
        setStatus("connected");
      } else if (pc.connectionState === "disconnected") {
        setReconnecting(true);
        try {
          pc.restartIce();
          if (isInitiatorRef.current && !endedRef.current) {
            void pc.createOffer({ iceRestart: true }).then(async (offer) => {
              await pc.setLocalDescription(offer);
              sendOnCallChannel("webrtc:offer", { sdp: pc.localDescription });
            }).catch(() => {});
          }
        } catch {}
        if (!reconnectTimerRef.current) {
          reconnectTimerRef.current = window.setTimeout(() => {
            if (!endedRef.current && pcRef.current?.connectionState !== "connected") {
              closeOnce(false, "Call disconnected.");
            }
          }, 15000);
        }
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        if (!endedRef.current) {
          closeOnce(false, "Call connection closed.");
        }
      }
    };

    pcRef.current = pc;
    return pc;
  }, [attachRemoteStream, closeOnce, sendOnCallChannel]);

  const createAndSendOffer = useCallback(async () => {
    if (offerSentRef.current || endedRef.current) return;
    const pc = ensurePeerConnection();
    offerSentRef.current = true;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendOnCallChannel("webrtc:offer", { sdp: pc.localDescription });
    } catch (err) {
      offerSentRef.current = false;
      console.warn("[ActiveCallModal] Failed to create WebRTC offer:", err);
    }
  }, [ensurePeerConnection, sendOnCallChannel]);

  // Outgoing Web Audio ringback tone (respects mute setting)
  useEffect(() => {
    if (!open || status !== "ringing" || !isInitiator) return;

    let cancelled = false;
    let ctx: AudioContext | null = null;
    let ringInterval: number | null = null;

    const startRingback = () => {
      if (!soundEngine.isSoundEnabled()) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();

        const playRing = () => {
          if (cancelled || !ctx || ctx.state === "closed" || !soundEngine.isSoundEnabled()) return;
          try {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(440, ctx.currentTime);
            gain.gain.setValueAtTime(0.04, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.1);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 1.1);
          } catch {}
        };

        playRing();
        ringInterval = window.setInterval(playRing, 3000);
      } catch {}
    };

    startRingback();

    return () => {
      cancelled = true;
      if (ringInterval !== null) window.clearInterval(ringInterval);
      if (ctx) {
        try {
          void ctx.close();
        } catch {}
      }
    };
  }, [open, status, isInitiator]);

  // Acquire local MediaStream (Camera & Microphone)
  useEffect(() => {
    if (!open) return;

    let cancelled = false;

    async function initMedia() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          toast.info("Microphone/camera not available on this device.");
          return;
        }

        const wantVideo = initialType === "video";
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: wantVideo
            ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }
            : false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        localStreamRef.current = stream;
        if (localVideoRef.current && wantVideo) {
          localVideoRef.current.srcObject = stream;
        }

        // Attach tracks if RTCPeerConnection already exists
        if (pcRef.current) {
          const pc = pcRef.current;
          stream.getTracks().forEach((track) => {
            const exists = pc.getSenders().some((s) => s.track?.kind === track.kind);
            if (!exists) pc.addTrack(track, stream);
          });
        }

        // If recipient just joined, signal readiness so initiator sends WebRTC offer
        if (!isInitiator && channelReadyRef.current) {
          sendOnCallChannel("call:ready", { peerId: peerIdRef.current });
        }
      } catch (err) {
        console.warn("Could not access camera/mic:", err);
        toast.info("Microphone or camera permission not granted.");
      }
    }

    void initMedia();

    return () => {
      cancelled = true;
      stopMediaAndPeer();
    };
  }, [open, initialType, isInitiator, sendOnCallChannel, stopMediaAndPeer]);

  // Single stable real-time call signaling + WebRTC channel (NO duration dependency!)
  useEffect(() => {
    if (!open || !callId) return;

    channelReadyRef.current = false;
    const ch = supabase.channel(`space:call:${callId}`, {
      config: { broadcast: { ack: false, self: false } },
    });

    ch.on("broadcast", { event: "call:accepted" }, () => {
      setStatus("connecting");
      soundEngine.play("call_connect");
      if (isInitiator) {
        void createAndSendOffer();
      }
    })
      .on("broadcast", { event: "call:ready" }, () => {
        if (isInitiator) {
          setStatus("connecting");
          void createAndSendOffer();
        }
      })
      .on("broadcast", { event: "webrtc:offer" }, async ({ payload }) => {
        const sdp = (payload as { sdp?: RTCSessionDescriptionInit })?.sdp;
        if (!sdp) return;
        try {
          const pc = ensurePeerConnection();
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendOnCallChannel("webrtc:answer", { sdp: pc.localDescription });
          setStatus("connected");
        } catch (err) {
          console.warn("[ActiveCallModal] Error handling WebRTC offer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:answer" }, async ({ payload }) => {
        const sdp = (payload as { sdp?: RTCSessionDescriptionInit })?.sdp;
        if (!sdp || !pcRef.current) return;
        try {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingCandidates(pcRef.current);
          setStatus("connected");
        } catch (err) {
          console.warn("[ActiveCallModal] Error handling WebRTC answer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:ice-candidate" }, async ({ payload }) => {
        const candidate = (payload as { candidate?: RTCIceCandidateInit })?.candidate;
        if (!candidate) return;
        const pc = ensurePeerConnection();
        if (pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {}
        } else {
          pendingCandidatesRef.current.push(candidate);
        }
      })
      .on("broadcast", { event: "call:media-state" }, ({ payload }) => {
        const p = payload as { micMuted?: boolean; videoOff?: boolean };
        if (typeof p.micMuted === "boolean") setPeerMicMuted(p.micMuted);
        if (typeof p.videoOff === "boolean") {
          setPeerVideoOff(p.videoOff);
          setHasRemoteVideo(!p.videoOff);
        }
      })
      .on("broadcast", { event: "call:declined" }, () => {
        soundEngine.play("call_disconnect");
        closeOnce(false, "User was unavailable or declined the call.");
      })
      .on("broadcast", { event: "call:ended" }, () => {
        soundEngine.play("call_disconnect");
        closeOnce(false, "Call ended by peer.");
      })
      .subscribe((subStatus) => {
        if (subStatus === "SUBSCRIBED") {
          channelReadyRef.current = true;
          if (!isInitiator) {
            sendOnCallChannel("call:ready", { peerId: peerIdRef.current });
          }
        }
      });

    channelRef.current = ch;

    // Fallback listeners bridged from dm-events-${userId} so hangup/accept never gets missed
    const onAcceptedEvent = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (p?.callId === callId) {
        setStatus("connecting");
        if (isInitiator) void createAndSendOffer();
      }
    };
    const onDeclinedEvent = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (p?.callId === callId) {
        soundEngine.play("call_disconnect");
        closeOnce(false, "User was unavailable or declined the call.");
      }
    };
    const onEndedEvent = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (p?.callId === callId) {
        soundEngine.play("call_disconnect");
        closeOnce(false, "Call ended by peer.");
      }
    };

    window.addEventListener("flick:call-signal-accepted", onAcceptedEvent);
    window.addEventListener("flick:call-signal-declined", onDeclinedEvent);
    window.addEventListener("flick:call-signal-ended", onEndedEvent);

    return () => {
      channelReadyRef.current = false;
      window.removeEventListener("flick:call-signal-accepted", onAcceptedEvent);
      window.removeEventListener("flick:call-signal-declined", onDeclinedEvent);
      window.removeEventListener("flick:call-signal-ended", onEndedEvent);
      void supabase.removeChannel(ch);
      channelRef.current = null;
    };
  }, [
    open,
    callId,
    isInitiator,
    closeOnce,
    createAndSendOffer,
    ensurePeerConnection,
    flushPendingCandidates,
    sendOnCallChannel,
  ]);

  // Duration Timer
  useEffect(() => {
    if (status === "connected") {
      timerRef.current = window.setInterval(() => {
        setDuration((d) => d + 1);
      }, 1000);
    } else if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [status]);

  // Live WebRTC connection quality indicator (RTT latency + packet loss)
  useEffect(() => {
    if (!open || status !== "connected") {
      setQuality(null);
      return;
    }

    let cancelled = false;
    const sample = async () => {
      const pc = pcRef.current;
      if (!pc || cancelled) return;
      try {
        const stats = await pc.getStats();
        let rttSec: number | null = null;
        let packetsLost = 0;
        let packetsReceived = 0;

        stats.forEach((report) => {
          if (
            report.type === "candidate-pair" &&
            (report as RTCIceCandidatePairStats).state === "succeeded" &&
            typeof (report as RTCIceCandidatePairStats).currentRoundTripTime === "number"
          ) {
            rttSec = (report as RTCIceCandidatePairStats).currentRoundTripTime!;
          }
          if (report.type === "inbound-rtp") {
            const inbound = report as RTCInboundRtpStreamStats;
            if (typeof inbound.packetsLost === "number") packetsLost += Math.max(0, inbound.packetsLost);
            if (typeof inbound.packetsReceived === "number") packetsReceived += Math.max(0, inbound.packetsReceived);
          }
        });

        const rttMs = rttSec !== null ? Math.round(rttSec * 1000) : null;
        const lossRatio = packetsReceived + packetsLost > 0 ? packetsLost / (packetsReceived + packetsLost) : 0;
        const level: "good" | "fair" | "poor" =
          lossRatio > 0.05 || (rttMs !== null && rttMs > 350)
            ? "poor"
            : lossRatio > 0.02 || (rttMs !== null && rttMs > 150)
              ? "fair"
              : "good";

        if (!cancelled) {
          setQuality({ level, rttMs });
        }
      } catch {}
    };

    void sample();
    const id = window.setInterval(() => void sample(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [open, status]);

  // Toggle Microphone (real-time track + broadcast to peer)
  const toggleMic = () => {
    const nextMuted = !micMuted;
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    setMicMuted(nextMuted);
    sendOnCallChannel("call:media-state", { micMuted: nextMuted, videoOff });
    toast.info(nextMuted ? "Microphone muted" : "Microphone unmuted");
  };

  // Toggle Camera (upgrades audio call or toggles video track + broadcasts state)
  const toggleVideo = async () => {
    if (callType === "audio") {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        });
        const [videoTrack] = videoStream.getVideoTracks();
        if (!videoTrack) return;

        if (!localStreamRef.current) {
          localStreamRef.current = new MediaStream([videoTrack]);
        } else {
          localStreamRef.current.addTrack(videoTrack);
        }

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
        }

        if (pcRef.current) {
          pcRef.current.addTrack(videoTrack, localStreamRef.current);
          const offer = await pcRef.current.createOffer();
          await pcRef.current.setLocalDescription(offer);
          sendOnCallChannel("webrtc:offer", { sdp: pcRef.current.localDescription });
        }

        setCallType("video");
        setVideoOff(false);
        sendOnCallChannel("call:media-state", { micMuted, videoOff: false });
        toast.success("Camera switched on");
      } catch {
        toast.error("Camera permission denied");
      }
    } else {
      const nextVideoOff = !videoOff;
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((track) => {
          track.enabled = !nextVideoOff;
        });
      }
      setVideoOff(nextVideoOff);
      sendOnCallChannel("call:media-state", { micMuted, videoOff: nextVideoOff });
      toast.info(nextVideoOff ? "Video paused" : "Video enabled");
    }
  };

  const toggleSpeaker = () => {
    const nextMuted = !speakerMuted;
    setSpeakerMuted(nextMuted);
    toast.info(nextMuted ? "Speaker muted" : "Speaker unmuted");
  };

  const handleEndCall = () => {
    const formatted = formatCallDuration(durationRef.current);
    soundEngine.play("call_disconnect");
    closeOnce(true, `Call ended · ${formatted}`);
  };

  const formatCallDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const s = sec % 60;
    return `${mins.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  if (!open) return null;

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[10000] pointer-events-none flex items-center justify-center p-3 md:p-6 select-none font-sans">
        {/* Hidden remote audio element ensures voice plays even in audio-only or minimized mode */}
        <audio ref={remoteAudioRef} autoPlay playsInline muted={speakerMuted} />

        {!minimized && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/90 backdrop-blur-2xl pointer-events-auto"
          />
        )}

        <motion.div
          layout
          initial={{ scale: 0.9, opacity: 0, y: 20 }}
          animate={{
            scale: 1,
            opacity: 1,
            y: 0,
            width: minimized ? 280 : "100%",
            maxWidth: minimized ? 280 : 540,
            height: minimized ? 140 : 660,
          }}
          exit={{ scale: 0.85, opacity: 0, y: 30 }}
          transition={{ type: "spring", stiffness: 350, damping: 30 }}
          className={`pointer-events-auto relative rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col ${
            minimized
              ? "fixed bottom-5 right-5 bg-card/95 border-snap/40 z-[10001]"
              : "bg-gradient-to-b from-neutral-900 via-neutral-950 to-black max-h-[92vh] w-full"
          }`}
        >
          {/* Top Bar */}
          <div className="px-5 pt-4 pb-2 flex items-center justify-between z-20">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${reconnecting ? "bg-amber-400 animate-ping" : "bg-snap animate-pulse"}`} />
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {reconnecting
                  ? "Reconnecting…"
                  : callType === "video"
                    ? "Flick Video"
                    : "Flick Voice"}
              </span>
              {!reconnecting && quality && (
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-lg border ${
                    quality.level === "good"
                      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                      : quality.level === "fair"
                        ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                        : "bg-rose-500/15 text-rose-400 border-rose-500/30"
                  }`}
                  title="Live connection quality"
                >
                  <Wifi className="w-3 h-3" />
                  <span className="capitalize">{quality.level}</span>
                  {quality.rttMs !== null && <span className="font-mono">{quality.rttMs}ms</span>}
                </span>
              )}
              {reconnecting && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-400">
                  <RefreshCw className="w-3 h-3 animate-spin" />
                </span>
              )}
              {peerMicMuted && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-400 ml-1">
                  <MicOff className="w-3 h-3" /> Muted
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setMinimized((m) => !m)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 grid place-items-center text-white transition"
                title={minimized ? "Expand" : "Minimize"}
              >
                {minimized ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {minimized ? (
            <div className="flex-1 p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar url={peer.avatar_url} name={peer.display_name} size={42} ring />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">{peer.display_name}</div>
                  <div className="text-xs text-snap font-medium tabular-nums">
                    {status === "connected" ? formatCallDuration(duration) : status}
                  </div>
                </div>
              </div>
              <button
                onClick={handleEndCall}
                className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-700 text-white grid place-items-center shadow-lg shrink-0"
                aria-label="End call"
              >
                <PhoneOff className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <>
              <div className="flex-1 relative flex flex-col items-center justify-center p-6 text-center z-10 overflow-hidden">
                {callType === "video" && !videoOff ? (
                  <div className="absolute inset-0 bg-neutral-950 flex items-center justify-center">
                    {/* Remote peer video when live, avatar fallback otherwise */}
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      muted={speakerMuted}
                      className={`w-full h-full object-cover ${hasRemoteVideo && !peerVideoOff ? "block" : "hidden"}`}
                    />

                    {(!hasRemoteVideo || peerVideoOff) && (
                      <div className="relative w-full h-full flex flex-col items-center justify-center">
                        <Avatar url={peer.avatar_url} name={peer.display_name} size={110} ring />
                        <div className="mt-4 text-white font-bold text-lg">{peer.display_name}</div>
                        <div className="text-xs text-snap font-medium mt-1 tabular-nums">
                          {status === "connected"
                            ? peerVideoOff
                              ? `Camera off · ${formatCallDuration(duration)}`
                              : formatCallDuration(duration)
                            : status === "connecting"
                              ? "Connecting…"
                              : "Calling…"}
                        </div>
                      </div>
                    )}

                    {/* Local Camera Self-View */}
                    <div className="absolute top-4 right-4 w-28 h-40 rounded-2xl overflow-hidden shadow-2xl border-2 border-white/20 bg-black z-30">
                      <video
                        ref={localVideoRef}
                        autoPlay
                        playsInline
                        muted
                        onError={(e) => e.preventDefault()}
                        className="w-full h-full object-cover"
                        style={{ transform: "scaleX(-1)" }}
                      />
                      {videoOff && (
                        <div className="absolute inset-0 bg-neutral-900 grid place-items-center text-xs text-muted-foreground">
                          Video off
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center space-y-6">
                    <div className="relative">
                      {status === "connected" && (
                        <>
                          <motion.div
                            animate={{ scale: [1, 1.4, 1], opacity: [0.4, 0, 0.4] }}
                            transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                            className="absolute -inset-4 rounded-full bg-snap/20"
                          />
                          <motion.div
                            animate={{ scale: [1, 1.7, 1], opacity: [0.2, 0, 0.2] }}
                            transition={{ duration: 2, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
                            className="absolute -inset-8 rounded-full bg-snap/10"
                          />
                        </>
                      )}
                      <Avatar url={peer.avatar_url} name={peer.display_name} size={128} ring />
                    </div>

                    <div>
                      <h2 className="text-2xl font-bold text-white tracking-tight">{peer.display_name}</h2>
                      <p className="text-sm text-neutral-400 mt-1">@{peer.handle}</p>
                    </div>

                    <div className="px-4 py-1.5 rounded-full bg-white/10 backdrop-blur border border-white/10">
                      {status === "ringing" ? (
                        <span className="text-sm font-semibold text-snap flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 animate-spin" /> Calling…
                        </span>
                      ) : status === "connecting" ? (
                        <span className="text-sm font-semibold text-neutral-300">Connecting…</span>
                      ) : (
                        <span className="text-sm font-mono font-bold text-white tracking-wider tabular-nums">
                          {formatCallDuration(duration)}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="p-6 pb-8 bg-neutral-950/80 backdrop-blur border-t border-white/10 flex items-center justify-center gap-4 z-20">
                <button
                  onClick={toggleMic}
                  className={`w-14 h-14 rounded-full grid place-items-center transition ${
                    micMuted
                      ? "bg-red-500/20 text-red-400 border border-red-500/40"
                      : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                  title={micMuted ? "Unmute" : "Mute"}
                  aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
                >
                  {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                </button>

                <button
                  onClick={() => void toggleVideo()}
                  className={`w-14 h-14 rounded-full grid place-items-center transition ${
                    videoOff || callType === "audio"
                      ? "bg-white/10 text-white hover:bg-white/20"
                      : "bg-snap text-snap-foreground"
                  }`}
                  title={videoOff || callType === "audio" ? "Start video" : "Stop video"}
                  aria-label={videoOff || callType === "audio" ? "Start video" : "Stop video"}
                >
                  {videoOff || callType === "audio" ? <Video className="w-6 h-6" /> : <VideoOff className="w-6 h-6" />}
                </button>

                <button
                  onClick={toggleSpeaker}
                  className={`w-14 h-14 rounded-full grid place-items-center transition ${
                    speakerMuted ? "bg-red-500/20 text-red-400 border border-red-500/40" : "bg-white/10 text-white hover:bg-white/20"
                  }`}
                  title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
                  aria-label={speakerMuted ? "Unmute speaker" : "Mute speaker"}
                >
                  {speakerMuted ? <VolumeX className="w-6 h-6" /> : <Volume2 className="w-6 h-6" />}
                </button>

                <button
                  onClick={handleEndCall}
                  className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 active:scale-95 text-white grid place-items-center shadow-xl shadow-red-600/30 transition ml-2"
                  title="End call"
                  aria-label="End call"
                >
                  <PhoneOff className="w-7 h-7" />
                </button>
              </div>
            </>
          )}
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body
  );
}
