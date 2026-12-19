import { useEffect, useState, useCallback } from "react";
import { BellOff, BellRing, Loader2, Sparkles, Monitor, Globe, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { initWebPush, requestWebPushPermission, linkWebPushUser } from "@/lib/webPush";
import { useAuth } from "@/lib/auth";
import {
  triggerNotchNotification,
  getStoredNotchStyle,
  setStoredNotchStyle,
  type NotchStyle,
} from "@/lib/notchNotification";
import {
  getSmartPushCapabilities,
  requestSmartNativePermission,
  sendSmartNativeNotification,
  useSmartPushMode,
  type SmartPushCapabilities,
  type SmartPushMode,
} from "@/lib/notifications/smartPush";

type Status = "unsupported" | "default" | "granted" | "denied";

function readPermission(): Status {
  if (typeof window === "undefined") return "unsupported";
  if ((window as unknown as { electronAPI?: { isElectron?: boolean } }).electronAPI?.isElectron) {
    return "granted";
  }
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission as Status;
}

const SMART_MODES: { value: SmartPushMode; label: string; hint: string }[] = [
  { value: "smart", label: "Smart Coalescing", hint: "Batches bursts & suppresses active chats" },
  { value: "priority_only", label: "Priority Only", hint: "DMs, mentions & breaking news only" },
  { value: "all", label: "All Alerts", hint: "Every enabled activity fires OS push" },
];

export function PushStatusCard() {
  const { user } = useAuth();
  const [status, setStatus] = useState<Status>(readPermission);
  const [caps, setCaps] = useState<SmartPushCapabilities | null>(null);
  const [busy, setBusy] = useState(false);
  const [notchStyle, setNotchStyle] = useState<NotchStyle>(getStoredNotchStyle);
  const [smartMode, setSmartMode] = useSmartPushMode();

  const refresh = useCallback(async () => {
    setStatus(readPermission());
    const nextCaps = await getSmartPushCapabilities();
    setCaps(nextCaps);
  }, []);

  useEffect(() => {
    void refresh();
    void initWebPush();
    const onVis = () => void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [refresh]);

  const enable = async () => {
    setBusy(true);
    try {
      await requestSmartNativePermission();
      await requestWebPushPermission();
      if (user?.id) await linkWebPushUser(user.id);
      await refresh();
      if (readPermission() === "granted") {
        toast.success("Native push notifications enabled on this device!");
        triggerNotchNotification({
          kind: "system",
          title: "Native Push Active",
          message: "Smart OS alerts enabled for Web & Desktop",
          actor: { id: "flick", handle: "flick", display_name: "Flick System" },
        });
      } else if (typeof Notification !== "undefined" && Notification.permission === "denied") {
        toast.error("Notifications are blocked in your browser site settings.");
      }
    } finally {
      setBusy(false);
    }
  };

  const testNativeAlert = async () => {
    triggerNotchNotification({
      kind: "message",
      title: "Flick Smart Push",
      message: "Native alert test delivered",
      url: "/messages",
      actor: {
        id: "flick-system",
        handle: "flick",
        display_name: "Flick System",
      },
    });

    const result = await sendSmartNativeNotification({
      kind: "message",
      title: "Flick Native Push Test",
      body: "Instant OS notifications are active and click-to-open is ready.",
      url: "/messages",
      tag: `test-push-${Date.now()}`,
      urgency: "normal",
      forceEvenIfFocused: true,
    });

    if (result.delivered) {
      toast.success(
        `Delivered native push via ${
          result.channel === "electron"
            ? "Windows .exe Toast"
            : result.channel === "sw"
              ? "Web Service Worker"
              : result.channel === "android"
                ? "Android Notification"
                : "Browser Notification"
        }`
      );
    } else if (result.reason === "browser_permission_missing") {
      toast.info("In-app banner shown. Click Enable to grant OS notification permission.");
    } else {
      toast.info(`In-app banner shown (${result.reason || "filtered by smart rules"})`);
    }
  };

  const meta = {
    granted: {
      label: caps?.platform === "electron" ? "Windows .exe Ready" : "Enabled",
      tone: "text-snap",
      Icon: BellRing,
      sub: caps?.platform === "electron"
        ? "Windows Action Center & System Tray notifications active"
        : caps?.swActive
          ? "Service Worker OS notifications ready even when tab is minimized"
          : "Native browser notifications enabled",
    },
    denied: {
      label: "Blocked",
      tone: "text-destructive",
      Icon: BellOff,
      sub: "Allow notifications in browser site settings",
    },
    default: {
      label: "Needs Permission",
      tone: "text-amber-400",
      Icon: BellRing,
      sub: "Enable OS-level notifications for background alerts",
    },
    unsupported: {
      label: "In-App Active",
      tone: "text-snap",
      Icon: BellRing,
      sub: "In-app notifications enabled",
    },
  }[status];

  const PlatformIcon =
    caps?.platform === "electron" ? Monitor : caps?.platform === "android" ? Smartphone : Globe;

  return (
    <div className="mx-4 mb-4 rounded-2xl border border-border bg-card/40 p-4 space-y-3">
      <div className="flex items-center gap-3">
        <meta.Icon className={`w-5 h-5 ${meta.tone} shrink-0`} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium flex items-center gap-2 flex-wrap">
            <span>Native Push Notifications</span>
            <span className={`text-[11px] font-mono uppercase tracking-wider ${meta.tone}`}>
              · {meta.label}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{meta.sub}</p>
        </div>
        {status !== "granted" && status !== "unsupported" && (
          <button
            type="button"
            onClick={enable}
            disabled={busy || status === "denied"}
            className="shrink-0 rounded-xl bg-snap text-snap-foreground text-xs font-semibold px-3.5 py-2 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {status === "denied" ? "Blocked" : "Enable OS Push"}
          </button>
        )}
      </div>

      {/* Smart Delivery Mode Selector */}
      <div className="pt-2.5 border-t border-border/50 space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="font-semibold flex items-center gap-1.5 text-foreground/90">
            <PlatformIcon className="w-3.5 h-3.5 text-snap" />
            Smart Delivery Mode
          </span>
          <span className="font-mono">
            {SMART_MODES.find((m) => m.value === smartMode)?.hint}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {SMART_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => {
                setSmartMode(m.value);
                toast.success(`Smart push set to ${m.label}`);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition border whitespace-nowrap truncate ${
                smartMode === m.value
                  ? "bg-snap text-snap-foreground border-transparent"
                  : "bg-secondary/60 text-muted-foreground hover:text-foreground border-border/60"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* In-App Notification Quick Controls */}
      <div className="pt-2.5 border-t border-border/50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-semibold text-muted-foreground">Banner:</span>
          {(["big-card", "expanded", "glow", "live", "minimal"] as NotchStyle[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setNotchStyle(s);
                setStoredNotchStyle(s);
                toast.success(`Switched banner style to ${s.toUpperCase()}`);
              }}
              className={`px-2 py-1 rounded-lg text-[10px] font-mono uppercase font-bold transition ${
                notchStyle === s
                  ? "bg-snap text-black"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "big-card" ? "card" : s}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void testNativeAlert()}
          className="px-3 py-1.5 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold text-snap flex items-center gap-1.5 transition whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Test Native Push</span>
        </button>
      </div>
    </div>
  );
}
