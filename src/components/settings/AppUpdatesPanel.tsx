import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
  DownloadCloud,
  Layers,
  HardDrive,
  Smartphone,
  Globe,
  Monitor,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { playSound } from "@/lib/soundEngine";
import {
  applyInAppUpdate,
  checkForAppUpdates,
  clearAssetCachesSafely,
  getAutoInlineUpdateEnabled,
  getCurrentPlatformLabel,
  getInlineUpdateStatus,
  getInstalledAppVersion,
  setAutoInlineUpdateEnabled,
  UPDATE_EVENT,
  UPDATE_STATE_EVENT,
  type AppUpdateInfo,
  type InlineUpdateState,
} from "@/lib/appUpdater";

export function AppUpdatesPanel() {
  const [checking, setChecking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [autoInline, setAutoInline] = useState<boolean>(() => getAutoInlineUpdateEnabled());
  const [inlineState, setInlineState] = useState<InlineUpdateState>(
    () => getInlineUpdateStatus().state,
  );
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [cacheCount, setCacheCount] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(
    () => getInlineUpdateStatus().info,
  );
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const installed = getInstalledAppVersion();
  const platform = getCurrentPlatformLabel();

  const inspectCaches = useCallback(async () => {
    try {
      if ("caches" in window) {
        const keys = await window.caches.keys();
        setCacheCount(keys.length);
      } else {
        setCacheCount(0);
      }
    } catch {
      setCacheCount(0);
    }
  }, []);

  useEffect(() => {
    void inspectCaches();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onUpdateAvailable = (e: Event) => {
      const detail = (e as CustomEvent<AppUpdateInfo>).detail;
      if (detail) setUpdateInfo(detail);
    };
    const onUpdateState = (e: Event) => {
      const detail = (e as CustomEvent<{ state: InlineUpdateState; info: AppUpdateInfo | null }>)
        .detail;
      if (detail?.state) setInlineState(detail.state);
      if (detail?.info) setUpdateInfo(detail.info);
    };
    const onPref = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled: boolean }>).detail;
      if (typeof detail?.enabled === "boolean") setAutoInline(detail.enabled);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener(UPDATE_EVENT, onUpdateAvailable);
    window.addEventListener(UPDATE_STATE_EVENT, onUpdateState);
    window.addEventListener("flick:auto-update-pref", onPref);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener(UPDATE_EVENT, onUpdateAvailable);
      window.removeEventListener(UPDATE_STATE_EVENT, onUpdateState);
      window.removeEventListener("flick:auto-update-pref", onPref);
    };
  }, [inspectCaches]);

  const handleToggleAutoInline = (enabled: boolean) => {
    setAutoInline(enabled);
    setAutoInlineUpdateEnabled(enabled);
    toast.success(
      enabled
        ? "Automatic inline updates enabled — you'll stay signed in."
        : "Automatic inline updates paused. Updates will wait for your tap.",
    );
  };

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const info = await checkForAppUpdates();
      setUpdateInfo(info);
      setLastChecked(
        new Date(info.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      );
      if (info.hasUpdate) {
        toast.success(`Update staged: v${info.latestVersion} (${info.latestBuildId}).`);
      } else {
        toast.success(`Flick v${info.currentVersion} is up to date.`);
      }
      await inspectCaches();
    } catch {
      toast.error("Unable to check for updates right now.");
    } finally {
      setChecking(false);
    }
  };

  const handleApplyUpdate = async () => {
    setApplying(true);
    try {
      toast.success("Switching seamlessly — keeping your session signed in…");
      await applyInAppUpdate({
        silent: false,
        targetBuildId: updateInfo?.latestBuildId,
        targetVersion: updateInfo?.latestVersion,
      });
    } catch {
      toast.error("Could not apply update right now.");
      setApplying(false);
    }
  };

  const handleClearCacheAndReload = async () => {
    setClearing(true);
    try {
      await clearAssetCachesSafely();
      try {
        playSound("auth_success");
      } catch {}
      toast.success("Asset cache cleared — your login stays intact.");
      window.setTimeout(() => {
        window.location.reload();
      }, 350);
    } catch {
      toast.error("Could not clear asset cache.");
      setClearing(false);
    }
  };

  const hasUpdate = Boolean(updateInfo?.hasUpdate);
  const PlatformIcon =
    platform === "Android APK" ? Smartphone : platform === "Windows EXE" ? Monitor : Globe;

  const statusHeadline =
    inlineState === "staging"
      ? "Staging Update"
      : inlineState === "applying"
        ? "Updating Inline…"
        : hasUpdate
          ? "Update Ready"
          : inlineState === "updated"
            ? "Updated Seamlessly"
            : "App Updates";

  const statusDescription =
    inlineState === "staging"
      ? "Downloading updated bundles silently in the background while you use Flick."
      : hasUpdate
        ? autoInline
          ? `Flick v${updateInfo?.latestVersion} is staged and will apply automatically next time you switch away — no sign-out.`
          : `Flick v${updateInfo?.latestVersion} (${updateInfo?.latestBuildId}) is ready to switch seamlessly.`
        : "Automatic inline updates keep Flick fresh behind the scenes without signing you out.";

  return (
    <div className="p-4 sm:p-5 max-w-xl mx-auto space-y-5">
      {/* Live Version & Update Channel Card */}
      <div className="rounded-3xl border border-border bg-card/80 p-5 text-center relative overflow-hidden shadow-sm">
        <div className="w-16 h-16 rounded-3xl bg-snap/15 border border-snap/30 text-snap flex items-center justify-center mx-auto mb-3 shadow-inner">
          {hasUpdate ? (
            <DownloadCloud className="w-8 h-8" />
          ) : (
            <RefreshCw className={`w-7 h-7 ${checking || inlineState === "staging" ? "animate-spin" : ""}`} />
          )}
        </div>

        <h3 className="font-display font-bold text-xl text-foreground">{statusHeadline}</h3>
        <p className="text-xs text-muted-foreground mt-0.5">{statusDescription}</p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border ${
              isOnline
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/25"
                : "bg-amber-500/15 text-amber-800 dark:text-amber-400 border-amber-500/25"
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? "Online" : "Offline"}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-secondary text-foreground text-xs font-semibold border border-border">
            <PlatformIcon className="w-3.5 h-3.5 text-snap" />
            <span>{platform}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-secondary text-foreground text-xs font-semibold border border-border">
            <HardDrive className="w-3.5 h-3.5 text-snap" />
            <span>
              {cacheCount} {cacheCount === 1 ? "cache" : "caches"}
            </span>
          </span>
        </div>

        <div className="mt-3 text-[11px] text-muted-foreground font-mono">
          Installed: v{installed.version} ({installed.buildId})
          {updateInfo && ` · Live: v${updateInfo.latestVersion} (${updateInfo.latestBuildId})`}
        </div>

        {lastChecked && (
          <p className="text-[11px] text-muted-foreground mt-1 font-mono">
            Last checked at {lastChecked}
          </p>
        )}
      </div>

      {/* Automatic Inline Update Toggle */}
      <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/50 p-4 cursor-pointer hover:bg-card/70 transition">
        <Sparkles className="w-4 h-4 text-snap shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-foreground">Automatic inline updates</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Stage new builds in the background and swap silently when idle — keeps your account signed in.
          </div>
        </div>
        <input
          type="checkbox"
          checked={autoInline}
          onChange={(e) => handleToggleAutoInline(e.target.checked)}
          className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer shrink-0"
        />
      </label>

      {/* Primary Action Buttons */}
      <div className="space-y-2.5">
        {hasUpdate ? (
          <button
            type="button"
            disabled={applying}
            onClick={() => void handleApplyUpdate()}
            className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition shadow-lg shadow-snap/20 disabled:opacity-60 cursor-pointer"
          >
            <DownloadCloud className="w-4 h-4" />
            <span>{applying ? "Switching seamlessly…" : "Switch to Latest Version"}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={checking || clearing}
            onClick={() => void handleCheckUpdates()}
            className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs flex items-center justify-center gap-2 hover:brightness-105 transition disabled:opacity-50 shadow-lg shadow-snap/15 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Checking live release…" : "Check for updates"}</span>
          </button>
        )}

        <button
          type="button"
          disabled={clearing || checking}
          onClick={() => void handleClearCacheAndReload()}
          className="w-full py-3.5 px-4 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-foreground font-bold text-xs flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className={`w-4 h-4 text-snap ${clearing ? "animate-pulse" : ""}`} />
          <span>{clearing ? "Clearing asset cache…" : "Clear asset cache (keeps login)"}</span>
        </button>
      </div>

      {/* Honest Cross-Platform OTA Details */}
      <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2.5 text-xs">
        <h4 className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-snap" />
          <span>How seamless inline updates work</span>
        </h4>
        <ul className="space-y-2 text-muted-foreground leading-relaxed">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Zero sign-out:</strong> Updates never clear your
              saved login tokens, native Android auth storage, or drafts. You resume right where you left off.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Web &amp; Windows EXE:</strong> Every push to GitHub/Vercel
              stages new chunks quietly in the background and switches cleanly next time the app goes idle.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Android APK:</strong> Hosted UI screens update seamlessly
              over the air, while native Android changes (permissions, services, FCM/OneSignal SDK) require installing a fresh APK build.
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}
