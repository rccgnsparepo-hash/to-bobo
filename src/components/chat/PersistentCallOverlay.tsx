import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bluetooth,
  GripHorizontal,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import {
  callSessionManager,
  formatCallElapsed,
  useCallSession,
} from "@/lib/callSessionManager";
import type { NativeAudioRoute } from "@/lib/native/callBridge";

function routeIcon(route: NativeAudioRoute) {
  if (route === "bluetooth") return Bluetooth;
  if (route === "wired") return Headphones;
  if (route === "earpiece") return Phone;
  return Volume2;
}

function routeLabel(route: NativeAudioRoute) {
  if (route === "bluetooth") return "Bluetooth";
  if (route === "wired") return "Headset";
  if (route === "earpiece") return "Earpiece";
  return "Speaker";
}

/**
 * Persistent global call UI bound directly to `callSessionManager`.
 * Mounted ONCE at App root so navigating across Flick pages never unmounts or interrupts the call.
 *
 * Modes:
 *  - Expanded card / fullscreen call view
 *  - In-app minimized floating video window (draggable) for active video calls
 *  - In-app minimized compact call bar for active audio calls
 *  - Edge-to-edge native Android PiP surface when `inAndroidPip === true`
 */
export function PersistentCallOverlay() {
  const { profile } = useAuth();
  const snap = useCallSession();
  const [elapsedSec, setElapsedSec] = useState(() => callSessionManager.getElapsedSeconds());
  const [showRoutePicker, setShowRoutePicker] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const miniRemoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipRemoteVideoRef = useRef<HTMLVideoElement | null>(null);

  // Sync elapsed duration purely from authoritative `connectedAt` timestamp
  useEffect(() => {
    if (!snap.active || !snap.connectedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(callSessionManager.getElapsedSeconds());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [snap.active, snap.connectedAt]);

  // Attach persistent MediaStreams whenever the visible video slot changes (never destroys tracks!)
  useEffect(() => {
    if (!snap.active) return;
    const remote = callSessionManager.getRemoteStream();
    const local = callSessionManager.getLocalStream();

    const bind = (el: HTMLVideoElement | null, stream: MediaStream | null, muted: boolean) => {
      if (!el || !stream) return;
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      el.muted = muted;
      void el.play().catch(() => {});
    };

    bind(remoteVideoRef.current, remote, true); // audio plays via manager's persistent <audio> element
    bind(miniRemoteVideoRef.current, remote, true);
    bind(pipRemoteVideoRef.current, remote, true);
    if (!snap.videoOff) {
      bind(localVideoRef.current, local, true);
    }
  }, [
    snap.active,
    snap.minimized,
    snap.inAndroidPip,
    snap.isFullscreen,
    snap.callType,
    snap.hasRemoteVideo,
    snap.peerVideoOff,
    snap.videoOff,
    snap.streamVersion,
  ]);

  if (!snap.active || !snap.peer || typeof document === "undefined") return null;

  const peer = snap.peer;
  const statusLabel =
    snap.status === "connected" || (snap.connectedAt && snap.status === "reconnecting")
      ? formatCallElapsed(elapsedSec)
      : snap.status === "connecting"
        ? "Connecting…"
        : snap.status === "reconnecting"
          ? "Reconnecting…"
          : "Ringing…";

  const ActiveRouteIcon = routeIcon(snap.audioRoute);

  const cycleAudioRoute = () => {
    const routes = snap.availableAudioRoutes;
    if (routes.length <= 2) {
      const next: NativeAudioRoute = snap.audioRoute === "speaker" ? "earpiece" : "speaker";
      callSessionManager.setAudioRoute(next);
      return;
    }
    setShowRoutePicker((v) => !v);
  };

  // ===== 1. NATIVE ANDROID PiP SURFACE (Edge-to-edge remote video) =====
  if (snap.inAndroidPip) {
    return createPortal(
      <div
        className="fixed inset-0 z-[10050] bg-[#0A0A0A] text-white flex items-center justify-center overflow-hidden"
        onClick={() => callSessionManager.setMinimized(false)}
      >
        <video
          ref={pipRemoteVideoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-cover ${snap.hasRemoteVideo && !snap.peerVideoOff ? "block" : "hidden"}`}
        />
        {(!snap.hasRemoteVideo || snap.peerVideoOff) && (
          <div className="flex flex-col items-center gap-2">
            <Avatar url={peer.avatar_url} name={peer.display_name} size={64} ring />
            <span className="text-xs font-semibold truncate max-w-[140px]">{peer.display_name}</span>
          </div>
        )}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between px-2 py-0.5 rounded-lg bg-black/60 text-[10px] font-mono tabular-nums">
          <span className="truncate max-w-[90px]">{peer.display_name}</span>
          <span className="text-snap">{statusLabel}</span>
        </div>
      </div>,
      document.body,
    );
  }

  // ===== 2. IN-APP MINIMIZED FLOATING WINDOW (Video) / COMPACT BAR (Audio) =====
  if (snap.minimized) {
    if (snap.callType === "video") {
      return createPortal(
        <motion.div
          drag
          dragMomentum={false}
          initial={{ opacity: 0, scale: 0.85, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.85 }}
          className="fixed bottom-24 right-3 z-[9995] w-[144px] h-[204px] rounded-2xl overflow-hidden bg-[#0e0f11] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.85)] text-white touch-none select-none cursor-grab active:cursor-grabbing"
        >
          <div
            onClick={() => callSessionManager.setMinimized(false)}
            className="w-full h-full relative flex items-center justify-center"
          >
            <video
              ref={miniRemoteVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${snap.hasRemoteVideo && !snap.peerVideoOff ? "block" : "hidden"}`}
            />
            {(!snap.hasRemoteVideo || snap.peerVideoOff) && (
              <div className="flex flex-col items-center gap-2 p-2">
                <Avatar url={peer.avatar_url} name={peer.display_name} size={52} ring />
                <span className="text-[11px] font-semibold truncate max-w-[116px]">
                  {peer.display_name}
                </span>
              </div>
            )}

            {/* Top status badge */}
            <div className="absolute top-2 inset-x-2 flex items-center justify-between gap-1 pointer-events-none">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur text-[10px] font-mono tabular-nums">
                <span className={`w-1.5 h-1.5 rounded-full ${snap.reconnecting ? "bg-amber-400 animate-ping" : "bg-emerald-400 animate-pulse"}`} />
                {statusLabel}
              </span>
            </div>

            {/* Bottom quick controls */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-2 inset-x-2 flex items-center justify-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => callSessionManager.toggleMic()}
                className={`w-8 h-8 rounded-full grid place-items-center backdrop-blur transition ${
                  snap.micMuted ? "bg-rose-500 text-white" : "bg-black/60 text-white hover:bg-black/80"
                }`}
                aria-label={snap.micMuted ? "Unmute" : "Mute"}
              >
                {snap.micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => callSessionManager.setMinimized(false)}
                className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white grid place-items-center backdrop-blur transition"
                aria-label="Return to call"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => callSessionManager.endCallByUser()}
                className="w-8 h-8 rounded-full bg-rose-500 hover:bg-rose-600 text-white grid place-items-center shadow transition"
                aria-label="End call"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </motion.div>,
        document.body,
      );
    }

    // Audio call persistent compact bar
    return createPortal(
      <motion.div
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -16 }}
        className="fixed top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 z-[9995] flex justify-center pointer-events-none"
      >
        <div
          onClick={() => callSessionManager.setMinimized(false)}
          className="pointer-events-auto w-full max-w-md rounded-2xl bg-[#0e0f11]/95 border border-snap/35 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.8)] px-3 py-2 flex items-center justify-between gap-2.5 text-white cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="relative shrink-0">
              <Avatar url={peer.avatar_url} name={peer.display_name} size={34} />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0e0f11] ${
                  snap.reconnecting ? "bg-amber-400 animate-ping" : "bg-emerald-400"
                }`}
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{peer.display_name}</div>
              <div className="text-[11px] font-mono tabular-nums text-snap flex items-center gap-1.5">
                <span>{statusLabel}</span>
                {snap.reconnecting && <span className="text-amber-400 font-sans">· Reconnecting</span>}
              </div>
            </div>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => callSessionManager.toggleMic()}
              className={`w-8 h-8 rounded-xl grid place-items-center transition ${
                snap.micMuted ? "bg-rose-500/25 text-rose-400" : "bg-white/10 text-white hover:bg-white/20"
              }`}
              aria-label={snap.micMuted ? "Unmute" : "Mute"}
            >
              {snap.micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => callSessionManager.endCallByUser()}
              className="w-8 h-8 rounded-xl bg-rose-500 hover:bg-rose-600 text-white grid place-items-center transition"
              aria-label="End call"
            >
              <PhoneOff className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </motion.div>,
      document.body,
    );
  }

  // ===== 3. EXPANDED / FULLSCREEN CALL VIEW =====
  return createPortal(
    <AnimatePresence>
      <div
        className={`fixed inset-0 z-[10000] pointer-events-none flex select-none font-sans ${
          snap.isFullscreen
            ? "items-stretch justify-stretch p-0"
            : "items-center justify-center p-3 md:p-6"
        }`}
      >
        {!snap.isFullscreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-xl pointer-events-auto"
          />
        )}

        <motion.div
          key="call-expanded"
          layout
          initial={{ scale: 0.94, opacity: 0, y: 16 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.94, opacity: 0, y: 20 }}
          transition={{ type: "spring", stiffness: 360, damping: 30 }}
          className={`pointer-events-auto relative bg-[#0e0f11] text-white border border-white/10 shadow-[0_32px_90px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden ${
            snap.isFullscreen
              ? "w-full h-[100dvh] rounded-none border-0"
              : "w-full max-w-[600px] max-h-[90dvh] rounded-[24px]"
          }`}
        >
          <div className="flex justify-center pt-2 text-white/25 shrink-0">
            <GripHorizontal className="w-5 h-4" />
          </div>

          {/* Header */}
          <div className="px-5 pt-1 pb-3 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <h2 className="text-sm font-semibold text-white truncate">
                {snap.callType === "video" ? "Video Call" : "Audio Call"}
              </h2>
              <span className="text-xs font-mono tabular-nums text-white/60">{statusLabel}</span>
              {snap.reconnecting && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-400">
                  <RefreshCw className="w-3 h-3 animate-spin" /> Reconnecting
                </span>
              )}
              {!snap.reconnecting && snap.quality && (
                <span
                  className={`hidden sm:inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
                    snap.quality.level === "good"
                      ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                      : snap.quality.level === "fair"
                        ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                        : "bg-rose-500/15 text-rose-400 border-rose-500/30"
                  }`}
                >
                  <Wifi className="w-2.5 h-2.5" />
                  <span className="capitalize">{snap.quality.level}</span>
                  {snap.quality.rttMs !== null && (
                    <span className="font-mono">{snap.quality.rttMs}ms</span>
                  )}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {snap.callType === "video" && snap.pipSupported && (
                <button
                  type="button"
                  onClick={() => callSessionManager.requestAndroidPip()}
                  className="w-8 h-8 rounded-lg bg-white/[0.07] hover:bg-white/15 grid place-items-center text-white/80 hover:text-white transition"
                  title="Picture-in-Picture"
                  aria-label="Enter Picture-in-Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => callSessionManager.setMinimized(true)}
                className="w-8 h-8 rounded-lg bg-white/[0.07] hover:bg-white/15 grid place-items-center text-white/80 hover:text-white transition"
                title="Minimize call"
                aria-label="Minimize call"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => callSessionManager.setFullscreen(!snap.isFullscreen)}
                className="w-8 h-8 rounded-lg bg-white/[0.07] hover:bg-white/15 grid place-items-center text-white/80 hover:text-white transition"
                title={snap.isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                aria-label={snap.isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Participant Grid */}
          <div className="flex-1 min-h-0 px-4 pb-4 overflow-hidden flex flex-col justify-center">
            {snap.callType === "video" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 h-full min-h-[300px] sm:min-h-[320px]">
                <div className="relative rounded-2xl overflow-hidden bg-[#1e2024] border border-white/[0.08] flex items-center justify-center min-h-[180px]">
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${snap.hasRemoteVideo && !snap.peerVideoOff ? "block" : "hidden"}`}
                  />
                  {(!snap.hasRemoteVideo || snap.peerVideoOff) && (
                    <div className="flex flex-col items-center justify-center gap-3 p-4">
                      <Avatar
                        url={peer.avatar_url}
                        name={peer.display_name}
                        size={76}
                        ring={snap.status === "connected"}
                      />
                      <span className="text-xs text-white/60">
                        {snap.status === "ringing" ? "Ringing…" : peer.display_name}
                      </span>
                    </div>
                  )}
                  <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md flex items-center gap-1.5 text-xs font-medium text-white">
                    {snap.peerMicMuted ? (
                      <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <Mic className="w-3.5 h-3.5 text-white/90 shrink-0" />
                    )}
                    <span className="truncate">{peer.display_name}</span>
                  </div>
                </div>

                <div className="relative rounded-2xl overflow-hidden bg-[#26282c] border border-white/[0.08] flex items-center justify-center min-h-[140px]">
                  <video
                    ref={localVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${!snap.videoOff ? "block" : "hidden"}`}
                    style={{ transform: snap.facingMode === "user" ? "scaleX(-1)" : undefined }}
                  />
                  {snap.videoOff && (
                    <div className="flex flex-col items-center justify-center gap-2 p-4">
                      <Avatar
                        url={profile?.avatar_url}
                        name={profile?.display_name || "You"}
                        size={72}
                      />
                      <span className="text-[11px] text-white/55">Camera off</span>
                    </div>
                  )}
                  {!snap.videoOff && (
                    <button
                      type="button"
                      onClick={() => void callSessionManager.switchCamera()}
                      className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white grid place-items-center backdrop-blur transition"
                      title="Switch camera"
                      aria-label="Switch camera"
                    >
                      <SwitchCamera className="w-4 h-4" />
                    </button>
                  )}
                  <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/55 backdrop-blur-md flex items-center gap-1.5 text-xs font-medium text-white">
                    {snap.micMuted ? (
                      <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <Mic className="w-3.5 h-3.5 text-white/90 shrink-0" />
                    )}
                    <span className="truncate">{profile?.display_name || "You"} (You)</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-8 space-y-6">
                <div className="grid grid-cols-2 gap-3 w-full max-w-md">
                  <div className="relative rounded-2xl bg-[#1e2024] border border-white/[0.08] py-8 px-4 flex flex-col items-center gap-3">
                    <Avatar
                      url={peer.avatar_url}
                      name={peer.display_name}
                      size={74}
                      ring={snap.status === "connected"}
                    />
                    <div className="flex items-center gap-1.5 text-xs font-semibold truncate max-w-full">
                      {snap.peerMicMuted && <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      <span className="truncate">{peer.display_name}</span>
                    </div>
                  </div>
                  <div className="relative rounded-2xl bg-[#26282c] border border-white/[0.08] py-8 px-4 flex flex-col items-center gap-3">
                    <Avatar
                      url={profile?.avatar_url}
                      name={profile?.display_name || "You"}
                      size={74}
                    />
                    <div className="flex items-center gap-1.5 text-xs font-semibold truncate max-w-full">
                      {snap.micMuted && <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      <span className="truncate">You</span>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-white/55 text-center">
                  You can minimize this call and keep browsing Flick or lock your screen.
                </p>
              </div>
            )}
          </div>

          {/* Audio Route Picker Popup */}
          {showRoutePicker && (
            <div className="mx-5 mb-2 p-2 rounded-2xl bg-[#1a1c20] border border-white/10 flex flex-wrap gap-1.5">
              {snap.availableAudioRoutes.map((route) => {
                const Icon = routeIcon(route);
                const selected = snap.audioRoute === route;
                return (
                  <button
                    key={route}
                    type="button"
                    onClick={() => {
                      callSessionManager.setAudioRoute(route);
                      setShowRoutePicker(false);
                    }}
                    className={`flex-1 min-w-[90px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition ${
                      selected
                        ? "bg-snap text-black"
                        : "bg-white/[0.07] text-white hover:bg-white/[0.14]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{routeLabel(route)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Control Bar */}
          <div className="px-4 py-3.5 border-t border-white/[0.08] flex items-start justify-around gap-2 shrink-0 bg-black/35">
            <button
              type="button"
              onClick={() => callSessionManager.toggleMic()}
              className="flex flex-col items-center gap-1.5 min-w-[58px] group"
              aria-label={snap.micMuted ? "Unmute microphone" : "Mute microphone"}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  snap.micMuted ? "bg-rose-500 text-white" : "bg-white/10 group-hover:bg-white/20 text-white"
                }`}
              >
                {snap.micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </span>
              <span className="text-[11px] font-medium text-white/80 leading-none">
                {snap.micMuted ? "Unmute" : "Mute"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void callSessionManager.toggleVideo()}
              className="flex flex-col items-center gap-1.5 min-w-[58px] group"
              aria-label={snap.videoOff ? "Turn camera on" : "Turn camera off"}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  snap.videoOff ? "bg-white/10 group-hover:bg-white/20 text-white" : "bg-snap text-black"
                }`}
              >
                {snap.videoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </span>
              <span className="text-[11px] font-medium text-white/80 leading-none">
                {snap.videoOff ? "Camera" : "Cam Off"}
              </span>
            </button>

            {!snap.videoOff && (
              <button
                type="button"
                onClick={() => void callSessionManager.switchCamera()}
                className="flex flex-col items-center gap-1.5 min-w-[58px] group"
                aria-label="Flip camera"
              >
                <span className="w-12 h-12 rounded-2xl bg-white/10 group-hover:bg-white/20 text-white grid place-items-center transition active:scale-95">
                  <SwitchCamera className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-medium text-white/80 leading-none">Flip</span>
              </button>
            )}

            <button
              type="button"
              onClick={cycleAudioRoute}
              className="flex flex-col items-center gap-1.5 min-w-[58px] group"
              aria-label={`Switch audio output (currently ${routeLabel(snap.audioRoute)})`}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  snap.audioRoute === "speaker" || snap.audioRoute === "bluetooth"
                    ? "bg-white/20 text-snap ring-1 ring-snap/40"
                    : "bg-white/10 group-hover:bg-white/20 text-white"
                }`}
              >
                <ActiveRouteIcon className="w-5 h-5" />
              </span>
              <span className="text-[11px] font-medium text-white/80 leading-none">
                {routeLabel(snap.audioRoute)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => callSessionManager.endCallByUser()}
              className="flex flex-col items-center gap-1.5 min-w-[58px] group"
              aria-label="End call"
            >
              <span className="w-12 h-12 rounded-2xl bg-rose-500 group-hover:bg-rose-600 text-white grid place-items-center shadow-lg shadow-rose-500/30 transition active:scale-95">
                <PhoneOff className="w-5 h-5" />
              </span>
              <span className="text-[11px] font-medium text-rose-300 leading-none">End</span>
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body,
  );
}
