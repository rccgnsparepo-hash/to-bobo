/**
 * Persistent Global Call Session Manager for Flick.
 *
 * Lives completely outside React components and route trees so an established
 * audio or video call NEVER disconnects when the user:
 *  - navigates away from a chat (Home, Explore, Profile, another thread, Settings)
 *  - minimizes the call UI into the in-app floating window / bar
 *  - switches apps or presses Home (entering native Android PiP for video calls)
 *  - locks the phone screen (supported by native FlickCallForegroundService)
 *  - experiences brief mobile network interruptions or Wi-Fi ↔ cellular switches
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { callService, type CallSignal, type CallType } from "@/lib/callService";
import { getCallPrefs } from "@/lib/callPrefs";
import { soundEngine } from "@/lib/soundEngine";
import { createLoopingAudio } from "@/lib/audioAssets";
import {
  CALL_AUDIO_CONSTRAINTS,
  CALL_VIDEO_CONSTRAINTS,
  getRtcConfiguration,
  hasTurnRelayConfigured,
} from "@/lib/webrtcConfig";
import { LiveKitCallController, fetchLiveKitToken } from "@/lib/livekit/livekitCallEngine";
import {
  dismissNativeIncomingCall,
  enterNativeCallPipMode,
  getNativeAvailableAudioRoutes,
  isNativePipSupported,
  setNativeCallAudioRoute,
  setNativeCallPipEligible,
  startNativeActiveCallService,
  stopNativeActiveCallService,
  updateNativeActiveCallService,
  type NativeAudioRoute,
} from "@/lib/native/callBridge";

export type CallSessionStatus =
  | "idle"
  | "initiating"
  | "ringing"
  | "accepting"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "declined"
  | "missed"
  | "cancelled"
  | "failed"
  | "ended";

export interface CallDiagnosticsEvent {
  at: number;
  msg: string;
}

export interface CallDiagnosticsSnapshot {
  callId: string | null;
  status: CallSessionStatus;
  transport: "livekit" | "p2p" | "none";
  turnConfigured: boolean;
  callerId: string | null;
  recipientId: string | null;
  signallingReady: boolean;
  iceConnectionState: string;
  connectionState: string;
  localAudioTracks: number;
  localVideoTracks: number;
  remoteAudioTracks: number;
  remoteVideoTracks: number;
  reconnectAttempts: number;
  failureReason: string | null;
  connectedAt: number | null;
  endedAt: number | null;
  events: CallDiagnosticsEvent[];
}

export interface CallPeerInfo {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

export interface CallActorInfo {
  id: string;
  handle: string;
  display_name: string;
  avatar_url?: string | null;
}

export interface CallQuality {
  level: "good" | "fair" | "poor";
  rttMs: number | null;
}

export interface CallSessionSnapshot {
  active: boolean;
  callId: string | null;
  conversationId: string | null;
  callerId: string | null;
  recipientId: string | null;
  peer: CallPeerInfo | null;
  callType: CallType;
  isInitiator: boolean;
  status: CallSessionStatus;
  reconnecting: boolean;
  connectionState: string;
  connectedAt: number | null; // Authoritative Unix ms timestamp synchronized across both peers
  endedAt: number | null;
  micMuted: boolean;
  videoOff: boolean;
  speakerMuted: boolean;
  audioRoute: NativeAudioRoute;
  availableAudioRoutes: NativeAudioRoute[];
  facingMode: "user" | "environment";
  peerMicMuted: boolean;
  peerVideoOff: boolean;
  hasRemoteVideo: boolean;
  quality: CallQuality | null;
  minimized: boolean;
  isFullscreen: boolean;
  inAndroidPip: boolean;
  pipSupported: boolean;
  streamVersion: number; // Increments whenever local/remote MediaStreams change so UI re-binds video elements
  endReason: string | null;
  failureReason: string | null;
  canRetry: boolean;
}

const INITIAL_SNAPSHOT: CallSessionSnapshot = {
  active: false,
  callId: null,
  conversationId: null,
  callerId: null,
  recipientId: null,
  peer: null,
  callType: "audio",
  isInitiator: true,
  status: "idle",
  reconnecting: false,
  connectionState: "new",
  connectedAt: null,
  endedAt: null,
  micMuted: false,
  videoOff: true,
  speakerMuted: false,
  audioRoute: "speaker",
  availableAudioRoutes: ["speaker", "earpiece"],
  facingMode: "user",
  peerMicMuted: false,
  peerVideoOff: true,
  hasRemoteVideo: false,
  quality: null,
  minimized: false,
  isFullscreen: false,
  inAndroidPip: false,
  pipSupported: false,
  streamVersion: 0,
  endReason: null,
  failureReason: null,
  canRetry: false,
};

export function formatCallElapsed(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

class CallSessionManager {
  private snap: CallSessionSnapshot = { ...INITIAL_SNAPSHOT };
  private listeners = new Set<(s: CallSessionSnapshot) => void>();

  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private pc: RTCPeerConnection | null = null;
  private channel: ReturnType<typeof supabase.channel> | null = null;
  private channelReady = false;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private outgoingQueue: Array<{ event: string; payload: Record<string, unknown> }> = [];
  private makingOffer = false;
  private ignoreOffer = false;
  private offerSent = false;
  private endedFlag = false;
  private currentUser: CallActorInfo | null = null;

  private reconnectTimer: number | null = null;
  private connectingTimeout: number | null = null;
  private ringTimeout: number | null = null;
  private hbInterval: number | null = null;
  private statsInterval: number | null = null;
  private readyRetryInterval: number | null = null;
  private offerRetryInterval: number | null = null;
  private ringbackAudio = createLoopingAudio("outgoingRingback", 0.45);
  private ringbackPlaying = false;
  private localMediaPromise: Promise<void> | null = null;

  private iceRestartAttempts = 0;
  private lastPeerHeartbeat = 0;
  private persistentAudioEl: HTMLAudioElement | null = null;
  private globalListenersAttached = false;
  private livekit: LiveKitCallController | null = null;
  private livekitActive = false;
  private livekitAttempted = false;
  private diagEvents: CallDiagnosticsEvent[] = [];
  private localMediaFailureReason: string | null = null;

  private recordDiag(msg: string): void {
    this.diagEvents.push({ at: Date.now(), msg });
    if (this.diagEvents.length > 40) {
      this.diagEvents.splice(0, this.diagEvents.length - 40);
    }
  }

  public getDiagnostics(): CallDiagnosticsSnapshot {
    return {
      callId: this.snap.callId,
      status: this.snap.status,
      transport: this.livekitActive ? "livekit" : this.pc ? "p2p" : "none",
      turnConfigured: hasTurnRelayConfigured(),
      callerId: this.snap.callerId,
      recipientId: this.snap.recipientId,
      signallingReady: this.channelReady,
      iceConnectionState: this.pc?.iceConnectionState || (this.livekitActive ? "livekit" : ""),
      connectionState: this.snap.connectionState || this.pc?.connectionState || "",
      localAudioTracks: this.localStream?.getAudioTracks().filter((t) => t.readyState === "live").length ?? 0,
      localVideoTracks: this.localStream?.getVideoTracks().filter((t) => t.readyState === "live").length ?? 0,
      remoteAudioTracks: this.remoteStream?.getAudioTracks().filter((t) => t.readyState === "live").length ?? 0,
      remoteVideoTracks: this.remoteStream?.getVideoTracks().filter((t) => t.readyState === "live").length ?? 0,
      reconnectAttempts: this.iceRestartAttempts,
      failureReason: this.snap.failureReason || this.localMediaFailureReason,
      connectedAt: this.snap.connectedAt,
      endedAt: this.snap.endedAt,
      events: [...this.diagEvents],
    };
  }

  constructor() {
    if (typeof window !== "undefined") {
      this.attachGlobalListeners();
    }
  }

  private attachGlobalListeners(): void {
    if (this.globalListenersAttached) return;
    this.globalListenersAttached = true;

    window.addEventListener("flick:call-signal-accepted", (evt) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (this.snap.active && p?.callId && p.callId === this.snap.callId) {
        this.lastPeerHeartbeat = Date.now();
        if (this.snap.status === "ringing" || this.snap.status === "initiating") {
          this.patch({ status: "connecting" });
        }
        if (this.snap.isInitiator) {
          void this.createAndSendOffer();
        }
      }
    });

    window.addEventListener("flick:call-signal-declined", (evt) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (this.snap.active && p?.callId && p.callId === this.snap.callId) {
        soundEngine.play("call_disconnect");
        this.terminate(false, "User was unavailable or declined the call.");
      }
    });

    window.addEventListener("flick:call-signal-ended", (evt) => {
      const p = (evt as CustomEvent<{ callId?: string }>).detail;
      if (this.snap.active && p?.callId && p.callId === this.snap.callId) {
        soundEngine.play("call_disconnect");
        this.terminate(false, "Call ended by peer.");
      }
    });

    window.addEventListener("flick:android-pip-changed", (evt) => {
      const detail = (evt as CustomEvent<{ inPip?: boolean }>).detail;
      const inPip = Boolean(detail?.inPip);
      this.patch({ inAndroidPip: inPip });
      // Re-kick video element binding after PiP transition without recreating tracks
      this.patch({ streamVersion: this.snap.streamVersion + 1 });
    });

    // Network switching / recovery: Wi-Fi ↔ Mobile Data triggers seamless ICE restart
    const onNetworkRecover = () => {
      if (!this.snap.active || this.endedFlag) return;
      if (this.pc && this.pc.connectionState !== "connected") {
        this.attemptIceRestart(this.pc, true);
      }
      if (!this.channelReady && this.snap.callId) {
        this.setupSignalingChannel(this.snap.callId);
      }
    };
    window.addEventListener("online", onNetworkRecover);
    window.addEventListener("flick:connectivity-restored", onNetworkRecover);

    // Live Bluetooth / wired headset plug detection during active calls
    window.addEventListener("flick:audio-routes-changed", () => {
      if (!this.snap.active || this.endedFlag) return;
      const routes = getNativeAvailableAudioRoutes();
      const patch: Partial<CallSessionSnapshot> = { availableAudioRoutes: routes };
      if (!routes.includes(this.snap.audioRoute)) {
        const fallback = routes.includes("speaker") ? "speaker" : routes[0] || "earpiece";
        patch.audioRoute = fallback;
        setNativeCallAudioRoute(fallback);
      }
      this.patch(patch);
    });

    // When returning to foreground, sync media elements and heartbeat without ever ending the call
    window.addEventListener("flick:system-resume", () => {
      if (!this.snap.active || this.endedFlag) return;
      this.lastPeerHeartbeat = Date.now();
      this.patch({
        inAndroidPip: false,
        availableAudioRoutes: getNativeAvailableAudioRoutes(),
        streamVersion: this.snap.streamVersion + 1,
      });
      this.ensurePersistentAudioPlayback();
      if (this.pc && this.pc.connectionState === "failed") {
        this.attemptIceRestart(this.pc, true);
      }
    });
  }

  private getPersistentAudioEl(): HTMLAudioElement | null {
    if (typeof document === "undefined") return null;
    if (!this.persistentAudioEl) {
      const el = document.createElement("audio");
      el.autoplay = true;
      el.setAttribute("playsinline", "true");
      el.style.display = "none";
      document.body.appendChild(el);
      this.persistentAudioEl = el;
    }
    return this.persistentAudioEl;
  }

  private ensurePersistentAudioPlayback(): void {
    const audioEl = this.getPersistentAudioEl();
    if (!audioEl || !this.remoteStream) return;
    if (audioEl.srcObject !== this.remoteStream) {
      audioEl.srcObject = this.remoteStream;
    }
    audioEl.muted = this.snap.speakerMuted;
    void audioEl.play().catch(() => {});
  }

  public getSnapshot(): CallSessionSnapshot {
    return this.snap;
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  public getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  public getElapsedSeconds(): number {
    if (!this.snap.connectedAt) return 0;
    const end = this.snap.endedAt ?? Date.now();
    return Math.max(0, Math.floor((end - this.snap.connectedAt) / 1000));
  }

  public subscribe(listener: (s: CallSessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snap);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const copy = this.snap;
    this.listeners.forEach((fn) => {
      try {
        fn(copy);
      } catch {
        /* ignore subscriber errors */
      }
    });
  }

  private patch(partial: Partial<CallSessionSnapshot>): void {
    this.snap = { ...this.snap, ...partial };
    this.emit();
    this.syncNativePipEligibility();
  }

  private syncNativePipEligibility(): void {
    const prefs = getCallPrefs();
    const eligible =
      prefs.autoPipEnabled &&
      this.snap.active &&
      this.snap.callType === "video" &&
      (this.snap.status === "connected" ||
        this.snap.status === "connecting" ||
        this.snap.status === "reconnecting");
    setNativeCallPipEligible(eligible, this.snap.callType === "video");
  }

  private stopRingback(): void {
    if (this.ringbackPlaying) {
      this.ringbackPlaying = false;
      this.ringbackAudio.stop();
    }
  }

  private startRingback(): void {
    this.stopRingback();
    if (!soundEngine.isSoundEnabled()) return;
    this.ringbackPlaying = true;
    void this.ringbackAudio.start(0.45);
  }

  public setMinimized(minimized: boolean): void {
    if (!this.snap.active) return;
    this.patch({ minimized, isFullscreen: minimized ? false : this.snap.isFullscreen });
  }

  public setFullscreen(isFullscreen: boolean): void {
    if (!this.snap.active) return;
    this.patch({ isFullscreen, minimized: false });
  }

  public requestAndroidPip(): boolean {
    if (!this.snap.active || this.snap.callType !== "video") return false;
    return enterNativeCallPipMode();
  }

  /**
   * Initiate a new outgoing call managed globally outside any chat route.
   */
  public async startOutgoingCall(
    caller: CallActorInfo,
    peer: CallPeerInfo,
    callType: CallType,
  ): Promise<CallSignal | null> {
    if (this.snap.active && this.snap.peer?.id === peer.id && this.snap.status !== "ended") {
      // Returning to an existing call with the same peer — never create a duplicate!
      this.patch({ minimized: false });
      return callService.getActiveCall();
    }
    if (this.snap.active) {
      this.terminate(true, undefined);
    }

    this.currentUser = caller;
    this.resetInternalState();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("flick:stop-music"));
    }

    let signal: CallSignal;
    try {
      signal = await callService.initiateCall(
        {
          id: caller.id,
          name: caller.display_name || "User",
          handle: caller.handle || "user",
          avatarUrl: caller.avatar_url,
        },
        {
          id: peer.id,
          name: peer.display_name,
          handle: peer.handle,
          avatarUrl: peer.avatar_url,
        },
        callType,
      );
    } catch {
      toast.error("Unable to start call right now.");
      return null;
    }

    const callPrefs = getCallPrefs();
    const conversationId = [caller.id, peer.id].sort().join(":");
    const desiredRoute =
      callType === "video" ? callPrefs.defaultVideoRoute : callPrefs.defaultVoiceRoute;
    const routes = getNativeAvailableAudioRoutes();

    this.patch({
      ...INITIAL_SNAPSHOT,
      active: true,
      callId: signal.callId,
      conversationId,
      callerId: caller.id,
      recipientId: peer.id,
      peer,
      callType,
      isInitiator: true,
      status: "ringing",
      micMuted: callType === "video" ? !callPrefs.startVideoWithMicOn : false,
      videoOff: callType === "audio" ? true : !callPrefs.startVideoWithCameraOn,
      peerVideoOff: callType === "audio",
      audioRoute: routes.includes(desiredRoute)
        ? desiredRoute
        : routes.includes(callType === "video" ? "speaker" : "earpiece")
          ? callType === "video"
            ? "speaker"
            : "earpiece"
          : routes[0] || "speaker",
      availableAudioRoutes: routes,
      pipSupported: isNativePipSupported(),
    });

    // Start Android active-call foreground service for OUTGOING calls too!
    startNativeActiveCallService({
      callerName: peer.display_name || peer.handle || "Flick Call",
      callType,
      callId: signal.callId,
      callerId: peer.id,
      connectedAtMs: 0,
    });
    setNativeCallAudioRoute(this.snap.audioRoute);

    this.startRingback();
    this.setupSignalingChannel(signal.callId);
    this.startTimersAndWatchdogs();
    this.localMediaPromise = this.initLocalMedia(callType);

    return signal;
  }

  /**
   * Attach/join an accepted incoming call into the persistent global session.
   */
  public acceptIncomingCall(
    currentUser: CallActorInfo,
    signal: CallSignal,
  ): void {
    if (this.snap.active && this.snap.callId === signal.callId) {
      this.patch({ minimized: false });
      return;
    }
    if (this.snap.active) {
      this.terminate(true, undefined);
    }

    this.currentUser = currentUser;
    this.resetInternalState();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("flick:stop-music"));
    }

    const callPrefs = getCallPrefs();
    const peer: CallPeerInfo = {
      id: signal.callerId,
      display_name: signal.callerName,
      handle: signal.callerHandle,
      avatar_url: signal.callerAvatar || null,
    };
    const conversationId = [currentUser.id, peer.id].sort().join(":");
    const desiredRoute =
      signal.callType === "video" ? callPrefs.defaultVideoRoute : callPrefs.defaultVoiceRoute;
    const routes = getNativeAvailableAudioRoutes();

    this.patch({
      ...INITIAL_SNAPSHOT,
      active: true,
      callId: signal.callId,
      conversationId,
      callerId: signal.callerId,
      recipientId: currentUser.id,
      peer,
      callType: signal.callType,
      isInitiator: false,
      status: "accepting",
      micMuted: signal.callType === "video" ? !callPrefs.startVideoWithMicOn : false,
      videoOff: signal.callType === "audio" ? true : !callPrefs.startVideoWithCameraOn,
      peerVideoOff: signal.callType === "audio",
      audioRoute: routes.includes(desiredRoute)
        ? desiredRoute
        : routes.includes(signal.callType === "video" ? "speaker" : "earpiece")
          ? signal.callType === "video"
            ? "speaker"
            : "earpiece"
          : routes[0] || "speaker",
      availableAudioRoutes: routes,
      pipSupported: isNativePipSupported(),
    });

    startNativeActiveCallService({
      callerName: peer.display_name || peer.handle || "Flick Call",
      callType: signal.callType,
      callId: signal.callId,
      callerId: peer.id,
      connectedAtMs: 0,
    });
    setNativeCallAudioRoute(this.snap.audioRoute);

    // Acquire mic/camera cleanly first (bounded wait) before announcing call:ready
    // Also attempt LiveKit Cloud room join when server credentials are configured
    this.localMediaPromise = this.initLocalMedia(signal.callType);
    this.patch({ status: "connecting" });
    void this.tryConnectLiveKit();
    this.setupSignalingChannel(signal.callId);
    this.startTimersAndWatchdogs();
    this.startConnectingTimeout();
  }

  private resetInternalState(): void {
    this.endedFlag = false;
    this.offerSent = false;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.channelReady = false;
    this.pendingCandidates = [];
    this.outgoingQueue = [];
    this.iceRestartAttempts = 0;
    this.lastPeerHeartbeat = Date.now();
    this.livekitActive = false;
    this.livekitAttempted = false;
    if (this.livekit) {
      void this.livekit.disconnect();
      this.livekit = null;
    }
  }

  /**
   * Attempts to establish the call over LiveKit Cloud (managed TURN/TLS + auto-reconnect).
   * Returns true if LiveKit handled the call, or false if server credentials aren't configured yet.
   */
  private async tryConnectLiveKit(): Promise<boolean> {
    if (this.livekitActive) return true;
    if (this.livekitAttempted || this.endedFlag || !this.snap.callId) return false;
    this.livekitAttempted = true;

    const tokenRes = await fetchLiveKitToken({
      callId: this.snap.callId,
      peerId: this.snap.peer?.id,
      displayName: this.currentUser?.display_name || this.currentUser?.handle || "Flick User",
      callType: this.snap.callType,
    });

    if (!tokenRes.available || !tokenRes.token || !tokenRes.url || this.endedFlag) {
      return false;
    }

    const controller = new LiveKitCallController();
    this.livekit = controller;
    this.livekitActive = true;
    this.stopRingback();
    this.stopHandshakeRetries();

    // Release any pre-acquired WebRTC getUserMedia tracks so LiveKit owns the mic/camera cleanly on mobile
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }

    try {
      await controller.connect(
        {
          callId: this.snap.callId,
          peerId: this.snap.peer?.id,
          roomName: tokenRes.roomName,
          displayName: this.currentUser?.display_name || "Flick User",
          callType: this.snap.callType,
          facingMode: this.snap.facingMode,
          initialMicMuted: this.snap.micMuted,
          initialVideoOff: this.snap.videoOff,
          onConnected: () => {
            this.markConnected();
          },
          onReconnecting: () => {
            this.patch({ reconnecting: true, status: this.snap.connectedAt ? "reconnecting" : "connecting" });
          },
          onReconnected: () => {
            this.patch({ reconnecting: false, status: "connected" });
          },
          onDisconnected: (reason) => {
            if (!this.endedFlag) {
              this.terminate(false, reason || "Call ended.");
            }
          },
          onRemoteStream: (stream) => {
            this.attachRemoteStream(stream);
          },
          onLocalStream: (stream) => {
            this.localStream = stream;
            this.patch({ streamVersion: this.snap.streamVersion + 1 });
          },
          onPeerMediaState: ({ hasVideo, micMuted }) => {
            this.patch({
              hasRemoteVideo: hasVideo,
              peerVideoOff: !hasVideo,
              peerMicMuted: micMuted,
              ...(hasVideo && this.snap.callType === "audio" ? { callType: "video" } : {}),
            });
          },
          onQualityChanged: (level) => {
            this.patch({ quality: { level, rttMs: null } });
          },
        },
        tokenRes.token,
        tokenRes.url,
      );
      return true;
    } catch (err) {
      console.warn("[CallSessionManager] LiveKit connect failed, falling back:", err);
      this.livekitActive = false;
      this.livekit = null;
      await controller.disconnect();
      return false;
    }
  }

  private sendOnChannel(event: string, payload: Record<string, unknown>): void {
    if (!this.channel || !this.channelReady) {
      if (this.outgoingQueue.length > 60) {
        this.outgoingQueue.shift();
      }
      this.outgoingQueue.push({ event, payload });
      return;
    }
    void this.channel.send({ type: "broadcast", event, payload });
  }

  private flushOutgoingQueue(): void {
    if (!this.channel || !this.channelReady) return;
    const queued = this.outgoingQueue;
    this.outgoingQueue = [];
    for (const msg of queued) {
      void this.channel.send({ type: "broadcast", event: msg.event, payload: msg.payload });
    }
  }

  private async flushPendingCandidates(pc: RTCPeerConnection): Promise<void> {
    if (!pc.remoteDescription) return;
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        /* ignore */
      }
    }
  }

  private attachRemoteStream(stream: MediaStream): void {
    this.remoteStream = stream;

    const syncVideoAvailability = () => {
      const hasLiveVideo = stream
        .getVideoTracks()
        .some((t) => t.readyState === "live" && t.enabled && !t.muted);
      const hasAnyVideoTrack = stream.getVideoTracks().some((t) => t.readyState === "live");
      const nextCallType: CallType =
        hasAnyVideoTrack && this.snap.callType === "audio" ? "video" : this.snap.callType;
      this.patch({
        hasRemoteVideo: hasLiveVideo,
        callType: nextCallType,
        peerVideoOff: hasAnyVideoTrack ? !hasLiveVideo : this.snap.peerVideoOff,
        streamVersion: this.snap.streamVersion + 1,
      });
    };

    stream.getAudioTracks().forEach((track) => {
      track.onunmute = () => {
        if (this.snap.status === "connecting" || this.snap.status === "reconnecting") {
          this.markConnected();
        }
      };
    });

    stream.getVideoTracks().forEach((track) => {
      track.onunmute = () => {
        syncVideoAvailability();
        if (this.snap.status === "connecting" || this.snap.status === "reconnecting") {
          this.markConnected();
        }
      };
      track.onmute = syncVideoAvailability;
      track.onended = syncVideoAvailability;
    });

    syncVideoAvailability();
    this.ensurePersistentAudioPlayback();
    // If tracks are already live & unmuted (common on fast LAN / mobile handoff), mark connected immediately
    const hasFlowingTrack = stream
      .getTracks()
      .some((t) => t.readyState === "live" && !t.muted);
    if (
      hasFlowingTrack &&
      (this.snap.status === "connecting" || this.snap.status === "reconnecting")
    ) {
      this.markConnected();
    }
  }

  private markConnected(remoteConnectedAt?: number): void {
    if (this.endedFlag) return;
    this.stopRingback();
    this.stopHandshakeRetries();
    this.clearConnectingTimeout();
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.iceRestartAttempts = 0;
    this.lastPeerHeartbeat = Date.now();

    // Use the earliest authoritative connection timestamp so BOTH peers show identical call duration
    const now = Date.now();
    let authoritativeConnectedAt = this.snap.connectedAt;
    if (
      typeof remoteConnectedAt === "number" &&
      Number.isFinite(remoteConnectedAt) &&
      remoteConnectedAt > 0 &&
      Math.abs(now - remoteConnectedAt) < 1000 * 60 * 60 * 24
    ) {
      authoritativeConnectedAt =
        authoritativeConnectedAt !== null
          ? Math.min(authoritativeConnectedAt, remoteConnectedAt)
          : remoteConnectedAt;
    } else if (authoritativeConnectedAt === null) {
      authoritativeConnectedAt = now;
    }

    const wasAlreadyConnected = this.snap.status === "connected";
    this.patch({
      status: "connected",
      reconnecting: false,
      connectionState: "connected",
      connectedAt: authoritativeConnectedAt,
      failureReason: null,
      canRetry: false,
    });

    updateNativeActiveCallService({
      callerName: this.snap.peer?.display_name || "Flick Call",
      callType: this.snap.callType,
      connectedAtMs: authoritativeConnectedAt,
    });

    if (!wasAlreadyConnected) {
      soundEngine.play("call_connect");
      this.sendOnChannel("call:connected", { connectedAt: authoritativeConnectedAt });
    }
  }

  private attemptIceRestart(pc: RTCPeerConnection, force = false): void {
    if (this.endedFlag) return;
    if (!force && this.iceRestartAttempts >= 5) return;
    this.iceRestartAttempts += 1;

    this.patch({
      reconnecting: true,
      status: this.snap.connectedAt ? "reconnecting" : this.snap.status,
      connectionState: pc.connectionState || "disconnected",
    });

    try {
      pc.restartIce();
    } catch {
      /* ignore */
    }

    if (this.snap.isInitiator && pc.signalingState === "stable") {
      const delayMs = this.iceRestartAttempts === 1 ? 250 : Math.min(4000, 900 * this.iceRestartAttempts);
      window.setTimeout(() => {
        if (this.endedFlag || this.pc !== pc) return;
        if (pc.connectionState === "connected" || pc.iceConnectionState === "connected") return;
        this.makingOffer = true;
        void pc
          .createOffer({ iceRestart: true })
          .then(async (offer) => {
            await pc.setLocalDescription(offer);
            this.sendOnChannel("webrtc:offer", { sdp: pc.localDescription });
          })
          .catch(() => {})
          .finally(() => {
            this.makingOffer = false;
          });
      }, delayMs);
    }

    // Generous 30s grace window so Wi-Fi ↔ 4G/5G handoffs never kill an active call prematurely
    if (!this.reconnectTimer) {
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        if (
          !this.endedFlag &&
          this.pc &&
          this.pc.connectionState !== "connected" &&
          this.pc.iceConnectionState !== "connected" &&
          this.pc.iceConnectionState !== "completed"
        ) {
          this.terminate(true, "Call lost — connection could not recover.");
        }
      }, 30_000);
    }
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc;
    const pc = new RTCPeerConnection(getRtcConfiguration());

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        pc.addTrack(track, this.localStream!);
      });
    }

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        this.sendOnChannel("webrtc:ice-candidate", {
          candidate: evt.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (evt) => {
      const [stream] = evt.streams;
      if (stream) {
        this.attachRemoteStream(stream);
      } else if (evt.track) {
        const s = this.remoteStream || new MediaStream();
        if (!s.getTracks().some((t) => t.id === evt.track.id)) {
          s.addTrack(evt.track);
        }
        this.attachRemoteStream(s);
      }
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      if (iceState === "connected" || iceState === "completed") {
        this.markConnected();
      } else if (iceState === "disconnected" || iceState === "failed") {
        this.attemptIceRestart(pc);
      }
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      this.patch({ connectionState: state });
      if (state === "connected") {
        this.markConnected();
      } else if (state === "disconnected") {
        this.attemptIceRestart(pc);
      } else if (state === "failed") {
        if (this.iceRestartAttempts < 5) {
          this.attemptIceRestart(pc);
        } else if (!this.endedFlag) {
          this.terminate(true, "Call connection failed.");
        }
      } else if (state === "closed" && !this.endedFlag) {
        this.terminate(false, "Call connection closed.");
      }
    };

    this.pc = pc;
    return pc;
  }

  private stopHandshakeRetries(): void {
    if (this.readyRetryInterval !== null) {
      window.clearInterval(this.readyRetryInterval);
      this.readyRetryInterval = null;
    }
    if (this.offerRetryInterval !== null) {
      window.clearInterval(this.offerRetryInterval);
      this.offerRetryInterval = null;
    }
  }

  private startReadyRetry(): void {
    if (this.readyRetryInterval !== null || this.snap.isInitiator) return;
    let attempts = 0;
    this.readyRetryInterval = window.setInterval(() => {
      attempts += 1;
      if (
        this.endedFlag ||
        !this.snap.active ||
        this.snap.status === "connected" ||
        this.pc?.remoteDescription ||
        attempts > 16
      ) {
        if (this.readyRetryInterval !== null) {
          window.clearInterval(this.readyRetryInterval);
          this.readyRetryInterval = null;
        }
        return;
      }
      if (this.channelReady && this.snap.peer) {
        this.sendOnChannel("call:ready", { peerId: this.snap.peer.id });
      }
    }, 1400);
  }

  private startOfferRetry(): void {
    if (this.offerRetryInterval !== null || !this.snap.isInitiator) return;
    let attempts = 0;
    this.offerRetryInterval = window.setInterval(() => {
      attempts += 1;
      if (
        this.endedFlag ||
        !this.snap.active ||
        this.snap.status === "connected" ||
        this.pc?.remoteDescription ||
        attempts > 16
      ) {
        if (this.offerRetryInterval !== null) {
          window.clearInterval(this.offerRetryInterval);
          this.offerRetryInterval = null;
        }
        return;
      }
      if (this.channelReady && this.pc?.localDescription?.type === "offer") {
        this.sendOnChannel("webrtc:offer", { sdp: this.pc.localDescription });
      } else if (this.channelReady && !this.offerSent) {
        void this.createAndSendOffer();
      }
    }, 1400);
  }

  private clearConnectingTimeout(): void {
    if (this.connectingTimeout !== null) {
      window.clearTimeout(this.connectingTimeout);
      this.connectingTimeout = null;
    }
  }

  private startConnectingTimeout(): void {
    this.clearConnectingTimeout();
    this.connectingTimeout = window.setTimeout(() => {
      this.connectingTimeout = null;
      if (this.endedFlag || !this.snap.active) return;
      if (this.snap.status === "connecting" || this.snap.status === "accepting") {
        // One automatic ICE restart attempt before showing failure + Retry button
        if (this.pc && this.iceRestartAttempts < 1) {
          this.attemptIceRestart(this.pc, true);
          this.connectingTimeout = window.setTimeout(() => {
            this.connectingTimeout = null;
            if (
              !this.endedFlag &&
              this.snap.active &&
              this.snap.status !== "connected" &&
              this.snap.status !== "ended"
            ) {
              this.patch({
                status: "failed",
                reconnecting: false,
                failureReason: hasTurnRelayConfigured()
                  ? "Could not establish audio/video connection. Check your internet and tap Retry."
                  : "Could not connect directly on this network. Switching between Wi-Fi and mobile data or configuring a call relay can help.",
                canRetry: true,
              });
            }
          }, 10_000);
          return;
        }
        this.patch({
          status: "failed",
          reconnecting: false,
          failureReason: hasTurnRelayConfigured()
            ? "Connection timed out. Both devices may be on restrictive networks — tap Retry."
            : "Connection timed out on a restrictive network. Try switching networks and tapping Retry.",
          canRetry: true,
        });
      }
    }, 20_000);
  }

  private async waitForLocalMediaBounded(timeoutMs = 2500): Promise<void> {
    if (!this.localMediaPromise) return;
    await Promise.race([
      this.localMediaPromise.catch(() => {}),
      new Promise<void>((r) => window.setTimeout(r, timeoutMs)),
    ]);
  }

  /**
   * User-triggered recovery when a call fails to connect or stalls on Connecting.
   */
  public retryConnection(): void {
    if (!this.snap.active || this.endedFlag || !this.snap.callId) return;
    this.iceRestartAttempts = 0;
    this.offerSent = false;
    if (!this.livekitActive) {
      this.livekitAttempted = false;
    }
    this.patch({
      status: "connecting",
      reconnecting: true,
      failureReason: null,
      canRetry: false,
    });
    if (!this.channelReady) {
      this.setupSignalingChannel(this.snap.callId);
    }
    if (this.pc) {
      this.attemptIceRestart(this.pc, true);
    } else if (this.snap.isInitiator) {
      void this.createAndSendOffer();
    } else {
      void this.tryConnectLiveKit();
      if (this.snap.peer) {
        this.sendOnChannel("call:ready", { peerId: this.snap.peer.id });
        this.startReadyRetry();
      }
    }
    this.startConnectingTimeout();
  }

  private async createAndSendOffer(): Promise<void> {
    if (this.endedFlag || this.makingOffer) return;
    // Prefer LiveKit Cloud (managed TURN/TLS) whenever server credentials are configured
    if (await this.tryConnectLiveKit()) {
      return;
    }
    // Wait briefly for local mic/camera so the first SDP offer always includes media senders
    await this.waitForLocalMediaBounded(2500);
    if (this.endedFlag) return;
    this.startConnectingTimeout();
    if (this.offerSent) {
      // Re-broadcast cached local offer if callee missed it before subscribing
      if (this.pc?.localDescription?.type === "offer" && !this.pc.remoteDescription) {
        this.sendOnChannel("webrtc:offer", { sdp: this.pc.localDescription });
        this.startOfferRetry();
      }
      return;
    }
    const pc = this.ensurePeerConnection();
    this.offerSent = true;
    this.makingOffer = true;
    try {
      const offer = await pc.createOffer();
      if (pc.signalingState !== "stable") return;
      await pc.setLocalDescription(offer);
      this.sendOnChannel("webrtc:offer", { sdp: pc.localDescription });
      this.startOfferRetry();
    } catch (err) {
      this.offerSent = false;
      console.warn("[CallSessionManager] Failed to create offer:", err);
    } finally {
      this.makingOffer = false;
    }
  }

  private async initLocalMedia(callType: CallType): Promise<void> {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        toast.info("Microphone/camera not available on this device.");
        return;
      }
      const callPrefs = getCallPrefs();
      const wantVideo = callType === "video";
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: CALL_AUDIO_CONSTRAINTS,
        video: wantVideo ? { ...CALL_VIDEO_CONSTRAINTS, facingMode: this.snap.facingMode } : false,
      });

      if (this.endedFlag) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // Honor start-with-mic/camera prefs on video calls
      if (wantVideo) {
        stream.getAudioTracks().forEach((t) => {
          t.enabled = callPrefs.startVideoWithMicOn;
        });
        stream.getVideoTracks().forEach((t) => {
          t.enabled = callPrefs.startVideoWithCameraOn;
        });
      }

      this.localStream = stream;
      this.patch({ streamVersion: this.snap.streamVersion + 1 });

      if (this.pc) {
        let addedTrack = false;
        stream.getTracks().forEach((track) => {
          const exists = this.pc!.getSenders().some((s) => s.track?.kind === track.kind);
          if (!exists) {
            this.pc!.addTrack(track, stream);
            addedTrack = true;
          }
        });
        // Crucial fix: if offer/answer already happened BEFORE media finished loading,
        // renegotiate immediately so the remote peer actually receives our audio/video tracks!
        if (
          addedTrack &&
          this.pc.signalingState === "stable" &&
          (this.offerSent || this.pc.remoteDescription)
        ) {
          this.makingOffer = true;
          try {
            const offer = await this.pc.createOffer();
            await this.pc.setLocalDescription(offer);
            this.sendOnChannel("webrtc:offer", { sdp: this.pc.localDescription });
          } catch {
            /* ignore */
          } finally {
            this.makingOffer = false;
          }
        }
      }

      if (!this.snap.isInitiator && this.channelReady && this.snap.peer) {
        this.sendOnChannel("call:ready", { peerId: this.snap.peer.id });
      }
    } catch (err) {
      console.warn("[CallSessionManager] Media permission error:", err);
      const errName = (err as { name?: string } | null)?.name || "";
      this.localMediaFailureReason =
        errName === "NotAllowedError" || errName === "PermissionDeniedError"
          ? "Microphone or camera permission denied"
          : errName === "NotFoundError"
            ? "No microphone or camera found on this device"
            : "Could not access microphone or camera";
      this.recordDiag(`media_error:${errName || "unknown"}`);
      this.patch({ failureReason: this.localMediaFailureReason });
      toast.error(this.localMediaFailureReason);
    }
  }

  private setupSignalingChannel(callId: string): void {
    if (this.channel) {
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.channelReady = false;

    const ch = supabase.channel(`space:call:${callId}`, {
      config: { broadcast: { ack: false, self: false } },
    });

    ch.on("broadcast", { event: "call:accepted" }, () => {
      this.stopRingback();
      this.lastPeerHeartbeat = Date.now();
      if (this.snap.status === "ringing" || this.snap.status === "initiating") {
        this.patch({ status: "connecting" });
      }
      if (this.snap.isInitiator) {
        void this.createAndSendOffer();
      }
    })
      .on("broadcast", { event: "call:ready" }, () => {
        this.stopRingback();
        if (this.snap.isInitiator) {
          if (this.snap.status === "ringing" || this.snap.status === "initiating") {
            this.patch({ status: "connecting" });
          }
          void this.createAndSendOffer();
        }
      })
      .on("broadcast", { event: "call:connected" }, ({ payload }) => {
        const ts = (payload as { connectedAt?: number })?.connectedAt;
        const p2pConnected =
          Boolean(this.pc) &&
          (this.pc!.connectionState === "connected" || this.pc!.iceConnectionState === "connected");
        const livekitConnected =
          this.livekitActive && Boolean(this.remoteStream && this.remoteStream.getTracks().length > 0);
        if (p2pConnected || livekitConnected) {
          this.recordDiag(`peer_call_connected:${p2pConnected ? "p2p" : "livekit"}`);
          this.markConnected(ts);
        } else if (typeof ts === "number" && this.snap.connectedAt === null) {
          // Record authoritative timestamp only once media connects locally
          this.patch({ connectedAt: ts });
        }
      })
      .on("broadcast", { event: "webrtc:offer" }, async ({ payload }) => {
        const sdp = (payload as { sdp?: RTCSessionDescriptionInit })?.sdp;
        if (!sdp) return;
        // Wait briefly for local tracks before creating SDP answer so caller receives our audio/video
        await this.waitForLocalMediaBounded(2500);
        if (this.endedFlag) return;
        this.startConnectingTimeout();
        const pc = this.ensurePeerConnection();
        const polite = !this.snap.isInitiator;
        const offerCollision = this.makingOffer || pc.signalingState !== "stable";
        this.ignoreOffer = !polite && offerCollision;
        if (this.ignoreOffer) return;

        try {
          if (offerCollision && polite) {
            await Promise.all([
              pc.setLocalDescription({ type: "rollback" }),
              pc.setRemoteDescription(new RTCSessionDescription(sdp)),
            ]);
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          }
          await this.flushPendingCandidates(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.stopHandshakeRetries();
          this.sendOnChannel("webrtc:answer", { sdp: pc.localDescription });
          this.lastPeerHeartbeat = Date.now();
          if (pc.connectionState === "connected" || pc.iceConnectionState === "connected") {
            this.markConnected();
          }
        } catch (err) {
          console.warn("[CallSessionManager] Error handling offer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:answer" }, async ({ payload }) => {
        const sdp = (payload as { sdp?: RTCSessionDescriptionInit })?.sdp;
        if (!sdp || !this.pc || this.pc.signalingState !== "have-local-offer") return;
        try {
          await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
          this.stopHandshakeRetries();
          await this.flushPendingCandidates(this.pc);
          this.lastPeerHeartbeat = Date.now();
        } catch (err) {
          console.warn("[CallSessionManager] Error handling answer:", err);
        }
      })
      .on("broadcast", { event: "webrtc:ice-candidate" }, async ({ payload }) => {
        const candidate = (payload as { candidate?: RTCIceCandidateInit })?.candidate;
        if (!candidate || this.ignoreOffer) return;
        const pc = this.ensurePeerConnection();
        if (pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {
            /* ignore */
          }
        } else {
          this.pendingCandidates.push(candidate);
        }
      })
      .on("broadcast", { event: "call:media-state" }, ({ payload }) => {
        const p = payload as { micMuted?: boolean; videoOff?: boolean; callType?: CallType };
        this.lastPeerHeartbeat = Date.now();
        const updates: Partial<CallSessionSnapshot> = {};
        if (p.callType === "video") updates.callType = "video";
        if (typeof p.micMuted === "boolean") updates.peerMicMuted = p.micMuted;
        if (typeof p.videoOff === "boolean") {
          updates.peerVideoOff = p.videoOff;
          updates.hasRemoteVideo = !p.videoOff;
          if (!p.videoOff && this.snap.callType === "audio") updates.callType = "video";
        }
        this.patch(updates);
      })
      .on("broadcast", { event: "call:ping" }, () => {
        this.lastPeerHeartbeat = Date.now();
        this.sendOnChannel("call:pong", { ts: Date.now() });
      })
      .on("broadcast", { event: "call:pong" }, () => {
        this.lastPeerHeartbeat = Date.now();
      })
      .on("broadcast", { event: "call:declined" }, () => {
        soundEngine.play("call_disconnect");
        this.terminate(false, "User was unavailable or declined the call.");
      })
      .on("broadcast", { event: "call:ended" }, () => {
        soundEngine.play("call_disconnect");
        this.terminate(false, "Call ended by peer.");
      })
      .subscribe((subStatus) => {
        if (subStatus === "SUBSCRIBED") {
          this.channelReady = true;
          this.flushOutgoingQueue();
          if (!this.snap.isInitiator && this.snap.peer) {
            this.sendOnChannel("call:ready", { peerId: this.snap.peer.id });
            this.startReadyRetry();
          } else if (this.snap.status === "connecting") {
            void this.createAndSendOffer();
          }
        } else if (subStatus === "CLOSED" || subStatus === "CHANNEL_ERROR" || subStatus === "TIMED_OUT") {
          this.channelReady = false;
        }
      });

    this.channel = ch;
  }

  private startTimersAndWatchdogs(): void {
    this.stopTimers();

    this.lastPeerHeartbeat = Date.now();
    this.hbInterval = window.setInterval(() => {
      if (this.endedFlag || !this.snap.active) return;
      if (this.snap.status === "connected" || this.snap.status === "connecting" || this.snap.status === "reconnecting") {
        this.sendOnChannel("call:ping", { ts: Date.now() });
        // Only treat call as dead if WebRTC ITSELF is NOT connected AND peer has been silent >35s
        // This prevents background JS throttling on Android from killing a healthy ongoing call!
        const rtcAlive =
          this.livekitActive ||
          (this.pc &&
            (this.pc.connectionState === "connected" ||
              this.pc.iceConnectionState === "connected" ||
              this.pc.iceConnectionState === "completed"));
        if (
          !rtcAlive &&
          this.snap.status === "connected" &&
          Date.now() - this.lastPeerHeartbeat > 35_000
        ) {
          soundEngine.play("call_disconnect");
          this.terminate(true, "Call ended — peer disconnected.");
        }
      }
    }, 4000);

    if (this.snap.isInitiator) {
      this.ringTimeout = window.setTimeout(() => {
        if (!this.endedFlag && this.snap.status === "ringing") {
          soundEngine.play("call_disconnect");
          this.terminate(true, "No answer.");
        }
      }, 42_000);
    }

    this.statsInterval = window.setInterval(() => {
      void this.sampleQuality();
    }, 3000);
  }

  private stopTimers(): void {
    this.stopHandshakeRetries();
    this.clearConnectingTimeout();
    if (this.hbInterval !== null) {
      window.clearInterval(this.hbInterval);
      this.hbInterval = null;
    }
    if (this.ringTimeout !== null) {
      window.clearTimeout(this.ringTimeout);
      this.ringTimeout = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.statsInterval !== null) {
      window.clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
  }

  private async sampleQuality(): Promise<void> {
    if (this.livekitActive) return;
    if (!this.pc || this.snap.status !== "connected") {
      if (this.snap.quality) this.patch({ quality: null });
      return;
    }
    try {
      const stats = await this.pc.getStats();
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
      const total = packetsReceived + packetsLost;
      const lossRatio = total > 0 ? packetsLost / total : 0;
      const level: "good" | "fair" | "poor" =
        lossRatio > 0.05 || (rttMs !== null && rttMs > 350)
          ? "poor"
          : lossRatio > 0.02 || (rttMs !== null && rttMs > 150)
            ? "fair"
            : "good";
      this.patch({ quality: { level, rttMs } });
    } catch {
      /* ignore */
    }
  }

  public toggleMic(): void {
    const nextMuted = !this.snap.micMuted;
    if (this.livekitActive && this.livekit) {
      void this.livekit.setMicEnabled(!nextMuted);
    } else {
      this.localStream?.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
    this.patch({ micMuted: nextMuted });
    this.sendOnChannel("call:media-state", {
      micMuted: nextMuted,
      videoOff: this.snap.videoOff,
      callType: this.snap.callType,
    });
    toast.info(nextMuted ? "Microphone muted" : "Microphone unmuted");
  }

  public async toggleVideo(): Promise<void> {
    if (this.livekitActive && this.livekit) {
      const nextVideoOff = this.snap.callType === "audio" ? false : !this.snap.videoOff;
      try {
        await this.livekit.setCameraEnabled(!nextVideoOff);
        this.patch({
          callType: "video",
          videoOff: nextVideoOff,
          streamVersion: this.snap.streamVersion + 1,
        });
        this.sendOnChannel("call:media-state", {
          micMuted: this.snap.micMuted,
          videoOff: nextVideoOff,
          callType: "video",
        });
        updateNativeActiveCallService({
          callerName: this.snap.peer?.display_name || "Flick Call",
          callType: "video",
          connectedAtMs: this.snap.connectedAt || 0,
        });
        toast.info(nextVideoOff ? "Video paused" : "Video enabled");
      } catch {
        toast.error("Camera permission denied");
      }
      return;
    }
    const existingTrack = this.localStream?.getVideoTracks().find((t) => t.readyState === "live");
    if (this.snap.callType === "audio" || !existingTrack) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({
          video: { ...CALL_VIDEO_CONSTRAINTS, facingMode: this.snap.facingMode },
        });
        const [videoTrack] = videoStream.getVideoTracks();
        if (!videoTrack) return;

        if (!this.localStream) {
          this.localStream = new MediaStream([videoTrack]);
        } else {
          this.localStream.addTrack(videoTrack);
        }

        if (this.pc) {
          const existingSender = this.pc.getSenders().find((s) => s.track?.kind === "video");
          if (existingSender) {
            await existingSender.replaceTrack(videoTrack);
          } else {
            this.pc.addTrack(videoTrack, this.localStream);
          }
          if (this.pc.signalingState === "stable") {
            this.makingOffer = true;
            try {
              const offer = await this.pc.createOffer();
              await this.pc.setLocalDescription(offer);
              this.sendOnChannel("webrtc:offer", { sdp: this.pc.localDescription });
            } finally {
              this.makingOffer = false;
            }
          }
        }

        this.patch({
          callType: "video",
          videoOff: false,
          streamVersion: this.snap.streamVersion + 1,
        });
        this.sendOnChannel("call:media-state", {
          micMuted: this.snap.micMuted,
          videoOff: false,
          callType: "video",
        });
        updateNativeActiveCallService({
          callerName: this.snap.peer?.display_name || "Flick Call",
          callType: "video",
          connectedAtMs: this.snap.connectedAt || 0,
        });
        toast.success("Camera switched on");
      } catch {
        toast.error("Camera permission denied");
      }
    } else {
      const nextVideoOff = !this.snap.videoOff;
      this.localStream?.getVideoTracks().forEach((t) => {
        t.enabled = !nextVideoOff;
      });
      this.patch({ videoOff: nextVideoOff, streamVersion: this.snap.streamVersion + 1 });
      this.sendOnChannel("call:media-state", {
        micMuted: this.snap.micMuted,
        videoOff: nextVideoOff,
        callType: "video",
      });
      toast.info(nextVideoOff ? "Video paused" : "Video enabled");
    }
  }

  public async switchCamera(): Promise<void> {
    if (this.livekitActive && this.livekit) {
      try {
        const nextFacing = await this.livekit.switchCamera();
        this.patch({ facingMode: nextFacing, streamVersion: this.snap.streamVersion + 1 });
        toast.info(nextFacing === "user" ? "Front camera" : "Back camera");
      } catch {
        toast.error("Could not switch camera on this device");
      }
      return;
    }
    if (!this.localStream || this.snap.videoOff) return;
    const nextFacing = this.snap.facingMode === "user" ? "environment" : "user";
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { ...CALL_VIDEO_CONSTRAINTS, facingMode: { exact: nextFacing } },
      });
      const [newTrack] = newStream.getVideoTracks();
      if (!newTrack) return;

      const oldTracks = this.localStream.getVideoTracks();
      oldTracks.forEach((t) => {
        this.localStream?.removeTrack(t);
        t.stop();
      });
      this.localStream.addTrack(newTrack);

      const sender = this.pc?.getSenders().find((s) => s.track?.kind === "video");
      if (sender) {
        await sender.replaceTrack(newTrack);
      }

      this.patch({ facingMode: nextFacing, streamVersion: this.snap.streamVersion + 1 });
      toast.info(nextFacing === "user" ? "Front camera" : "Back camera");
    } catch {
      toast.error("Could not switch camera on this device");
    }
  }

  public toggleSpeakerMute(): void {
    const nextMuted = !this.snap.speakerMuted;
    this.patch({ speakerMuted: nextMuted });
    if (this.persistentAudioEl) {
      this.persistentAudioEl.muted = nextMuted;
    }
    toast.info(nextMuted ? "Audio muted" : "Audio unmuted");
  }

  public setAudioRoute(route: NativeAudioRoute): void {
    setNativeCallAudioRoute(route);
    this.patch({ audioRoute: route, speakerMuted: false });
    if (this.persistentAudioEl) {
      this.persistentAudioEl.muted = false;
    }
    const label =
      route === "speaker"
        ? "Speaker on"
        : route === "bluetooth"
          ? "Bluetooth audio"
          : route === "wired"
            ? "Wired headset"
            : "Earpiece";
    toast.info(label);
  }

  public endCallByUser(): void {
    const sec = this.getElapsedSeconds();
    soundEngine.play("call_disconnect");
    this.terminate(true, sec > 0 ? `Call ended · ${formatCallElapsed(sec)}` : "Call ended");
  }

  public terminate(notifyRemote: boolean, toastText?: string): void {
    if (this.endedFlag && !this.snap.active) return;
    this.endedFlag = true;
    const endedAt = Date.now();
    const finalSec = this.snap.connectedAt
      ? Math.max(0, Math.floor((endedAt - this.snap.connectedAt) / 1000))
      : 0;
    const callId = this.snap.callId;
    const peerId = this.snap.peer?.id || "";
    const callType = this.snap.callType;
    const isInitiator = this.snap.isInitiator;

    this.stopRingback();
    this.stopTimers();
    setNativeCallPipEligible(false, false);
    if (callId) dismissNativeIncomingCall(callId);
    stopNativeActiveCallService();

    if (this.livekit) {
      const lk = this.livekit;
      this.livekit = null;
      this.livekitActive = false;
      void lk.disconnect();
    }

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }
    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((t) => t.stop());
      this.remoteStream = null;
    }
    if (this.persistentAudioEl) {
      this.persistentAudioEl.srcObject = null;
    }
    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.onconnectionstatechange = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.close();
      } catch {
        /* ignore */
      }
      this.pc = null;
    }
    if (this.channel) {
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
    this.channelReady = false;
    this.pendingCandidates = [];
    this.outgoingQueue = [];

    if (notifyRemote && callId && peerId) {
      void callService.endCall(callId, peerId, finalSec, {
        callType,
        currentUserId: this.currentUser?.id,
        isInitiator,
        callerName: this.currentUser?.display_name || undefined,
        callerHandle: this.currentUser?.handle || undefined,
      });
    } else {
      callService.stopRingtone();
    }

    if (toastText) toast(toastText);
    this.recordDiag(`terminated:${toastText || "clean"}`);
    this.localMediaFailureReason = null;
    this.snap = { ...INITIAL_SNAPSHOT, endReason: toastText || null };
    this.emit();
  }
}

export const callSessionManager = new CallSessionManager();

export function useCallSession(): CallSessionSnapshot {
  const [snap, setSnap] = useState<CallSessionSnapshot>(() => callSessionManager.getSnapshot());
  useEffect(() => callSessionManager.subscribe(setSnap), []);
  return snap;
}
