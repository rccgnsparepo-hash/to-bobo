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
} from "lucide-react";
import { toast } from "sonner";
import { playSound } from "@/lib/soundEngine";
import {
  applyInAppUpdate,
  checkForAppUpdates,
  getCurrentPlatformLabel,
  getInstalledAppVersion,
  type AppUpdateInfo,
} from "@/lib/appUpdater";

export function AppUpdatesPanel() {
  const [checking, setChecking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [cacheCount, setCacheCount] = useState(0);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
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
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("flick:update-available", onUpdateAvailable);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("flick:update-available", onUpdateAvailable);
    };
  }, [inspectCaches]);

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const info = await checkForAppUpdates();
      setUpdateInfo(info);
      setLastChecked(
        new Date(info.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      if (info.hasUpdate) {
        toast.success(`Update ready: v${info.latestVersion} (${info.latestBuildId}).`);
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
      toast.success("Applying latest build and refreshing Flick…");
      await applyInAppUpdate();
    } catch {
      toast.error("Could not apply update right now.");
      setApplying(false);
    }
  };

  const handleClearCacheAndReload = async () => {
    setClearing(true);
    try {
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      }
      try {
        playSound("auth_success");
      } catch {}
      toast.success("Cache cleared. Reloading fresh assets…");
      window.setTimeout(() => {
        window.location.reload();
      }, 350);
    } catch {
      toast.error("Could not clear browser cache.");
      setClearing(false);
    }
  };

  const hasUpdate = Boolean(updateInfo?.hasUpdate);
  const PlatformIcon =
    platform === "Android APK" ? Smartphone : platform === "Windows EXE" ? Monitor : Globe;

  return (
    <div className="p-4 sm:p-5 max-w-xl mx-auto space-y-5">
      {/* Live Version & Update Channel Card */}
      <div className="rounded-3xl border border-border bg-card/80 p-5 text-center relative overflow-hidden shadow-sm">
        <div className="w-16 h-16 rounded-3xl bg-snap/15 border border-snap/30 text-snap flex items-center justify-center mx-auto mb-3 shadow-inner">
          {hasUpdate ? (
            <DownloadCloud className="w-8 h-8" />
          ) : (
            <RefreshCw className={`w-7 h-7 ${checking ? "animate-spin" : ""}`} />
          )}
        </div>

        <h3 className="font-display font-bold text-xl text-foreground">
          {hasUpdate ? "Update Available" : "App Updates"}
        </h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          {hasUpdate
            ? `Flick v${updateInfo?.latestVersion} (${updateInfo?.latestBuildId}) is ready to load.`
            : "Checks GitHub/Vercel deployments automatically without reinstalling."}
        </p>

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
            <span>{applying ? "Updating Flick…" : "Apply Update & Reload"}</span>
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
          <span>{clearing ? "Clearing cache & reloading…" : "Clear saved cache & reload"}</span>
        </button>
      </div>

      {/* Honest Cross-Platform OTA Details */}
      <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2.5 text-xs">
        <h4 className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-snap" />
          <span>How automatic updates work</span>
        </h4>
        <ul className="space-y-2 text-muted-foreground leading-relaxed">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Web &amp; Windows EXE:</strong> Every push to GitHub/Vercel updates{" "}
              <code className="font-mono text-[11px]">version.json</code> and delivers UI/app updates automatically with one tap — no reinstall needed.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Android APK:</strong> Web screens update over the air when hosted, while native Android changes (permissions, channels, Firebase FCM config) still require a fresh APK build from GitHub Releases.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>Refreshing keeps you signed in and preserves your synced preferences.</span>
          </li>
        </ul>
      </div>
    </div>
  );
}
