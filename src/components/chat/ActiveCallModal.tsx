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
  Pause,
  Square,
  GripHorizontal,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { callService } from "@/lib/callService";
import { soundEngine } from "@/lib/soundEngine";
import { createLoopingAudio } from "@/lib/audioAssets";
import {
  getRtcConfiguration,
  CALL_AUDIO_CONSTRAINTS,
  CALL_VIDEO_CONSTRAINTS,
} from "@/lib/webrtcConfig";

export type CallType = "audio" | "video";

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
  const { user, profile } = useAuth();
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
  const [islandExpanded, setIslandExpanded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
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
  const outgoingQueueRef = useRef<Array<{ event: string; payload: Record<string, unknown> }>>([]);
  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const offerSentRef = useRef(false);
  const endedRef = useRef(false);
  const durationRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const peerIdRef = useRef(peer.id);
  const callIdRef = useRef(callId);
  const speakerMutedRef = useRef(speakerMuted);
  const callTypeRef = useRef(callType);
  const userIdRef = useRef(user?.id);
  const callerNameRef = useRef(profile?.display_name || "");
  const callerHandleRef = useRef(profile?.handle || "");
  const isInitiatorRef = useRef(isInitiator);
  const reconnectTimerRef = useRef<number | null>(null);
  const iceRestartAttemptsRef = useRef(0);
  const lastPeerHeartbeatRef = useRef<number>(Date.now());
  const statusRef = useRef<"ringing" | "connecting" | "connected">(
    isInitiator ? "ringing" : "connecting"
  );

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    callTypeRef.current = callType;
  }, [callType]);

  useEffect(() => {
    userIdRef.current = user?.id;
  }, [user?.id]);

  useEffect(() => {
    callerNameRef.current = profile?.display_name || profile?.handle || "";
    callerHandleRef.current = profile?.handle || "";
  }, [profile?.display_name, profile?.handle]);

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

  // Re-attach live streams whenever the video element remounts between expanded & Dynamic Island modes
  useEffect(() => {
    if (!open) return;
    if (remoteVideoRef.current && remoteStreamRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      remoteVideoRef.current.muted = speakerMutedRef.current;
      void remoteVideoRef.current.play().catch(() => {});
    }
    if (localVideoRef.current && localStreamRef.current && !videoOff) {
      if (localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      void localVideoRef.current.play().catch(() => {});
    }
  }, [open, minimized, islandExpanded, callType, hasRemoteVideo, peerVideoOff, videoOff]);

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
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    pendingCandidatesRef.current = [];
    outgoingQueueRef.current = [];
    offerSentRef.current = false;
    makingOfferRef.current = false;
    ignoreOfferRef.current = false;
    iceRestartAttemptsRef.current = 0;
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
          callerName: callerNameRef.current || undefined,
          callerHandle: callerHandleRef.current || undefined,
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
      setIslandExpanded(false);
      setIsFullscreen(false);
      setHasRemoteVideo(false);
    }
  }, [open, initialType, isInitiator, callId]);

  const sendOnCallChannel = useCallback((event: string, payload: Record<string, unknown>) => {
    const ch = channelRef.current;
    if (!ch || !channelReadyRef.current) {
      // Queue signaling packets while channel connects/reconnects so nothing drops
      if (outgoingQueueRef.current.length > 60) {
        outgoingQueueRef.current.shift();
      }
      outgoingQueueRef.current.push({ event, payload });
      return;
    }
    void ch.send({ type: "broadcast", event, payload });
  }, []);

  const flushOutgoingQueue = useCallback(() => {
    const ch = channelRef.current;
    if (!ch || !channelReadyRef.current) return;
    const queued = outgoingQueueRef.current;
    outgoingQueueRef.current = [];
    for (const msg of queued) {
      void ch.send({ type: "broadcast", event: msg.event, payload: msg.payload });
    }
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

    const syncVideoAvailability = () => {
      const hasLiveVideo = stream
        .getVideoTracks()
        .some((t) => t.readyState === "live" && t.enabled && !t.muted);
      const hasAnyVideoTrack = stream.getVideoTracks().some((t) => t.readyState === "live");
      setHasRemoteVideo(hasLiveVideo);
      if (hasAnyVideoTrack && callTypeRef.current === "audio") {
        setCallType("video");
        setPeerVideoOff(!hasLiveVideo);
      }
    };

    stream.getVideoTracks().forEach((track) => {
      track.onunmute = syncVideoAvailability;
      track.onmute = syncVideoAvailability;
      track.onended = syncVideoAvailability;
    });

    syncVideoAvailability();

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

  const attemptIceRestart = useCallback(
    (pc: RTCPeerConnection) => {
      if (endedRef.current) return;
      if (iceRestartAttemptsRef.current >= 3) return;
      iceRestartAttemptsRef.current += 1;
      setReconnecting(true);

      try {
        pc.restartIce();
      } catch {}

      if (isInitiatorRef.current && pc.signalingState === "stable") {
        const delayMs = iceRestartAttemptsRef.current === 1 ? 250 : 1200 * iceRestartAttemptsRef.current;
        window.setTimeout(() => {
          if (endedRef.current || pcRef.current !== pc) return;
          if (pc.connectionState === "connected" || pc.iceConnectionState === "connected") return;
          makingOfferRef.current = true;
          void pc
            .createOffer({ iceRestart: true })
            .then(async (offer) => {
              await pc.setLocalDescription(offer);
              sendOnCallChannel("webrtc:offer", { sdp: pc.localDescription });
            })
            .catch(() => {})
            .finally(() => {
              makingOfferRef.current = false;
            });
        }, delayMs);
      }

      if (!reconnectTimerRef.current) {
        reconnectTimerRef.current = window.setTimeout(() => {
          if (
            !endedRef.current &&
            pcRef.current?.connectionState !== "connected" &&
            pcRef.current?.iceConnectionState !== "connected" &&
            pcRef.current?.iceConnectionState !== "completed"
          ) {
            closeOnce(true, "Call lost — connection could not recover.");
          }
        }, 16000);
      }
    },
    [closeOnce, sendOnCallChannel]
  );

  const ensurePeerConnection = useCallback(() => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(getRtcConfiguration());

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
        if (!s.getTracks().some((t) => t.id === evt.track.id)) {
          s.addTrack(evt.track);
        }
        attachRemoteStream(s);
      }
    };

    const handleConnected = () => {
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      iceRestartAttemptsRef.current = 0;
      lastPeerHeartbeatRef.current = Date.now();
      setReconnecting(false);
      setStatus("connected");
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      if (iceState === "connected" || iceState === "completed") {
        handleConnected();
      } else if (iceState === "disconnected" || iceState === "failed") {
        attemptIceRestart(pc);
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === "connected") {
        handleConnected();
      } else if (state === "disconnected") {
        attemptIceRestart(pc);
      } else if (state === "failed") {
        if (iceRestartAttemptsRef.current < 3) {
          attemptIceRestart(pc);
        } else if (!endedRef.current) {
          closeOnce(true, "Call connection failed.");
        }
      } else if (state === "closed") {
        if (!endedRef.current) {
          closeOnce(false, "Call connection closed.");
        }
      }
    };

    pcRef.current = pc;
    return pc;
  }, [attachRemoteStream, attemptIceRestart, closeOnce, sendOnCallChannel]);

  const createAndSendOffer = useCallback(async () => {
    if (offerSentRef.current || endedRef.current || makingOfferRef.current) return;
    const pc = ensurePeerConnection();
    offerSentRef.current = true;
    makingOfferRef.current = true;
    try {
      const offer = await pc.createOffer();
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      sendOnCallChannel("webrtc:offer", { sdp: pc.localDescription });
    } catch (err) {
      offerSentRef.current = false;
      console.warn("[ActiveCallModal] Failed to create WebRTC offer:", err);
    } finally {
      makingOfferRef.current = false;
    }
  }, [ensurePeerConnection, sendOnCallChannel]);

  // Outgoing ringback tone using the uploaded ringtone MP3 (respects mute setting)
  useEffect(() => {
    if (!open || status !== "ringing" || !isInitiator) return;
    if (!soundEngine.isSoundEnabled()) return;

    const ringback = createLoopingAudio("outgoingRingback", 0.45);
    void ringback.start(0.45);

    return () => {
      ringback.stop();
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
          audio: CALL_AUDIO_CONSTRAINTS,
          video: wantVideo ? CALL_VIDEO_CONSTRAINTS : false,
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
        const pc = ensurePeerConnection();
        const polite = !isInitiator;
        const offerCollision = makingOfferRef.current || pc.signalingState !== "stable";
        ignoreOfferRef.current = !polite && offerCollision;
        if (ignoreOfferRef.current) return;

        try {
          if (offerCollision && polite) {
            await Promise.all([
              pc.setLocalDescription({ type: "rollback" }),
              pc.setRemoteDescription(new RTCSessionDescription(sdp)),
            ]);
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          }
          await flushPendingCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendOnCallChannel("webrtc:answer", { sdp: pc.localDescription });
          lastPeerHeartbeatRef.current = Date.now();
          if (pc.connectionState === "connected" || pc.iceConnectionState === "connected") {
            setStatus("connected");
          }
        } catch (err) {
          console.warn("[ActiveCallModal] Error handling WebRTC offer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:answer" }, async ({ payload }) => {
        const sdp = (payload as { sdp?: RTCSessionDescriptionInit })?.sdp;
        if (!sdp || !pcRef.current) return;
        if (pcRef.current.signalingState !== "have-local-offer") return;
        try {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingCandidates(pcRef.current);
          lastPeerHeartbeatRef.current = Date.now();
        } catch (err) {
          console.warn("[ActiveCallModal] Error handling WebRTC answer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:ice-candidate" }, async ({ payload }) => {
        const candidate = (payload as { candidate?: RTCIceCandidateInit })?.candidate;
        if (!candidate) return;
        if (ignoreOfferRef.current) return;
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
        const p = payload as { micMuted?: boolean; videoOff?: boolean; callType?: CallType };
        lastPeerHeartbeatRef.current = Date.now();
        if (p.callType === "video") {
          setCallType("video");
        }
        if (typeof p.micMuted === "boolean") setPeerMicMuted(p.micMuted);
        if (typeof p.videoOff === "boolean") {
          setPeerVideoOff(p.videoOff);
          setHasRemoteVideo(!p.videoOff);
          if (!p.videoOff && callTypeRef.current === "audio") {
            setCallType("video");
          }
        }
      })
      .on("broadcast", { event: "call:ping" }, () => {
        lastPeerHeartbeatRef.current = Date.now();
        sendOnCallChannel("call:pong", { ts: Date.now() });
      })
      .on("broadcast", { event: "call:pong" }, () => {
        lastPeerHeartbeatRef.current = Date.now();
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
          flushOutgoingQueue();
          if (!isInitiator) {
            sendOnCallChannel("call:ready", { peerId: peerIdRef.current });
          } else if (statusRef.current === "connecting" && !offerSentRef.current) {
            void createAndSendOffer();
          }
        } else if (subStatus === "CLOSED" || subStatus === "CHANNEL_ERROR" || subStatus === "TIMED_OUT") {
          channelReadyRef.current = false;
        }
      });

    channelRef.current = ch;

    // Fallback listeners bridged from dm-events-${userId} so hangup/accept never gets missed
    const onAcceptedEvent = (evt: Event) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (p?.callId === callId) {
        lastPeerHeartbeatRef.current = Date.now();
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

    // Heartbeat ping + dead-peer watchdog so zombie calls always terminate cleanly
    lastPeerHeartbeatRef.current = Date.now();
    const hbInterval = window.setInterval(() => {
      if (endedRef.current) return;
      if (statusRef.current === "connected" || statusRef.current === "connecting") {
        sendOnCallChannel("call:ping", { ts: Date.now() });
        if (
          statusRef.current === "connected" &&
          Date.now() - lastPeerHeartbeatRef.current > 16000
        ) {
          soundEngine.play("call_disconnect");
          closeOnce(true, "Call ended — peer disconnected.");
        }
      }
    }, 3000);

    // Caller-side ringing timeout if callee never answers (e.g. offline)
    const ringTimeout = isInitiator
      ? window.setTimeout(() => {
          if (!endedRef.current && statusRef.current === "ringing") {
            soundEngine.play("call_disconnect");
            closeOnce(true, "No answer.");
          }
        }, 38000)
      : null;

    return () => {
      channelReadyRef.current = false;
      window.clearInterval(hbInterval);
      if (ringTimeout) window.clearTimeout(ringTimeout);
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
    flushOutgoingQueue,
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

  // Toggle Camera (upgrades audio call seamlessly with full peer sync + polite renegotiation)
  const toggleVideo = async () => {
    const existingVideoTrack = localStreamRef.current?.getVideoTracks().find((t) => t.readyState === "live");

    if (callType === "audio" || !existingVideoTrack) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: CALL_VIDEO_CONSTRAINTS,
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
          void localVideoRef.current.play().catch(() => {});
        }

        if (pcRef.current) {
          const pc = pcRef.current;
          const existingSender = pc.getSenders().find((s) => s.track?.kind === "video");
          if (existingSender) {
            await existingSender.replaceTrack(videoTrack);
          } else {
            pc.addTrack(videoTrack, localStreamRef.current);
          }

          if (pc.signalingState === "stable") {
            makingOfferRef.current = true;
            try {
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              sendOnCallChannel("webrtc:offer", { sdp: pc.localDescription });
            } finally {
              makingOfferRef.current = false;
            }
          }
        }

        setCallType("video");
        setVideoOff(false);
        sendOnCallChannel("call:media-state", {
          micMuted,
          videoOff: false,
          callType: "video",
        });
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
      sendOnCallChannel("call:media-state", {
        micMuted,
        videoOff: nextVideoOff,
        callType: "video",
      });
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
      <div
        className={`fixed inset-0 z-[10000] pointer-events-none flex select-none font-sans ${
          minimized
            ? "items-start justify-center pt-[max(0.75rem,env(safe-area-inset-top))] px-3"
            : isFullscreen
              ? "items-stretch justify-stretch p-0"
              : "items-center justify-center p-3 md:p-6"
        }`}
      >
        {/* Persistent remote audio so voice stays live across audio, video, and Dynamic Island modes */}
        <audio ref={remoteAudioRef} autoPlay playsInline muted={speakerMuted} />

        {!minimized && !isFullscreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-xl pointer-events-auto"
          />
        )}

        {/* ===== MINIMIZED DYNAMIC ISLAND PILL / COMPACT CARD ===== */}
        {minimized ? (
          islandExpanded ? (
            <motion.div
              key="island-expanded"
              layout
              initial={{ scale: 0.9, opacity: 0, y: -12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: -12 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="pointer-events-auto w-full max-w-[360px] rounded-[34px] bg-black border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.85)] p-4 flex items-center justify-between gap-4 text-white"
            >
              <div className="flex flex-col justify-between min-w-0 flex-1 space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-white/90">
                    <span className={`w-2.5 h-2.5 rounded-full ${reconnecting ? "bg-amber-400 animate-ping" : "bg-rose-500 animate-pulse"}`} />
                    <span>{status === "connected" ? formatCallDuration(duration) : status === "ringing" ? "Ringing" : "Joining"}</span>
                  </div>
                  <div className="text-xl font-bold tracking-tight truncate">{peer.display_name}</div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleEndCall}
                    className="w-10 h-10 rounded-full bg-rose-500/20 hover:bg-rose-500/35 text-rose-500 grid place-items-center transition"
                    aria-label="End call"
                    title="End call"
                  >
                    <Square className="w-4 h-4 fill-rose-500 rounded-[3px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIslandExpanded(false)}
                    className="w-10 h-10 rounded-full bg-white/12 hover:bg-white/20 text-white grid place-items-center transition"
                    aria-label="Collapse pill"
                    title="Collapse"
                  >
                    <Pause className="w-4 h-4 fill-white" />
                  </button>
                  <button
                    type="button"
                    onClick={toggleMic}
                    className={`w-10 h-10 rounded-full grid place-items-center transition ${
                      micMuted ? "bg-rose-500/25 text-rose-400" : "bg-white/12 hover:bg-white/20 text-white"
                    }`}
                    aria-label={micMuted ? "Unmute" : "Mute"}
                    title={micMuted ? "Unmute" : "Mute"}
                  >
                    {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleVideo()}
                    className={`w-10 h-10 rounded-full grid place-items-center transition ${
                      videoOff ? "bg-white/12 hover:bg-white/20 text-white" : "bg-white text-black"
                    }`}
                    aria-label={videoOff ? "Turn video on" : "Turn video off"}
                    title={videoOff ? "Video on" : "Video off"}
                  >
                    {videoOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIslandExpanded(false);
                  setMinimized(false);
                }}
                title="Open full call"
                className="relative w-24 h-24 rounded-[22px] overflow-hidden bg-zinc-900 border border-white/15 shrink-0 grid place-items-center"
              >
                {hasRemoteVideo && !peerVideoOff ? (
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    muted={speakerMuted}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Avatar url={peer.avatar_url} name={peer.display_name} size={64} />
                )}
              </button>
            </motion.div>
          ) : (
            <motion.button
              key="island-pill"
              type="button"
              layout
              initial={{ scale: 0.9, opacity: 0, y: -12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: -12 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              onClick={() => setIslandExpanded(true)}
              className="pointer-events-auto h-11 px-3.5 rounded-full bg-black border border-white/15 shadow-[0_14px_38px_rgba(0,0,0,0.75)] flex items-center gap-3 text-white min-w-[190px] justify-between cursor-pointer hover:border-white/30 transition"
              aria-label="Expand call controls"
            >
              <div className="flex items-center gap-2 font-mono text-sm font-semibold tabular-nums">
                <span className={`w-2.5 h-2.5 rounded-full ${reconnecting ? "bg-amber-400 animate-ping" : "bg-rose-500 animate-pulse"}`} />
                <span>{status === "connected" ? formatCallDuration(duration) : status === "ringing" ? "00:00" : "..."}</span>
              </div>
              <div className="flex items-center gap-2">
                {micMuted ? (
                  <MicOff className="w-4 h-4 text-rose-400" />
                ) : (
                  <Mic className="w-4 h-4 text-white/85" />
                )}
                <Avatar url={peer.avatar_url} name={peer.display_name} size={26} />
              </div>
            </motion.button>
          )
        ) : (
          /* ===== EXPANDED CALL CARD (Reference-matched Video & Audio Grid) ===== */
          <motion.div
            key="call-expanded"
            layout
            initial={{ scale: 0.92, opacity: 0, y: 18 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.92, opacity: 0, y: 24 }}
            transition={{ type: "spring", stiffness: 360, damping: 30 }}
            className={`pointer-events-auto relative bg-[#0e0f11] text-white border border-white/10 shadow-[0_32px_90px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden ${
              isFullscreen
                ? "w-full h-[100dvh] rounded-none border-0"
                : "w-full max-w-[600px] max-h-[90dvh] rounded-[24px]"
            }`}
          >
            {/* Subtle grip dots */}
            <div className="flex justify-center pt-2 text-white/25 shrink-0">
              <GripHorizontal className="w-5 h-4" />
            </div>

            {/* Header row */}
            <div className="px-5 pt-1 pb-3 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <h2 className="text-sm font-semibold text-white truncate">
                  {callType === "video" ? "Video Call" : "Audio Call"}
                </h2>
                <span className="text-xs font-mono tabular-nums text-white/55">
                  {status === "connected"
                    ? formatCallDuration(duration)
                    : status === "connecting"
                      ? "Connecting…"
                      : "Calling…"}
                </span>
                {reconnecting && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Reconnecting
                  </span>
                )}
                {!reconnecting && quality && (
                  <span
                    className={`hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                      quality.level === "good"
                        ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                        : quality.level === "fair"
                          ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                          : "bg-rose-500/15 text-rose-400 border-rose-500/30"
                    }`}
                  >
                    <Wifi className="w-2.5 h-2.5" />
                    <span className="capitalize">{quality.level}</span>
                    {quality.rttMs !== null && <span className="font-mono">{quality.rttMs}ms</span>}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {status === "connected" && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-white/80 mr-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span className="hidden sm:inline">Live</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsFullscreen(false);
                    setMinimized(true);
                  }}
                  className="w-8 h-8 rounded-lg bg-white/[0.07] hover:bg-white/15 grid place-items-center text-white/80 hover:text-white transition"
                  title="Minimize to floating pill"
                  aria-label="Minimize call"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreen((f) => !f)}
                  className="w-8 h-8 rounded-lg bg-white/[0.07] hover:bg-white/15 grid place-items-center text-white/80 hover:text-white transition"
                  title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                  aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Participant Tile Grid */}
            <div className="flex-1 min-h-0 px-4 pb-4 overflow-hidden flex flex-col justify-center">
              {callType === "video" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 h-full min-h-[300px] sm:min-h-[320px]">
                  {/* Remote Peer Tile */}
                  <div className="relative rounded-2xl overflow-hidden bg-[#1e2024] border border-white/[0.08] flex items-center justify-center min-h-[180px]">
                    <video
                      ref={remoteVideoRef}
                      autoPlay
                      playsInline
                      muted={speakerMuted}
                      className={`w-full h-full object-cover ${hasRemoteVideo && !peerVideoOff ? "block" : "hidden"}`}
                    />
                    {(!hasRemoteVideo || peerVideoOff) && (
                      <div className="flex flex-col items-center justify-center gap-3 p-4">
                        <Avatar url={peer.avatar_url} name={peer.display_name} size={76} ring={status === "connected"} />
                        {status === "ringing" && (
                          <span className="text-xs text-white/60 flex items-center gap-1.5">
                            <Sparkles className="w-3 h-3 text-snap animate-spin" /> Ringing…
                          </span>
                        )}
                      </div>
                    )}
                    <div className="absolute bottom-2.5 left-2.5 max-w-[calc(100%-20px)] px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md flex items-center gap-1.5 text-xs font-medium text-white">
                      {peerMicMuted ? (
                        <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-white/90 shrink-0" />
                      )}
                      <span className="truncate">{peer.display_name}</span>
                    </div>
                  </div>

                  {/* Self Tile */}
                  <div className="relative rounded-2xl overflow-hidden bg-[#26282c] border border-white/[0.08] flex items-center justify-center min-h-[140px]">
                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      onError={(e) => e.preventDefault()}
                      className={`w-full h-full object-cover ${!videoOff ? "block" : "hidden"}`}
                      style={{ transform: "scaleX(-1)" }}
                    />
                    {videoOff && (
                      <div className="flex flex-col items-center justify-center gap-2 p-4">
                        <Avatar url={profile?.avatar_url} name={profile?.display_name || "You"} size={72} />
                        <span className="text-[11px] text-white/55">Camera off</span>
                      </div>
                    )}
                    <div className="absolute bottom-2.5 left-2.5 max-w-[calc(100%-20px)] px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md flex items-center gap-1.5 text-xs font-medium text-white">
                      {micMuted ? (
                        <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      ) : (
                        <Mic className="w-3.5 h-3.5 text-white/90 shrink-0" />
                      )}
                      <span className="truncate">{profile?.display_name || "You"} (You)</span>
                    </div>
                  </div>
                </div>
              ) : (
                /* Clean 2-participant Audio Call Grid matching the reference */
                <div className="flex flex-col items-center justify-center py-6 space-y-6">
                  <div className="grid grid-cols-2 gap-3 w-full max-w-md">
                    <div className="relative rounded-2xl bg-[#1f2125] border border-white/[0.08] p-6 flex flex-col items-center justify-center gap-3">
                      <div className="relative">
                        {status === "connected" && !peerMicMuted && (
                          <motion.div
                            animate={{ scale: [1, 1.32, 1], opacity: [0.4, 0, 0.4] }}
                            transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                            className="absolute -inset-2 rounded-full bg-emerald-400/25"
                          />
                        )}
                        <Avatar url={peer.avatar_url} name={peer.display_name} size={74} />
                      </div>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/45 text-xs font-medium max-w-full">
                        {peerMicMuted ? (
                          <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : (
                          <Mic className="w-3.5 h-3.5 text-white/85 shrink-0" />
                        )}
                        <span className="truncate">{peer.display_name}</span>
                      </div>
                    </div>

                    <div className="relative rounded-2xl bg-[#26282c] border border-white/[0.08] p-6 flex flex-col items-center justify-center gap-3">
                      <Avatar url={profile?.avatar_url} name={profile?.display_name || "You"} size={74} />
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/45 text-xs font-medium max-w-full">
                        {micMuted ? (
                          <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        ) : (
                          <Mic className="w-3.5 h-3.5 text-white/85 shrink-0" />
                        )}
                        <span className="truncate">You</span>
                      </div>
                    </div>
                  </div>

                  <div className="text-xs font-medium text-white/60 flex items-center gap-2">
                    {status === "ringing" ? (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-snap animate-spin" />
                        <span>Calling @{peer.handle}…</span>
                      </>
                    ) : status === "connecting" ? (
                      <span>Connecting…</span>
                    ) : (
                      <span className="font-mono text-white/90 font-semibold tabular-nums">
                        {formatCallDuration(duration)}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Control Bar — Rounded squares matching reference */}
            <div className="shrink-0 px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] flex items-center justify-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={toggleMic}
                className={`w-12 h-12 rounded-xl grid place-items-center transition active:scale-95 ${
                  micMuted
                    ? "bg-white/12 text-rose-400 hover:bg-white/20"
                    : "bg-white text-black hover:bg-white/90"
                }`}
                title={micMuted ? "Unmute" : "Mute"}
                aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
              >
                {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={() => void toggleVideo()}
                className={`w-12 h-12 rounded-xl grid place-items-center transition active:scale-95 ${
                  videoOff || callType === "audio"
                    ? "bg-white/12 text-white hover:bg-white/20"
                    : "bg-white text-black hover:bg-white/90"
                }`}
                title={videoOff || callType === "audio" ? "Start video" : "Stop video"}
                aria-label={videoOff || callType === "audio" ? "Start video" : "Stop video"}
              >
                {videoOff || callType === "audio" ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={toggleSpeaker}
                className={`w-12 h-12 rounded-xl grid place-items-center transition active:scale-95 ${
                  speakerMuted
                    ? "bg-white/12 text-rose-400 hover:bg-white/20"
                    : "bg-white/12 text-white hover:bg-white/20"
                }`}
                title={speakerMuted ? "Unmute speaker" : "Mute speaker"}
                aria-label={speakerMuted ? "Unmute speaker" : "Mute speaker"}
              >
                {speakerMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsFullscreen(false);
                  setMinimized(true);
                }}
                className="w-12 h-12 rounded-xl bg-white/12 text-white hover:bg-white/20 grid place-items-center transition active:scale-95"
                title="Minimize to pill"
                aria-label="Minimize call"
              >
                <Minimize2 className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={handleEndCall}
                className="w-12 h-12 rounded-xl bg-[#f43f5e] hover:bg-[#e11d48] text-white grid place-items-center shadow-lg shadow-rose-500/25 transition active:scale-95"
                title="End call"
                aria-label="End call"
              >
                <PhoneOff className="w-5 h-5" />
              </button>
            </div>
          </motion.div>
        )}
      </div>
    </AnimatePresence>,
    document.body
  );
}
