import { useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  Bell,
  CloudUpload,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useAppPrefs } from "@/lib/appPrefs";
import { getAppOrigin } from "@/lib/appLinks";
import {
  openNativeBatterySettings,
  openNativeFullScreenIntentSettings,
  openNativeNotificationSettings,
  triggerManualBackgroundSync,
  useBackgroundStatus,
} from "@/lib/background/backgroundManager";
import { requestPushPermission, loginPushUser } from "@/lib/native/onesignal";
import { linkWebPushUser, requestWebPushPermission } from "@/lib/webPush";

const STATE_META = {
  connected: {
    label: "Connected",
    tone: "text-emerald-500",
    dot: "bg-emerald-500",
    sub: "Push delivery and sync are ready.",
  },
  reconnecting: {
    label: "Reconnecting",
    tone: "text-amber-500",
    dot: "bg-amber-500 animate-pulse",
    sub: "Syncing pending messages and alerts.",
  },
  offline: {
    label: "Offline",
    tone: "text-destructive",
    dot: "bg-destructive",
    sub: "Outgoing messages stay queued until internet returns.",
  },
  background: {
    label: "Background",
    tone: "text-sky-500",
    dot: "bg-sky-500",
    sub: "Low-power push mode active while you use other apps.",
  },
} as const;

