import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  DownloadCloud,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Monitor,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { playSound } from "@/lib/soundEngine";
import {
  APK_PROGRESS_EVENT,
  applyInAppUpdate,
  checkForAppUpdates,
  clearAssetCachesSafely,
  downloadAndInstallNativeApk,
  getAutoInlineUpdateEnabled,
  getCurrentPlatformLabel,
  getInlineUpdateStatus,
  getInstalledAppVersion,
  getNativeAppUpdateInfo,
  openUnknownAppsSettings,
  setAutoInlineUpdateEnabled,
  UPDATE_EVENT,
  UPDATE_STATE_EVENT,
  type AppUpdateInfo,
  type InlineUpdateState,
  type NativeAppUpdateInfo,
  type NativeProgressEvent,
} from "@/lib/appUpdater";
import {
  applyCapgoUpdateNow,
  checkCapgoUpdates,
  downloadCapgoUpdate,
  getCapgoState,
  setCapgoAutoUpdateEnabled,
  subscribeCapgoState,
  switchCapgoChannel,
  type CapgoChannel,
  type CapgoUpdateState,
} from "@/lib/updates/capgoUpdater";
import { fetchProductUpdates, type ProductUpdateItem } from "@/lib/updates/productUpdates";

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTimestamp(ms: number | null): string {
  if (!ms) return "Never";
  try {
    return new Date(ms).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "Recently";
  }
}

const CHANNEL_OPTIONS: { id: CapgoChannel; label: string; desc: string }[] = [
  {
    id: "production",
    label: "Production",
    desc: "Recommended stable releases for everyone.",
  },
  {
    id: "testing",
    label: "Testing",
    desc: "Early preview builds before general release.",
  },
  {
    id: "development",
    label: "Development",
    desc: "Internal builds (may change frequently).",
  },
];

