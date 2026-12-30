import { useEffect, useRef, useState } from "react";
import {
  BatteryCharging,
  Bell,
  Bluetooth,
  Camera,
  CheckCircle2,
  ExternalLink,
  Headphones,
  Maximize2,
  Mic,
  Phone,
  PictureInPicture2,
  RefreshCw,
  ShieldCheck,
  Square,
  Vibrate,
  Video,
  Volume2,
} from "lucide-react";
import { toast } from "sonner";
import {
  getCallVibrationPattern,
  useCallPrefs,
  type IncomingPopupStyle,
} from "@/lib/callPrefs";
import {
  getNativeCallPermissionsStatus,
  openNativeAppDetailsSettings,
  openNativeBatterySettingsPage,
  openNativeBluetoothSettings,
  openNativeFullScreenIntentSettings,
  openNativeNotificationSettingsPage,
  type NativeAudioRoute,
  type NativeCallPermissionsStatus,
} from "@/lib/native/callBridge";
import { createLoopingAudio } from "@/lib/audioAssets";

interface PermRowProps {
  icon: typeof Mic;
  title: string;
  impact: string;
  granted: boolean;
  actionLabel: string;
  onAction: () => void;
}

function PermissionRow({
  icon: Icon,
  title,
  impact,
  granted,
  actionLabel,
  onAction,
}: PermRowProps) {
  return (
    <div className="rounded-2xl border border-border bg-card/50 p-3.5 flex items-center justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0">
        <span
          className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${
            granted ? "bg-emerald-500/15 text-emerald-500" : "bg-amber-500/15 text-amber-500"
          }`}
        >
          <Icon className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <div className="text-sm font-semibold flex items-center gap-1.5">
            <span className="truncate">{title}</span>
            {granted && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
          </div>
          <p className="text-[11px] text-muted-foreground leading-snug mt-0.5">{impact}</p>
        </div>
      </div>
      {granted ? (
        <span className="text-[11px] font-bold text-emerald-500 shrink-0">Allowed</span>
      ) : (
        <button
          type="button"
          onClick={onAction}
          className="px-2.5 py-1.5 rounded-xl bg-snap text-snap-foreground text-[11px] font-bold flex items-center gap-1 shrink-0 hover:opacity-90 transition"
        >
          <span>{actionLabel}</span>
          <ExternalLink className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

const ROUTE_OPTIONS: Array<{ id: NativeAudioRoute; label: string; icon: typeof Volume2 }> = [
  { id: "earpiece", label: "Earpiece", icon: Phone },
  { id: "speaker", label: "Speaker", icon: Volume2 },
  { id: "bluetooth", label: "Bluetooth", icon: Bluetooth },
  { id: "wired", label: "Headset", icon: Headphones },
];

export function CallSettingsPanel() {
  const { prefs, update } = useCallPrefs();
  const [nativePerms, setNativePerms] = useState<NativeCallPermissionsStatus | null>(() =>
    getNativeCallPermissionsStatus(),
  );
  const [webMicState, setWebMicState] = useState<"granted" | "denied" | "prompt" | "unknown">("unknown");
  const [webCamState, setWebCamState] = useState<"granted" | "denied" | "prompt" | "unknown">("unknown");
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const previewAudioRef = useRef<ReturnType<typeof createLoopingAudio> | null>(null);
  const previewTimerRef = useRef<number | null>(null);

  const refreshPermissions = async () => {
    const native = getNativeCallPermissionsStatus();
    setNativePerms(native);
    if (!native && typeof navigator !== "undefined" && navigator.permissions?.query) {
      try {
        const mic = await navigator.permissions.query({ name: "microphone" as PermissionName });
        setWebMicState(mic.state);
      } catch {}
      try {
        const cam = await navigator.permissions.query({ name: "camera" as PermissionName });
        setWebCamState(cam.state);
      } catch {}
    }
  };

  useEffect(() => {
    void refreshPermissions();
    const onResume = () => void refreshPermissions();
    window.addEventListener("flick:system-resume", onResume);
    window.addEventListener("focus", onResume);
    return () => {
      window.removeEventListener("flick:system-resume", onResume);
      window.removeEventListener("focus", onResume);
      stopPreview();
    };
  }, []);

  const stopPreview = () => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    previewAudioRef.current?.stop();
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(0);
      } catch {}
    }
    setPreviewPlaying(false);
  };

  const handleTestRing = (callType: "audio" | "video") => {
    if (previewPlaying) {
      stopPreview();
      return;
    }
    setPreviewPlaying(true);
    if (prefs.ringtoneEnabled) {
      if (!previewAudioRef.current) {
        previewAudioRef.current = createLoopingAudio("incomingCall", 0.75);
      }
      void previewAudioRef.current.start(0.75);
    }
    if (prefs.vibrationEnabled && typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(getCallVibrationPattern(callType, prefs.videoVibrateDistinct));
      } catch {}
    }
    toast.info(
      `Previewing ${callType === "video" ? "video" : "voice"} call alert (tap Stop anytime)`,
    );
    previewTimerRef.current = window.setTimeout(() => stopPreview(), 4000);
  };

  const requestWebPermission = async (kind: "audio" | "video") => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === "video" ? { video: true } : { audio: true },
      );
      stream.getTracks().forEach((t) => t.stop());
      toast.success(`${kind === "video" ? "Camera" : "Microphone"} access enabled.`);
      void refreshPermissions();
    } catch {
      toast.error(
        `Please allow ${kind === "video" ? "camera" : "microphone"} access in your browser/device settings.`,
      );
    }
  };

  const isNative = Boolean(nativePerms?.isNativeAndroid);
  const micGranted = isNative ? Boolean(nativePerms?.microphoneGranted) : webMicState === "granted";
  const camGranted = isNative ? Boolean(nativePerms?.cameraGranted) : webCamState === "granted";
  const notifGranted = isNative
    ? Boolean(nativePerms?.notificationsGranted)
    : typeof Notification !== "undefined" && Notification.permission === "granted";

  return (
    <div className="p-4 space-y-5 pb-12">
      {/* Header card */}
      <div className="rounded-2xl border border-snap/30 bg-gradient-to-br from-snap/10 to-background p-4">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-snap/20 text-snap grid place-items-center">
            <Phone className="w-4 h-4" />
          </span>
          <div>
            <h3 className="text-sm font-bold">Calls, Alerts &amp; Permissions</h3>
            <p className="text-xs text-muted-foreground">
              Customize incoming pop-ups, vibration, audio output, and Picture-in-Picture.
            </p>
          </div>
        </div>
      </div>

      {/* Ringtone & Vibration Controls */}
      <section className="space-y-2.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-1">
          Incoming Alerts
        </div>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <Volume2 className="w-4 h-4 text-snap shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Incoming call ringtone</div>
              <div className="text-[11px] text-muted-foreground">
                Plays Flick&apos;s ringtone when device isn&apos;t silenced
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.ringtoneEnabled}
            onChange={(e) => update({ ringtoneEnabled: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <Vibrate className="w-4 h-4 text-snap shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Call vibration</div>
              <div className="text-[11px] text-muted-foreground">
                Repeating haptic vibration while calls ring
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.vibrationEnabled}
            onChange={(e) => update({ vibrationEnabled: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <Video className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Distinct video vibration</div>
              <div className="text-[11px] text-muted-foreground">
                Faster triple-pulse pattern for video calls vs. double-pulse for voice
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!prefs.vibrationEnabled}
            checked={prefs.videoVibrateDistinct}
            onChange={(e) => update({ videoVibrateDistinct: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))] disabled:opacity-40"
          />
        </label>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <Bell className="w-4 h-4 text-snap shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Missed call notifications</div>
              <div className="text-[11px] text-muted-foreground">
                Notify if an incoming call times out unanswered
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.missedCallAlerts}
            onChange={(e) => update({ missedCallAlerts: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))]"
          />
        </label>

        {/* Preview buttons */}
        <div className="flex items-center gap-2 pt-1">
          {previewPlaying ? (
            <button
              type="button"
              onClick={stopPreview}
              className="flex-1 py-2.5 rounded-xl bg-rose-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5 fill-white" />
              <span>Stop Preview</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleTestRing("audio")}
                className="flex-1 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Test Voice Ring</span>
              </button>
              <button
                type="button"
                onClick={() => handleTestRing("video")}
                className="flex-1 py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Test Video Ring</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Incoming Call Pop-up Style */}
      <section className="space-y-2.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-1">
          Incoming Pop-up Style
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {(
            [
              { id: "fullscreen", label: "Full-Screen", sub: "WhatsApp-style call screen" },
              { id: "banner", label: "Compact Banner", sub: "Floating drop-down card" },
            ] as Array<{ id: IncomingPopupStyle; label: string; sub: string }>
          ).map((opt) => {
            const active = prefs.incomingPopupStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => update({ incomingPopupStyle: opt.id })}
                className={`p-3 rounded-2xl border text-left transition ${
                  active
                    ? "border-snap bg-snap/15"
                    : "border-border bg-card/40 hover:bg-card/70"
                }`}
              >
                <div className="text-xs font-bold flex items-center justify-between">
                  <span>{opt.label}</span>
                  {active && <span className="w-2 h-2 rounded-full bg-snap" />}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">{opt.sub}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Default Audio Output & Video Prefs */}
      <section className="space-y-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-1">
          Audio &amp; Video Defaults
        </div>

        <div className="rounded-2xl border border-border bg-card/45 p-3.5 space-y-2">
          <div className="text-xs font-bold">Voice call default output</div>
          <div className="grid grid-cols-2 gap-2">
            {ROUTE_OPTIONS.slice(0, 2).map((r) => {
              const Icon = r.icon;
              const active = prefs.defaultVoiceRoute === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => update({ defaultVoiceRoute: r.id })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                    active
                      ? "bg-snap text-snap-foreground border-snap"
                      : "bg-secondary/60 border-border text-foreground"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card/45 p-3.5 space-y-2">
          <div className="text-xs font-bold">Video call default output</div>
          <div className="grid grid-cols-2 gap-2">
            {ROUTE_OPTIONS.slice(0, 2).map((r) => {
              const Icon = r.icon;
              const active = prefs.defaultVideoRoute === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => update({ defaultVideoRoute: r.id })}
                  className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                    active
                      ? "bg-snap text-snap-foreground border-snap"
                      : "bg-secondary/60 border-border text-foreground"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <PictureInPicture2 className="w-4 h-4 text-snap shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Auto Picture-in-Picture</div>
              <div className="text-[11px] text-muted-foreground">
                Shrink video calls automatically when switching apps on Android
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.autoPipEnabled}
            onChange={(e) => update({ autoPipEnabled: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/45 p-3.5 cursor-pointer">
          <div className="flex items-center gap-3 min-w-0">
            <Camera className="w-4 h-4 text-snap shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold">Start video calls with camera on</div>
              <div className="text-[11px] text-muted-foreground">
                Turn off to join video calls with camera paused initially
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={prefs.startVideoWithCameraOn}
            onChange={(e) => update({ startVideoWithCameraOn: e.target.checked })}
            className="w-5 h-5 accent-[hsl(var(--snap))]"
          />
        </label>
      </section>

      {/* Permissions Readiness Dashboard */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-snap" />
            Call Permissions
          </span>
          <button
            type="button"
            onClick={() => void refreshPermissions()}
            className="text-[11px] font-semibold text-snap flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>

        <PermissionRow
          icon={Mic}
          title="Microphone"
          impact="Required so callers can hear your voice during calls."
          granted={micGranted}
          actionLabel={isNative ? "Settings" : "Allow"}
          onAction={() => {
            if (isNative) openNativeAppDetailsSettings();
            else void requestWebPermission("audio");
          }}
        />
        <PermissionRow
          icon={Camera}
          title="Camera"
          impact="Required for video calls and flipping between front/back lenses."
          granted={camGranted}
          actionLabel={isNative ? "Settings" : "Allow"}
          onAction={() => {
            if (isNative) openNativeAppDetailsSettings();
            else void requestWebPermission("video");
          }}
        />
        <PermissionRow
          icon={Bell}
          title="Notifications"
          impact="Delivers incoming call alerts and missed call reminders."
          granted={notifGranted}
          actionLabel="Settings"
          onAction={() => {
            if (!openNativeNotificationSettingsPage()) {
              toast.info("Enable notifications in your browser site settings.");
            }
          }}
        />

        {isNative && nativePerms && (
          <>
            <PermissionRow
              icon={Maximize2}
              title="Full-Screen Incoming Calls"
              impact="Shows incoming calls over the lock screen without pulling down the shade."
              granted={nativePerms.fullScreenIntentGranted}
              actionLabel="Allow"
              onAction={() => openNativeFullScreenIntentSettings()}
            />
            <PermissionRow
              icon={Bluetooth}
              title="Bluetooth Audio"
              impact="Routes active calls seamlessly to earbuds and car speakers."
              granted={nativePerms.bluetoothConnectGranted}
              actionLabel="Settings"
              onAction={() => openNativeBluetoothSettings()}
            />
            <PermissionRow
              icon={BatteryCharging}
              title="Unrestricted Background"
              impact="Prevents Android from pausing incoming calls while the screen sleeps."
              granted={nativePerms.batteryOptimizationIgnored}
              actionLabel="Settings"
              onAction={() => openNativeBatterySettingsPage()}
            />
          </>
        )}
      </section>
    </div>
  );
}