function formatLastSync(ts: number | null | undefined): string {
  if (!ts || ts <= 0) return "Not synced yet";
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 15) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function BackgroundActivityPanel() {
  const { user } = useAuth();
  const { prefs, update } = useAppPrefs();
  const status = useBackgroundStatus();
  const [manualBusy, setManualBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const meta = STATE_META[status.connectionState];
  const native = status.nativeStatus;
  const lastSyncMs = status.lastSyncAt ?? (native?.lastSyncAttemptMs ? native.lastSyncAttemptMs : null);

  const webNotifPerm =
    typeof Notification !== "undefined" ? Notification.permission : "unsupported";
  const notifGranted = status.nativeSupported
    ? Boolean(native?.notificationPermissionGranted)
    : webNotifPerm === "granted";

  const handleSyncNow = async () => {
    setManualBusy(true);
    try {
      const res = await triggerManualBackgroundSync(user?.id ?? null);
      if (res.sent > 0) {
        toast.success(`Synced ${res.sent} pending message${res.sent === 1 ? "" : "s"}.`);
      } else if (res.failed > 0) {
        toast.error("Some queued messages could not send yet. Will retry automatically.");
      } else {
        toast.success("Everything is up to date.");
      }
    } finally {
      setManualBusy(false);
    }
  };

  const handleOpenNotifSettings = () => {
    if (!openNativeNotificationSettings()) {
      toast.info("Manage notification permissions in your browser site settings.");
    }
  };

  const handleOpenBatterySettings = () => {
    if (!openNativeBatterySettings()) {
      toast.info("Battery optimization controls are available in the Android app.");
    }
  };

  const handleSendTestPush = async () => {
    if (!user?.id) {
      toast.error("Sign in first to test push notifications.");
      return;
    }
    setTestBusy(true);
    setTestResult(null);
    try {
      // Ensure this device is actively linked & opted in before testing
      if (status.nativeSupported) {
        await loginPushUser(user.id);
      } else {
        if (typeof Notification !== "undefined" && Notification.permission !== "granted") {
          await requestWebPushPermission();
        }
        await linkWebPushUser(user.id);
      }

      const res = await fetch(`${getAppOrigin()}/api/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "message",
          title: "Flick · Test Push",
          message: "If you see this, native push is working!",
          actor: { id: "flick-self-test", display_name: "Flick Test" },
          recipients: [user.id],
          url: "/messages",
          dedupe_id: `self-test:${user.id}:${Date.now()}`,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        status?: string;
        provider_recipients?: number | null;
        provider_errors?: unknown;
        android_channel?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        setTestResult({ ok: false, text: json?.error || `HTTP ${res.status}` });
        toast.error(json?.error || `Push test failed (HTTP ${res.status})`);
      } else if (json?.status === "NO_SUBSCRIBERS") {
        setTestResult({
          ok: false,
          text: `No subscribed device linked to ID ${user.id.slice(0, 8)}… yet.`,
        });
        toast.error("No subscribed device is linked to your account yet.");
      } else {
        const count =
          typeof json?.provider_recipients === "number"
            ? ` (${json.provider_recipients} device${json.provider_recipients === 1 ? "" : "s"})`
            : "";
        setTestResult({
          ok: true,
          text: `Sent to OneSignal${count} · ${json?.android_channel || "push"}`,
        });
        toast.success(`Test push sent${count}!`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error";
      setTestResult({ ok: false, text: msg });
      toast.error(msg);
    } finally {
      setTestBusy(false);
    }
  };

  const toggles: Array<{
    key:
      | "backgroundSyncEnabled"
      | "notificationsDMs"
      | "socialNotificationsEnabled"
      | "backgroundUploads"
      | "dataSavingMode"
      | "backgroundOngoingStatus";
    label: string;
    sub: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      key: "backgroundSyncEnabled",
      label: "Background synchronization",
      sub: "Retry queued messages and refresh alerts when connectivity returns",
      icon: RefreshCw,
    },
    {
      key: "notificationsDMs",
      label: "Message notifications",
      sub: "Deliver incoming direct message alerts in the background",
      icon: Bell,
    },
    {
      key: "socialNotificationsEnabled",
      label: "Social notifications",
      sub: "Likes, follows, comments, replies, stories, and mentions",
      icon: Zap,
    },
    {
      key: "backgroundUploads",
      label: "Background uploads",
      sub: "Resume deferred uploads automatically after network drops",
      icon: CloudUpload,
    },
    {
      key: "dataSavingMode",
      label: "Data-saving mode",
      sub: "Run periodic background sync only on unmetered Wi-Fi",
      icon: Wifi,
    },
    {
      key: "backgroundOngoingStatus",
      label: "Ongoing status notification",
      sub: "Optional silent Android notification showing when FLICK background sync is active",
      icon: Smartphone,
    },
  ];

  return (
    <div className="p-4 space-y-4">
      {/* Connection & Pending Queue Summary */}
      <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${meta.dot}`} />
              <span className={`text-sm font-bold ${meta.tone}`}>{meta.label}</span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">{meta.sub}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={manualBusy || status.isSyncing}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-snap text-snap-foreground px-3.5 py-2 text-xs font-bold disabled:opacity-60 cursor-pointer transition hover:opacity-95"
          >
            {manualBusy || status.isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Sync now
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border/60">
          <div className="rounded-xl bg-secondary/50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              Pending messages
            </div>
            <div className="text-sm font-bold text-foreground tabular-nums mt-0.5">
              {status.pendingOutboxCount}
            </div>
          </div>
          <div className="rounded-xl bg-secondary/50 px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
              Last sync
            </div>
            <div className="text-sm font-bold text-foreground tabular-nums mt-0.5">
              {formatLastSync(lastSyncMs)}
            </div>
          </div>
        </div>
      </div>

      {/* Missing FCM diagnostic on native Android builds without google-services.json */}
      {status.nativeSupported && native && native.hasFirebase === false && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="leading-relaxed text-amber-950 dark:text-amber-100">
            <span className="font-bold">Push wakeups not configured in this APK build.</span>{" "}
            Firebase Cloud Messaging (<code className="font-mono text-[11px]">google-services.json</code>) is missing from{" "}
            <code className="font-mono text-[11px]">android/app/</code>, so Android cannot wake Flick when closed, locked, or restarted. Add{" "}
            <code className="font-mono text-[11px]">google-services.json</code> (or set the{" "}
            <code className="font-mono text-[11px]">GOOGLE_SERVICES_JSON</code> GitHub secret) and rebuild the APK.
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="space-y-2.5">
        <div className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground px-1">
          Background Preferences
        </div>
        {toggles.map((item) => {
          const Icon = item.icon;
          const checked = Boolean(prefs[item.key]);
          return (
            <label
              key={item.key}
              className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer hover:bg-card/60 transition"
            >
              <Icon className="w-4 h-4 text-snap shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-foreground">{item.label}</div>
                <div className="text-xs text-muted-foreground mt-0.5">{item.sub}</div>
              </div>
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => {
                  const val = e.target.checked;
                  update({ [item.key]: val });
                  if (item.key === "backgroundOngoingStatus" && val && !notifGranted) {
                    toast.info("Allow notifications so Android can show the optional status bar indicator.");
                  }
                }}
                className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer shrink-0"
              />
            </label>
          );
        })}
      </div>

      {/* Separate OS Permissions & Battery Guidance */}
      <div className="space-y-2.5">
        <div className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground px-1">
          System Permissions
        </div>

        <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <Bell className="w-4 h-4 text-snap shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                <span>Notification permission</span>
                <span
                  className={`text-[10px] font-mono uppercase tracking-wider ${
                    notifGranted ? "text-emerald-500" : "text-amber-500"
                  }`}
                >
                  {notifGranted ? "Allowed" : "Needs attention"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Required by the OS to display incoming message, call, and social alerts.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {status.nativeSupported && !notifGranted && (
              <button
                type="button"
                onClick={() => void requestPushPermission()}
                className="rounded-xl bg-snap text-snap-foreground px-3 py-1.5 text-xs font-bold cursor-pointer hover:opacity-95"
              >
                Enable
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenNotifSettings}
              className="rounded-xl bg-secondary hover:bg-secondary/80 border border-border px-3 py-1.5 text-xs font-semibold text-foreground cursor-pointer"
            >
              Open
            </button>
          </div>
        </div>

        {status.nativeSupported && native && typeof native.oneSignalInitialized === "boolean" && (
          <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <ShieldCheck className="w-4 h-4 text-snap shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                  <span>Push registration</span>
                  <span
                    className={`text-[10px] font-mono uppercase tracking-wider ${
                      native.oneSignalRegistered ? "text-emerald-500" : "text-amber-500"
                    }`}
                  >
                    {native.oneSignalRegistered ? "Registered" : "Pending"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {native.oneSignalRegistered
                    ? native.oneSignalOptedIn
                      ? "Device is registered with OneSignal and opted in for background push."
                      : "Device is registered — enable notification permission to receive alerts."
                    : "Waiting for a server-assigned OneSignal subscription ID (requires internet and FCM setup)."}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <BatteryCharging className="w-4 h-4 text-snap shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                <span>Battery optimization</span>
                <span
                  className={`text-[10px] font-mono uppercase tracking-wider ${
                    !status.nativeSupported
                      ? "text-muted-foreground"
                      : native?.ignoringBatteryOptimizations
                        ? "text-emerald-500"
                        : "text-amber-500"
                  }`}
                >
                  {status.nativeSupported
                    ? native?.ignoringBatteryOptimizations
                      ? "Unrestricted"
                      : "Standard (may delay)"
                    : "Android only"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {status.nativeSupported
                  ? "Separate from notification permission. If your phone delays alerts on Doze or manufacturer battery savers, allow Unrestricted background usage."
                  : "On Android, you can allow Unrestricted battery usage so delayed sync runs reliably."}
              </p>
            </div>
          </div>
          {status.nativeSupported && (
            <button
              type="button"
              onClick={handleOpenBatterySettings}
              className="shrink-0 rounded-xl bg-secondary hover:bg-secondary/80 border border-border px-3 py-1.5 text-xs font-semibold text-foreground cursor-pointer"
            >
              Settings
            </button>
          )}
        </div>

        {status.nativeSupported && native && (
          <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <Smartphone className="w-4 h-4 text-snap shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                  <span>Full-screen incoming calls</span>
                  <span
                    className={`text-[10px] font-mono uppercase tracking-wider ${
                      native.canUseFullScreenIntent !== false ? "text-emerald-500" : "text-amber-500"
                    }`}
                  >
                    {native.canUseFullScreenIntent !== false ? "Allowed" : "Enable for lock screen"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Allows incoming Flick voice and video calls to wake your lock screen with Answer and Decline buttons.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openNativeFullScreenIntentSettings()}
              className="shrink-0 rounded-xl bg-secondary hover:bg-secondary/80 border border-border px-3 py-1.5 text-xs font-semibold text-foreground cursor-pointer"
            >
              Settings
            </button>
          </div>
        )}

        {/* Live End-to-End Test Push */}
        {user?.id && (
          <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <Send className="w-4 h-4 text-snap shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                  <span>Test push delivery</span>
                  <span className="text-[10px] font-mono text-muted-foreground">
                    ID: {user.id.slice(0, 8)}…
                  </span>
                </div>
                <p
                  className={`text-xs mt-0.5 ${
                    testResult
                      ? testResult.ok
                        ? "text-emerald-500"
                        : "text-amber-500"
                      : "text-muted-foreground"
                  }`}
                >
                  {testResult
                    ? testResult.text
                    : "Sends a real alert through /api/notify and OneSignal to your account."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSendTestPush()}
              disabled={testBusy}
              className="shrink-0 rounded-xl bg-snap text-snap-foreground px-3 py-1.5 text-xs font-bold cursor-pointer hover:opacity-95 disabled:opacity-60 flex items-center gap-1.5"
            >
              {testBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Test
            </button>
          </div>
        )}
      </div>

      {/* Honest Architecture & Privacy Note */}
      <div className="rounded-2xl border border-border/70 bg-secondary/30 p-3.5 flex items-start gap-2.5 text-xs text-muted-foreground">
        {status.connectionState === "offline" ? (
          <WifiOff className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
        ) : (
          <ShieldCheck className="w-4 h-4 text-snap shrink-0 mt-0.5" />
        )}
        <p className="leading-relaxed">
          Push notifications wake FLICK when new events arrive, and deferred WorkManager sync retries
          queued messages after connectivity returns. Background sync never records audio, uses your
          microphone, or runs continuous polling.
        </p>
      </div>
    </div>
  );
}
