import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  Bluetooth,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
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
 *  - Video call: true full-screen remote video + draggable corner PiP local camera preview (tap to swap)
 *  - Voice call: hero caller avatar + live status halo + clear timer + labeled controls
 *  - Failed connection state: clear error message + Retry connection + End call
 *  - In-app minimized floating video window (draggable) or compact audio call bar
 *  - Edge-to-edge native Android PiP surface when `inAndroidPip === true`
 */
export function PersistentCallOverlay() {
  const { profile } = useAuth();
  const snap = useCallSession();
  const [elapsedSec, setElapsedSec] = useState(() => callSessionManager.getElapsedSeconds());
  const [showRoutePicker, setShowRoutePicker] = useState(false);
  const [localMain, setLocalMain] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const miniRemoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipRemoteVideoRef = useRef<HTMLVideoElement | null>(null);

  // Reset swap view when a fresh call starts
  useEffect(() => {
    if (!snap.active) {
      setLocalMain(false);
      setShowRoutePicker(false);
    }
  }, [snap.active]);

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
    localMain,
  ]);

  if (!snap.active || !snap.peer || typeof document === "undefined") return null;

  const peer = snap.peer;
  const isFailed = snap.status === "failed";
  const isVideo = snap.callType === "video";
  const statusLabel = isFailed
    ? "Connection failed"
    : snap.status === "connected" || (snap.connectedAt && snap.status === "reconnecting")
      ? formatCallElapsed(elapsedSec)
      : snap.status === "accepting"
        ? "Accepting…"
        : snap.status === "connecting"
          ? "Connecting…"
          : snap.status === "reconnecting"
            ? "Reconnecting…"
            : "Ringing…";

  const ActiveRouteIcon = routeIcon(snap.audioRoute);

  const handleAudioRouteClick = () => {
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
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between px-2 py-0.5 rounded-lg bg-black/65 text-[10px] font-mono tabular-nums">
          <span className="truncate max-w-[90px]">{peer.display_name}</span>
          <span className="text-snap">{statusLabel}</span>
        </div>
      </div>,
      document.body,
    );
  }

  // ===== 2. IN-APP MINIMIZED FLOATING WINDOW (Video) / COMPACT BAR (Audio) =====
  if (snap.minimized) {
    if (isVideo) {
      return createPortal(
        <motion.div
          drag
          dragMomentum={false}
          initial={{ opacity: 0, scale: 0.85, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.85 }}
          className="fixed bottom-24 right-3 z-[9995] w-[148px] h-[210px] rounded-2xl overflow-hidden bg-[#0e0f11] border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.85)] text-white touch-none select-none cursor-grab active:cursor-grabbing"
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

            <div className="absolute top-2 inset-x-2 flex items-center justify-between gap-1 pointer-events-none">
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/70 backdrop-blur text-[10px] font-mono tabular-nums">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isFailed
                      ? "bg-rose-500"
                      : snap.reconnecting
                        ? "bg-amber-400 animate-ping"
                        : "bg-emerald-400 animate-pulse"
                  }`}
                />
                {statusLabel}
              </span>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-2 inset-x-2 flex items-center justify-center gap-1.5"
            >
              <button
                type="button"
                onClick={() => callSessionManager.toggleMic()}
                className={`w-8 h-8 rounded-full grid place-items-center backdrop-blur transition ${
                  snap.micMuted ? "bg-rose-500 text-white" : "bg-black/65 text-white hover:bg-black/85"
                }`}
                aria-label={snap.micMuted ? "Unmute microphone" : "Mute microphone"}
              >
                {snap.micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => callSessionManager.setMinimized(false)}
                className="w-8 h-8 rounded-full bg-black/65 hover:bg-black/85 text-white grid place-items-center backdrop-blur transition"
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
          className="pointer-events-auto w-full max-w-md rounded-2xl bg-[#0e0f11]/95 border border-snap/40 backdrop-blur-xl shadow-[0_14px_40px_rgba(0,0,0,0.85)] px-3 py-2 flex items-center justify-between gap-2.5 text-white cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="relative shrink-0">
              <Avatar url={peer.avatar_url} name={peer.display_name} size={34} />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-[#0e0f11] ${
                  isFailed
                    ? "bg-rose-500"
                    : snap.reconnecting
                      ? "bg-amber-400 animate-ping"
                      : "bg-emerald-400"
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

          <div onClick={(e) => e.stopPropagation()} className="flex items-center gap-1.5 shrink-0">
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
  const showRemoteAsMain = !localMain;

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[10000] pointer-events-auto flex flex-col select-none font-sans text-white bg-[#09090b]">
        {/* Full-screen background video stage or Voice gradient */}
        <div
          className="relative flex-1 min-h-0 overflow-hidden flex flex-col"
          style={
            isVideo
              ? { background: "#070708" }
              : {
                  background:
                    "radial-gradient(circle at 50% 28%, rgba(197,232,99,0.14) 0%, #09090b 62%)",
                }
          }
        >
          {/* Video Call Full-Screen Stage */}
          {isVideo && (
            <>
              <video
                ref={showRemoteAsMain ? remoteVideoRef : localVideoRef}
                autoPlay
                playsInline
                muted
                className={`absolute inset-0 w-full h-full object-cover ${
                  showRemoteAsMain
                    ? snap.hasRemoteVideo && !snap.peerVideoOff
                      ? "block"
                      : "hidden"
                    : !snap.videoOff
                      ? "block"
                      : "hidden"
                }`}
                style={{
                  transform:
                    !showRemoteAsMain && snap.facingMode === "user" ? "scaleX(-1)" : undefined,
                }}
              />

              {/* Fallback when main video camera is off / waiting */}
              {(showRemoteAsMain ? !snap.hasRemoteVideo || snap.peerVideoOff : snap.videoOff) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 bg-gradient-to-b from-[#0b1622] via-[#09090b] to-[#050506]">
                  <Avatar
                    url={showRemoteAsMain ? peer.avatar_url : profile?.avatar_url}
                    name={showRemoteAsMain ? peer.display_name : profile?.display_name || "You"}
                    size={104}
                    ring={snap.status === "connected"}
                  />
                  <div className="text-center">
                    <div className="text-xl font-bold text-white">
                      {showRemoteAsMain ? peer.display_name : "Your Camera"}
                    </div>
                    <p className="text-xs text-white/60 mt-1">
                      {showRemoteAsMain
                        ? snap.status === "connected"
                          ? "Waiting for camera video…"
                          : statusLabel
                        : "Camera is off"}
                    </p>
                  </div>
                </div>
              )}

              {/* Subtle top/bottom legibility scrims */}
              <div className="pointer-events-none absolute top-0 inset-x-0 h-28 bg-gradient-to-b from-black/75 to-transparent" />
              <div className="pointer-events-none absolute bottom-0 inset-x-0 h-32 bg-gradient-to-t from-black/80 to-transparent" />

              {/* Draggable corner PiP preview (tap to swap local/remote) */}
              <motion.div
                drag
                dragMomentum={false}
                onClick={() => setLocalMain((v) => !v)}
                className="absolute top-[max(4.75rem,calc(env(safe-area-inset-top)+3.75rem))] right-3.5 z-20 w-[108px] h-[152px] rounded-2xl overflow-hidden bg-[#181a1f] border border-white/25 shadow-[0_14px_38px_rgba(0,0,0,0.7)] cursor-grab active:cursor-grabbing flex items-center justify-center"
                title="Tap to swap camera view"
              >
                <video
                  ref={showRemoteAsMain ? localVideoRef : remoteVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${
                    showRemoteAsMain
                      ? !snap.videoOff
                        ? "block"
                        : "hidden"
                      : snap.hasRemoteVideo && !snap.peerVideoOff
                        ? "block"
                        : "hidden"
                  }`}
                  style={{
                    transform:
                      showRemoteAsMain && snap.facingMode === "user" ? "scaleX(-1)" : undefined,
                  }}
                />
                {(showRemoteAsMain ? snap.videoOff : !snap.hasRemoteVideo || snap.peerVideoOff) && (
                  <div className="flex flex-col items-center gap-1.5 p-2 text-center">
                    <Avatar
                      url={showRemoteAsMain ? profile?.avatar_url : peer.avatar_url}
                      name={showRemoteAsMain ? profile?.display_name || "You" : peer.display_name}
                      size={40}
                    />
                    <span className="text-[10px] text-white/70 truncate max-w-[84px]">
                      {showRemoteAsMain ? "Cam off" : peer.display_name}
                    </span>
                  </div>
                )}
                {showRemoteAsMain && !snap.videoOff && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void callSessionManager.switchCamera();
                    }}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white grid place-items-center"
                    aria-label="Flip camera"
                  >
                    <SwitchCamera className="w-3.5 h-3.5" />
                  </button>
                )}
                <div className="absolute bottom-1.5 left-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/60 text-[10px] font-medium truncate text-center">
                  {showRemoteAsMain ? "You" : peer.display_name}
                </div>
              </motion.div>
            </>
          )}

          {/* Top Header Bar */}
          <div className="relative z-10 px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold truncate">{peer.display_name}</span>
                  {snap.peerMicMuted && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/25 text-rose-300 text-[10px] font-semibold">
                      <MicOff className="w-2.5 h-2.5" /> Muted
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-white/75 mt-0.5">
                  <span>{statusLabel}</span>
                  {snap.reconnecting && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold text-amber-300">
                      <RefreshCw className="w-3 h-3 animate-spin" /> Reconnecting
                    </span>
                  )}
                  {!snap.reconnecting && !isFailed && snap.quality && (
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded-md border ${
                        snap.quality.level === "good"
                          ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/35"
                          : snap.quality.level === "fair"
                            ? "bg-amber-500/20 text-amber-300 border-amber-500/35"
                            : "bg-rose-500/20 text-rose-300 border-rose-500/35"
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
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isVideo && snap.pipSupported && (
                <button
                  type="button"
                  onClick={() => callSessionManager.requestAndroidPip()}
                  className="w-9 h-9 rounded-xl bg-black/45 hover:bg-black/65 border border-white/15 grid place-items-center text-white transition"
                  title="Picture-in-Picture"
                  aria-label="Enter Picture-in-Picture"
                >
                  <PictureInPicture2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => callSessionManager.setMinimized(true)}
                className="w-9 h-9 rounded-xl bg-black/45 hover:bg-black/65 border border-white/15 grid place-items-center text-white transition"
                title="Minimize call"
                aria-label="Minimize call"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Voice Call Hero Stage */}
          {!isVideo && (
            <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 pb-8 text-center">
              <div className="relative mb-6">
                {snap.status === "connected" ? (
                  <span className="absolute -inset-4 rounded-full border border-snap/35 animate-pulse" />
                ) : !isFailed ? (
                  <span className="absolute -inset-5 rounded-full bg-snap/15 animate-ping" />
                ) : null}
                <Avatar
                  url={peer.avatar_url}
                  name={peer.display_name}
                  size={128}
                  ring={snap.status === "connected"}
                />
              </div>
              <h2 className="text-2xl font-bold tracking-tight">{peer.display_name}</h2>
              {peer.handle && (
                <p className="text-xs text-white/55 mt-1">@{peer.handle.replace(/^@+/, "")}</p>
              )}
              <div
                className={`mt-3 text-base font-mono tabular-nums font-semibold ${
                  isFailed ? "text-rose-400" : snap.reconnecting ? "text-amber-300" : "text-snap"
                }`}
              >
                {statusLabel}
              </div>
              {!isFailed && (
                <p className="text-xs text-white/50 mt-4 max-w-xs leading-relaxed">
                  You can minimize this call, switch apps, or lock your screen while staying connected.
                </p>
              )}
            </div>
          )}

          {/* Connection Failed Card with Retry */}
          {isFailed && (
            <div className="absolute inset-x-4 bottom-4 z-30 mx-auto max-w-md rounded-2xl bg-[#181214]/95 border border-rose-500/40 p-4 backdrop-blur-xl shadow-2xl">
              <div className="flex items-start gap-3">
                <span className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 grid place-items-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-white">Couldn&apos;t connect call</h3>
                  <p className="text-xs text-white/70 mt-1 leading-relaxed">
                    {snap.failureReason || "Network connection timed out before media started."}
                  </p>
                  <div className="flex items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() => callSessionManager.retryConnection()}
                      className="px-4 py-2 rounded-xl bg-snap text-black font-bold text-xs flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Retry connection</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => callSessionManager.endCallByUser()}
                      className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs transition"
                    >
                      End call
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Audio Route Picker Sheet */}
        {showRoutePicker && (
          <div className="relative z-20 px-4 py-2.5 bg-[#121316] border-t border-white/10">
            <div className="max-w-lg mx-auto">
              <div className="text-[11px] font-semibold text-white/55 mb-2 uppercase tracking-wider">
                Audio Output
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                      className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-bold transition ${
                        selected
                          ? "bg-snap text-black"
                          : "bg-white/[0.08] text-white hover:bg-white/[0.15]"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{routeLabel(route)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Clear, Unambiguous Bottom Control Dock */}
        <div className="relative z-20 px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[#0e0f12] border-t border-white/10">
          <div className="max-w-lg mx-auto flex items-start justify-around gap-1.5">
            <button
              type="button"
              onClick={() => callSessionManager.toggleMic()}
              className="flex flex-col items-center gap-1.5 min-w-[56px] group"
              aria-label={snap.micMuted ? "Unmute microphone" : "Mute microphone"}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  snap.micMuted
                    ? "bg-rose-500 text-white shadow-lg shadow-rose-500/25"
                    : "bg-white/10 group-hover:bg-white/20 text-white"
                }`}
              >
                {snap.micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </span>
              <span
                className={`text-[11px] font-semibold leading-none ${
                  snap.micMuted ? "text-rose-300" : "text-white/80"
                }`}
              >
                {snap.micMuted ? "Muted" : "Mic On"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void callSessionManager.toggleVideo()}
              className="flex flex-col items-center gap-1.5 min-w-[56px] group"
              aria-label={snap.videoOff ? "Turn camera on" : "Turn camera off"}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  snap.videoOff
                    ? "bg-white/10 group-hover:bg-white/20 text-white"
                    : "bg-snap text-black"
                }`}
              >
                {snap.videoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </span>
              <span
                className={`text-[11px] font-semibold leading-none ${
                  snap.videoOff ? "text-white/80" : "text-snap"
                }`}
              >
                {snap.videoOff ? "Cam Off" : "Cam On"}
              </span>
            </button>

            {!snap.videoOff && (
              <button
                type="button"
                onClick={() => void callSessionManager.switchCamera()}
                className="flex flex-col items-center gap-1.5 min-w-[56px] group"
                aria-label="Flip camera"
              >
                <span className="w-12 h-12 rounded-2xl bg-white/10 group-hover:bg-white/20 text-white grid place-items-center transition active:scale-95">
                  <SwitchCamera className="w-5 h-5" />
                </span>
                <span className="text-[11px] font-semibold text-white/80 leading-none">Flip</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleAudioRouteClick}
              className="flex flex-col items-center gap-1.5 min-w-[56px] group"
              aria-label={`Audio output: ${routeLabel(snap.audioRoute)}. Tap to change`}
            >
              <span
                className={`w-12 h-12 rounded-2xl grid place-items-center transition active:scale-95 ${
                  showRoutePicker || snap.audioRoute === "speaker" || snap.audioRoute === "bluetooth"
                    ? "bg-white/20 text-snap ring-1 ring-snap/45"
                    : "bg-white/10 group-hover:bg-white/20 text-white"
                }`}
              >
                <ActiveRouteIcon className="w-5 h-5" />
              </span>
              <span className="text-[11px] font-semibold text-white/80 leading-none">
                {routeLabel(snap.audioRoute)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => callSessionManager.endCallByUser()}
              className="flex flex-col items-center gap-1.5 min-w-[56px] group"
              aria-label="End call"
            >
              <span className="w-12 h-12 rounded-2xl bg-rose-500 group-hover:bg-rose-600 text-white grid place-items-center shadow-lg shadow-rose-500/30 transition active:scale-95">
                <PhoneOff className="w-5 h-5" />
              </span>
              <span className="text-[11px] font-semibold text-rose-300 leading-none">End</span>
            </button>
          </div>
        </div>
      </div>
    </AnimatePresence>,
    document.body,
  );
}