export function AppUpdatesPanel() {
  const navigate = useNavigate();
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
  const [nativeInfo, setNativeInfo] = useState<NativeAppUpdateInfo>(() => getNativeAppUpdateInfo());
  const [capgo, setCapgo] = useState<CapgoUpdateState>(() => getCapgoState());
  const [apkProgress, setApkProgress] = useState<NativeProgressEvent | null>(null);
  const [releaseNotes, setReleaseNotes] = useState<ProductUpdateItem[]>([]);
  const [lastWebCheckedAt, setLastWebCheckedAt] = useState<number | null>(null);
  const [channelFeedback, setChannelFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const installed = getInstalledAppVersion();
  const platform = getCurrentPlatformLabel();
  const isCapgoActive = platform === "Android APK" && Boolean(nativeInfo.capgoManaged);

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

  const refreshNativeInfo = useCallback(() => {
    setNativeInfo(getNativeAppUpdateInfo());
  }, []);

  useEffect(() => {
    void inspectCaches();
    refreshNativeInfo();
    const unsubCapgo = subscribeCapgoState((next) => {
      setCapgo(next);
    });

    void fetchProductUpdates()
      .then((res) => {
        setReleaseNotes(res.items.slice(0, 3));
      })
      .catch(() => {
        /* keep empty fallback cleanly */
      });

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onResume = () => refreshNativeInfo();
    const onUpdateAvailable = (e: Event) => {
      const detail = (e as CustomEvent<AppUpdateInfo>).detail;
      if (detail) setUpdateInfo(detail);
    };
    const onUpdateState = (e: Event) => {
      const detail = (e as CustomEvent<{ state: InlineUpdateState; info: AppUpdateInfo | null }>)
        .detail;
      if (detail?.state) setInlineState(detail.state);
      if (detail?.info) setUpdateInfo(detail.info);
      refreshNativeInfo();
    };
    const onApkProgress = (e: Event) => {
      const detail = (e as CustomEvent<NativeProgressEvent>).detail;
      if (!detail) return;
      setApkProgress(detail);
      if (detail.stage === "permission_required") {
        toast.info("Allow 'Install unknown apps' for Flick, then tap Install again.");
        refreshNativeInfo();
      } else if (detail.stage === "installer_launched") {
        toast.success("Verified APK ready — complete the Android installer prompt.");
      } else if (detail.stage === "error") {
        toast.error("Could not finish downloading the Android update. Please try again.");
      }
    };
    const onPref = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled: boolean }>).detail;
      if (typeof detail?.enabled === "boolean") setAutoInline(detail.enabled);
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("flick:system-resume", onResume);
    window.addEventListener(UPDATE_EVENT, onUpdateAvailable);
    window.addEventListener(UPDATE_STATE_EVENT, onUpdateState);
    window.addEventListener(APK_PROGRESS_EVENT, onApkProgress);
    window.addEventListener("flick:auto-update-pref", onPref);
    return () => {
      unsubCapgo();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("flick:system-resume", onResume);
      window.removeEventListener(UPDATE_EVENT, onUpdateAvailable);
      window.removeEventListener(UPDATE_STATE_EVENT, onUpdateState);
      window.removeEventListener(APK_PROGRESS_EVENT, onApkProgress);
      window.removeEventListener("flick:auto-update-pref", onPref);
    };
  }, [inspectCaches, refreshNativeInfo]);

  const autoUpdatesEnabled = isCapgoActive ? capgo.autoUpdateEnabled : autoInline;

  const handleToggleAutoUpdates = (enabled: boolean) => {
    setAutoInline(enabled);
    setAutoInlineUpdateEnabled(enabled);
    setCapgoAutoUpdateEnabled(enabled);
    toast.success(
      enabled
        ? "Automatic updates enabled — Flick stays current quietly in the background."
        : "Automatic updates paused. Updates will wait for your tap.",
    );
  };

  const handleCheckUpdates = async () => {
    if (!isOnline) {
      toast.info("You're offline. Connect to the internet to check for updates.");
      return;
    }
    setChecking(true);
    try {
      const [webInfo, capgoRes] = await Promise.all([
        checkForAppUpdates(),
        isCapgoActive
          ? checkCapgoUpdates({ silent: false, autoDownload: capgo.autoUpdateEnabled })
          : Promise.resolve(capgo),
      ]);
      setUpdateInfo(webInfo);
      refreshNativeInfo();
      setLastWebCheckedAt(webInfo.checkedAt);

      if (isCapgoActive) {
        if (capgoRes.status === "available" || capgoRes.status === "ready") {
          toast.success(
            capgoRes.latestVersion
              ? `Update available: ${capgoRes.latestVersion}`
              : "A new live update is available.",
          );
        } else if (capgoRes.status === "native_required" || webInfo.hasNativeApkUpdate) {
          toast.info("A newer Android app package is available below.");
        } else if (capgoRes.status === "failed") {
          toast.info(capgoRes.friendlyHint || "Unable to reach update server right now.");
        } else {
          toast.success("You're using the latest version.");
        }
      } else {
        if (webInfo.hasUpdate) {
          toast.success(`Update available: v${webInfo.latestVersion}.`);
        } else if (webInfo.hasNativeApkUpdate) {
          toast.info(
            `Android app update available: v${webInfo.latestNativeVersionName || webInfo.latestVersion}.`,
          );
        } else if (webInfo.nativeBridgeMissing) {
          toast.info("Install the latest Flick APK once to enable automatic live updates.");
        } else {
          toast.success("You're using the latest version.");
        }
      }
      await inspectCaches();
    } catch {
      toast.error("Unable to check for updates right now.");
    } finally {
      setChecking(false);
    }
  };

  const handlePrimaryLiveAction = async () => {
    if (isCapgoActive) {
      if (capgo.status === "ready" && capgo.pendingBundleId) {
        setApplying(true);
        const applied = await applyCapgoUpdateNow({ bypassIdleGuard: true });
        if (!applied) setApplying(false);
        return;
      }
      if (capgo.status === "available") {
        await downloadCapgoUpdate({ silent: false });
        return;
      }
      await handleCheckUpdates();
      return;
    }

    if (updateInfo?.hasUpdate) {
      setApplying(true);
      try {
        toast.success("Updating Flick — keeping your account signed in...");
        const ok = await applyInAppUpdate({
          silent: false,
          targetBuildId: updateInfo.latestBuildId,
          targetVersion: updateInfo.latestVersion,
        });
        if (!ok) setApplying(false);
      } catch {
        toast.error("Could not apply update right now.");
        setApplying(false);
      }
      return;
    }

    await handleCheckUpdates();
  };

  const handleSwitchChannel = async (next: CapgoChannel) => {
    if (next === capgo.channel) return;
    setChannelFeedback(null);
    const result = await switchCapgoChannel(next);
    setChannelFeedback({ ok: result.ok, text: result.message });
    if (result.ok) {
      toast.success(result.message);
    } else {
      toast.info(result.message);
    }
  };

  const handleInstallNativeApk = () => {
    if (!updateInfo) return;
    const currentNative = getNativeAppUpdateInfo();
    if (!currentNative.canRequestInstalls) {
      openUnknownAppsSettings();
      toast.info("Enable 'Install unknown apps' for Flick, then return and tap Install.");
      return;
    }
    const ok = downloadAndInstallNativeApk(updateInfo);
    if (!ok) {
      toast.error("Could not start the Android update download.");
    }
  };

  const handleClearCacheAndReload = async () => {
    setClearing(true);
    try {
      await clearAssetCachesSafely();
      try {
        playSound("auth_success");
      } catch {
        /* ignore */
      }
      toast.success("Cache cleared — your login stays intact.");
      window.setTimeout(() => {
        window.location.reload();
      }, 350);
    } catch {
      toast.error("Could not clear cache right now.");
      setClearing(false);
    }
  };

  const isApkDownloading =
    apkProgress?.stage === "downloading" ||
    apkProgress?.stage === "verifying" ||
    nativeInfo.apkDownloading;
  const hasNativeApkUpdate = Boolean(updateInfo?.hasNativeApkUpdate);
  const isDownloadingLive = isCapgoActive && capgo.status === "downloading";
  const isBusyLive =
    checking ||
    applying ||
    isDownloadingLive ||
    (isCapgoActive && (capgo.status === "checking" || capgo.status === "preparing"));

  const PlatformIcon =
    platform === "Android APK" ? Smartphone : platform === "Windows EXE" ? Monitor : Globe;

  // User-friendly status copy (never exposes raw technical errors)
  const displayHeadline = isCapgoActive
    ? capgo.statusLabel
    : checking
      ? "Checking for updates..."
      : inlineState === "staging"
        ? "Preparing update..."
        : inlineState === "applying"
          ? "Applying update..."
          : updateInfo?.hasUpdate
            ? "Update available."
            : inlineState === "updated"
              ? "Update installed."
              : "You're using the latest version.";

  const displayHint = isCapgoActive
    ? capgo.friendlyHint ||
      "Flick downloads small live updates automatically without reinstalling the whole APK."
    : platform === "Android APK" && updateInfo?.nativeBridgeMissing
      ? "This older APK doesn't support live updates yet. Install one upgraded APK to unlock seamless updates."
      : updateInfo?.hasUpdate
        ? `Flick v${updateInfo.latestVersion} is ready to apply while keeping you signed in.`
        : "Compact updates keep Flick fast and current without signing you out.";

  const currentBundleDisplay = isCapgoActive
    ? capgo.currentVersion || installed.version
    : installed.version;
  const latestBundleDisplay = isCapgoActive
    ? capgo.latestVersion || capgo.currentVersion || installed.version
    : updateInfo?.latestVersion || installed.version;
  const lastCheckedDisplay = formatTimestamp(
    isCapgoActive ? capgo.lastCheckedAt || lastWebCheckedAt : lastWebCheckedAt,
  );
  const lastUpdatedDisplay = formatTimestamp(isCapgoActive ? capgo.lastSuccessfulUpdateAt : null);

  const primaryButtonLabel = (() => {
    if (applying) return "Applying update...";
    if (isCapgoActive) {
      if (capgo.status === "downloading") return `Downloading... ${capgo.progress}%`;
      if (capgo.status === "preparing") return "Preparing update...";
      if (capgo.status === "ready") return "Restart & Apply Update";
      if (capgo.status === "available") return "Download Update";
      if (capgo.status === "checking" || checking) return "Checking for updates...";
      return "Check for Updates";
    }
    if (updateInfo?.hasUpdate) return "Update Now";
    if (checking) return "Checking for updates...";
    return "Check for Updates";
  })();

  return (
    <div className="p-4 sm:p-5 max-w-xl mx-auto space-y-5">
      {/* Header Status Card */}
      <div className="rounded-3xl border border-border bg-card/85 p-5 text-center relative overflow-hidden shadow-sm">
        <div className="w-16 h-16 rounded-3xl bg-snap/15 border border-snap/30 text-snap flex items-center justify-center mx-auto mb-3 shadow-inner">
          {isDownloadingLive ||
          capgo.status === "available" ||
          capgo.status === "ready" ||
          updateInfo?.hasUpdate ? (
            <DownloadCloud className={`w-8 h-8 ${isDownloadingLive ? "animate-pulse" : ""}`} />
          ) : (
            <RefreshCw
              className={`w-7 h-7 ${
                checking || capgo.status === "checking" || capgo.status === "preparing"
                  ? "animate-spin"
                  : ""
              }`}
            />
          )}
        </div>

        <h3 className="font-display font-bold text-xl text-foreground">{displayHeadline}</h3>
        <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto leading-relaxed">
          {displayHint}
        </p>

        {/* Download Progress Bar */}
        {(isDownloadingLive || (isCapgoActive && capgo.status === "preparing")) && (
          <div className="mt-4 max-w-xs mx-auto space-y-1.5">
            <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full bg-snap transition-all duration-200 rounded-full"
                style={{
                  width: `${Math.max(
                    5,
                    capgo.status === "preparing" ? 100 : capgo.progress || 8,
                  )}%`,
                }}
              />
            </div>
            <p className="text-[11px] font-medium text-muted-foreground">
              {capgo.status === "preparing"
                ? "Preparing update..."
                : `Downloading update... ${capgo.progress}%`}
            </p>
          </div>
        )}

        {/* Rollback Safety Notice */}
        {capgo.rollbackNotice && (
          <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-left flex items-start gap-2.5 text-xs">
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span className="text-muted-foreground leading-relaxed">{capgo.rollbackNotice}</span>
          </div>
        )}

        {/* Compact Info Badges */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl font-semibold border ${
              isOnline
                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/25"
                : "bg-amber-500/12 text-amber-800 dark:text-amber-400 border-amber-500/25"
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? "Online" : "Offline"}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary text-foreground font-medium border border-border">
            <PlatformIcon className="w-3.5 h-3.5 text-snap" />
            <span>{platform}</span>
          </span>

          {isCapgoActive && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary text-foreground font-medium border border-border capitalize">
              <GitBranch className="w-3.5 h-3.5 text-snap" />
              <span>{capgo.channel}</span>
            </span>
          )}

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary text-foreground font-medium border border-border">
            <HardDrive className="w-3.5 h-3.5 text-snap" />
            <span>
              {cacheCount} {cacheCount === 1 ? "cache" : "caches"}
            </span>
          </span>
        </div>

        {/* Version Metadata Grid */}
        <div className="mt-4 grid grid-cols-2 gap-2 text-left">
          <div className="rounded-2xl bg-secondary/60 border border-border/70 px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Installed version
            </div>
            <div className="text-xs font-bold text-foreground font-mono mt-0.5 truncate">
              v{currentBundleDisplay}
            </div>
            {nativeInfo.available && (
              <div className="text-[10px] text-muted-foreground mt-0.5 truncate">
                APK v{nativeInfo.versionName} (#{nativeInfo.versionCode})
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-secondary/60 border border-border/70 px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Latest available
            </div>
            <div className="text-xs font-bold text-foreground font-mono mt-0.5 truncate">
              v{latestBundleDisplay}
            </div>
            <div className="text-[10px] text-muted-foreground mt-0.5 truncate">
              {isCapgoActive && (capgo.status === "available" || capgo.status === "ready")
                ? "Update available"
                : updateInfo?.hasUpdate
                  ? "Update available"
                  : "Up to date"}
            </div>
          </div>

          <div className="rounded-2xl bg-secondary/60 border border-border/70 px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Last checked
            </div>
            <div className="text-xs font-semibold text-foreground mt-0.5 truncate">
              {lastCheckedDisplay}
            </div>
          </div>

          <div className="rounded-2xl bg-secondary/60 border border-border/70 px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Last updated
            </div>
            <div className="text-xs font-semibold text-foreground mt-0.5 truncate">
              {isCapgoActive ? lastUpdatedDisplay : "Automatic"}
            </div>
          </div>
        </div>
      </div>

      {/* Legacy pre-Capgo APK Notice */}
      {platform === "Android APK" && updateInfo?.nativeBridgeMissing && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1 text-muted-foreground leading-relaxed">
            <p className="font-semibold text-foreground">One-time APK upgrade required</p>
            <p>
              This older APK does not include Flick&apos;s live update engine yet. Install the new
              APK once — after that, future UI and feature updates arrive automatically without
              downloading the full APK again.
            </p>
          </div>
        </div>
      )}

      {/* Primary Action Buttons */}
      <div className="space-y-2.5">
        <button
          type="button"
          disabled={isBusyLive || clearing}
          onClick={() => void handlePrimaryLiveAction()}
          className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition shadow-lg shadow-snap/20 disabled:opacity-60 cursor-pointer"
        >
          {capgo.status === "available" || capgo.status === "ready" || updateInfo?.hasUpdate ? (
            <DownloadCloud className="w-4 h-4" />
          ) : (
            <RefreshCw className={`w-4 h-4 ${checking || capgo.status === "checking" ? "animate-spin" : ""}`} />
          )}
          <span>{primaryButtonLabel}</span>
        </button>

        <button
          type="button"
          disabled={clearing || isBusyLive}
          onClick={() => void handleClearCacheAndReload()}
          className="w-full py-3 px-4 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-foreground font-semibold text-xs flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className={`w-4 h-4 text-snap ${clearing ? "animate-pulse" : ""}`} />
          <span>{clearing ? "Clearing cache..." : "Clear asset cache (keeps login)"}</span>
        </button>
      </div>

      {/* Automatic Updates Toggle */}
      <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/60 p-4 cursor-pointer hover:bg-card/80 transition">
        <Sparkles className="w-4 h-4 text-snap shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-foreground">Automatic live updates</div>
          <div className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
            Download updates in the background and apply them safely when you switch away or restart
            — never interrupts calls, music, or typing.
          </div>
        </div>
        <input
          type="checkbox"
          checked={autoUpdatesEnabled}
          onChange={(e) => handleToggleAutoUpdates(e.target.checked)}
          className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer shrink-0"
        />
      </label>

      {/* Separate Native Android APK Update Card (No Google Play Store dependency) */}
      {(hasNativeApkUpdate || capgo.isBreakingNativeUpdate) && updateInfo && (
        <div className="rounded-2xl border border-snap/35 bg-snap/10 p-4 space-y-3">
          <div className="flex items-start gap-3">
            <PackageCheck className="w-5 h-5 text-snap shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-foreground">
                Native Android Update
                {updateInfo.latestNativeVersionName || updateInfo.latestVersion
                  ? ` v${updateInfo.latestNativeVersionName || updateInfo.latestVersion}`
                  : ""}
                {updateInfo.apkSizeMb ? ` · ${updateInfo.apkSizeMb} MB` : ""}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                This release updates Android native components (such as calls, push notifications,
                or permissions) and requires a one-time APK install. Your account and chats stay
                intact.
              </p>
            </div>
          </div>

          {isApkDownloading && (
            <div className="space-y-1.5">
              <div className="h-2 w-full rounded-full bg-background/60 overflow-hidden">
                <div
                  className="h-full bg-snap transition-all duration-200 rounded-full"
                  style={{ width: `${Math.max(4, apkProgress?.percent ?? 10)}%` }}
                />
              </div>
              <p className="text-[11px] font-medium text-muted-foreground text-center">
                {apkProgress?.stage === "verifying"
                  ? "Verifying Android package..."
                  : apkProgress?.totalBytes
                    ? `${formatMb(apkProgress.downloadedBytes)} / ${formatMb(apkProgress.totalBytes)}`
                    : "Downloading Android update..."}
              </p>
            </div>
          )}

          {updateInfo.apkUrl && updateInfo.apkSha256 ? (
            <button
              type="button"
              disabled={isApkDownloading}
              onClick={handleInstallNativeApk}
              className="w-full py-3 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition disabled:opacity-60 cursor-pointer"
            >
              <DownloadCloud className="w-4 h-4" />
              <span>
                {isApkDownloading
                  ? "Downloading APK..."
                  : !nativeInfo.canRequestInstalls
                    ? "Allow Install Permission & Update"
                    : "Download & Install Android Update"}
              </span>
            </button>
          ) : (
            <p className="text-xs text-muted-foreground">
              Get the latest signed Flick APK from the official Flick release link or Telegram
              channel to install this native update.
            </p>
          )}
        </div>
      )}

      {/* Release Channel Selector (Android Capgo builds only) */}
      {isCapgoActive && (
        <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5 text-snap" />
              <span>Release Channel</span>
            </h4>
            <span className="text-[11px] text-muted-foreground capitalize font-medium">
              Active: {capgo.channel}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {CHANNEL_OPTIONS.map((ch) => {
              const selected = capgo.channel === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  disabled={capgo.channelSwitchPending}
                  onClick={() => void handleSwitchChannel(ch.id)}
                  className={`rounded-xl border p-2.5 text-left transition cursor-pointer disabled:opacity-60 ${
                    selected
                      ? "border-snap bg-snap/12 text-foreground"
                      : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground hover:bg-secondary/70"
                  }`}
                >
                  <div className="text-xs font-bold text-foreground">{ch.label}</div>
                  <div className="text-[10px] leading-snug mt-0.5">{ch.desc}</div>
                </button>
              );
            })}
          </div>

          {channelFeedback && (
            <p
              className={`text-[11px] leading-relaxed ${
                channelFeedback.ok
                  ? "text-emerald-600 dark:text-emerald-400"
                  : "text-amber-600 dark:text-amber-400"
              }`}
            >
              {channelFeedback.text}
            </p>
          )}
        </div>
      )}

      {/* What's New Release Notes */}
      {(capgo.releaseNoteComment || releaseNotes.length > 0) && (
        <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-snap" />
              <span>What&apos;s New</span>
            </h4>
            <button
              type="button"
              onClick={() => navigate("/whats-new")}
              className="text-[11px] font-semibold text-snap inline-flex items-center gap-0.5 hover:underline cursor-pointer"
            >
              <span>View all</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          {capgo.releaseNoteComment && (
            <div className="rounded-xl bg-snap/10 border border-snap/25 p-3 text-xs">
              <div className="font-bold text-foreground">
                Latest live update{capgo.latestVersion ? ` (v${capgo.latestVersion})` : ""}
              </div>
              <p className="text-muted-foreground mt-0.5 leading-relaxed">
                {capgo.releaseNoteComment}
              </p>
            </div>
          )}

          <div className="space-y-2.5">
            {releaseNotes.map((item) => (
              <div
                key={item.id}
                className="rounded-xl bg-secondary/45 border border-border/70 p-3 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-foreground truncate">{item.title}</span>
                  <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                    v{item.version}
                  </span>
                </div>
                <p className="text-muted-foreground leading-relaxed line-clamp-2">{item.summary}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* How Updates Work (Honest & Clear) */}
      <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2.5 text-xs">
        <h4 className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-snap" />
          <span>How Flick updates work</span>
        </h4>
        <ul className="space-y-2 text-muted-foreground leading-relaxed">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Small live updates:</strong> UI, chat, theme, and
              bugfix releases download only what changed over HTTPS — no reinstalling the 71 MB APK
              and no sign-out.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Automatic rollback safety:</strong> Every update
              confirms it starts cleanly. If anything ever fails to boot, Flick automatically
              restores the previous working version.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Native Android updates:</strong> When native code,
              calls, push services, or permissions change, Flick prompts you for a signed APK
              update directly inside Flick Update Center or via our official release link.
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}
