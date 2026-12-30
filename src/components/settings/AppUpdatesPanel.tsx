import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  DownloadCloud,
  Globe,
  HardDrive,
  Layers,
  Monitor,
  PackageCheck,
  RefreshCw,
  RotateCcw,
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
  OTA_PROGRESS_EVENT,
  resetNativeOtaToBundled,
  setAutoInlineUpdateEnabled,
  startNativeOtaDownload,
  UPDATE_EVENT,
  UPDATE_STATE_EVENT,
  type AppUpdateInfo,
  type InlineUpdateState,
  type NativeAppUpdateInfo,
  type NativeProgressEvent,
} from "@/lib/appUpdater";

function formatMb(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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
  const [nativeInfo, setNativeInfo] = useState<NativeAppUpdateInfo>(() => getNativeAppUpdateInfo());
  const [otaProgress, setOtaProgress] = useState<NativeProgressEvent | null>(null);
  const [apkProgress, setApkProgress] = useState<NativeProgressEvent | null>(null);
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

  const refreshNativeInfo = useCallback(() => {
    setNativeInfo(getNativeAppUpdateInfo());
  }, []);

  useEffect(() => {
    void inspectCaches();
    refreshNativeInfo();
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
    const onOtaProgress = (e: Event) => {
      const detail = (e as CustomEvent<NativeProgressEvent>).detail;
      if (!detail) return;
      setOtaProgress(detail);
      if (detail.stage === "ready") {
        toast.success("Update verified and ready to apply.");
        refreshNativeInfo();
      } else if (detail.stage === "error" && detail.error) {
        toast.error(detail.error);
      }
    };
    const onApkProgress = (e: Event) => {
      const detail = (e as CustomEvent<NativeProgressEvent>).detail;
      if (!detail) return;
      setApkProgress(detail);
      if (detail.stage === "permission_required") {
        toast.error("Allow 'Install unknown apps' for Flick, then tap Install again.");
        refreshNativeInfo();
      } else if (detail.stage === "installer_launched") {
        toast.success("Verified APK! Complete the Android installer prompt.");
      } else if (detail.stage === "error" && detail.error) {
        toast.error(detail.error);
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
    window.addEventListener(OTA_PROGRESS_EVENT, onOtaProgress);
    window.addEventListener(APK_PROGRESS_EVENT, onApkProgress);
    window.addEventListener("flick:auto-update-pref", onPref);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("flick:system-resume", onResume);
      window.removeEventListener(UPDATE_EVENT, onUpdateAvailable);
      window.removeEventListener(UPDATE_STATE_EVENT, onUpdateState);
      window.removeEventListener(OTA_PROGRESS_EVENT, onOtaProgress);
      window.removeEventListener(APK_PROGRESS_EVENT, onApkProgress);
      window.removeEventListener("flick:auto-update-pref", onPref);
    };
  }, [inspectCaches, refreshNativeInfo]);

  const handleToggleAutoInline = (enabled: boolean) => {
    setAutoInline(enabled);
    setAutoInlineUpdateEnabled(enabled);
    toast.success(
      enabled
        ? "Automatic in-app updates enabled — you'll stay signed in."
        : "Automatic in-app updates paused. Updates will wait for your tap.",
    );
  };

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      const info = await checkForAppUpdates();
      setUpdateInfo(info);
      refreshNativeInfo();
      setLastChecked(
        new Date(info.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      );
      if (info.hasUpdate) {
        toast.success(
          `Update found: v${info.latestVersion}${info.otaSizeMb ? ` (${info.otaSizeMb} MB)` : ""}.`,
        );
      } else if (info.hasNativeApkUpdate) {
        toast.success(`Android APK update available: v${info.latestNativeVersionName || info.latestVersion}.`);
      } else if (info.nativeBridgeMissing) {
        toast.info("This older APK needs one final reinstall to enable automatic in-app updates.");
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

  const handleApplyOrDownloadOta = async () => {
    if (!updateInfo) return;
    if (updateInfo.updateKind === "native-ota-zip") {
      const latestNative = getNativeAppUpdateInfo();
      if (latestNative.stagedOtaBuildId && latestNative.stagedOtaBuildId === updateInfo.otaBuildId) {
        setApplying(true);
        const ok = await applyInAppUpdate({
          silent: false,
          targetBuildId: updateInfo.otaBuildId,
          targetVersion: updateInfo.latestVersion,
        });
        if (!ok) {
          setApplying(false);
          toast.error("Could not apply staged bundle yet.");
        }
        return;
      }
      const started = startNativeOtaDownload(updateInfo);
      if (!started) {
        toast.error("Unable to start OTA bundle download.");
      }
      return;
    }

    setApplying(true);
    try {
      toast.success("Switching seamlessly — keeping your session signed in…");
      const ok = await applyInAppUpdate({
        silent: false,
        targetBuildId: updateInfo.latestBuildId,
        targetVersion: updateInfo.latestVersion,
      });
      if (!ok) {
        setApplying(false);
      }
    } catch {
      toast.error("Could not apply update right now.");
      setApplying(false);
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
      toast.error("Could not start APK download.");
    }
  };

  const handleResetToBundled = () => {
    const ok = resetNativeOtaToBundled();
    if (ok) {
      toast.success("Reverting to built-in APK interface…");
    } else {
      toast.error("Could not revert bundle.");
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

  const isOtaDownloading =
    otaProgress?.stage === "downloading" ||
    otaProgress?.stage === "verifying" ||
    otaProgress?.stage === "extracting" ||
    nativeInfo.otaDownloading;
  const isOtaStaged =
    Boolean(nativeInfo.stagedOtaBuildId) &&
    (!updateInfo?.otaBuildId || nativeInfo.stagedOtaBuildId === updateInfo.otaBuildId);
  const isApkDownloading =
    apkProgress?.stage === "downloading" ||
    apkProgress?.stage === "verifying" ||
    nativeInfo.apkDownloading;

  const hasOtaUpdate = Boolean(updateInfo?.hasUpdate);
  const hasNativeApkUpdate = Boolean(updateInfo?.hasNativeApkUpdate);
  const PlatformIcon =
    platform === "Android APK" ? Smartphone : platform === "Windows EXE" ? Monitor : Globe;

  const statusHeadline =
    isOtaDownloading
      ? otaProgress?.stage === "verifying"
        ? "Verifying Bundle…"
        : otaProgress?.stage === "extracting"
          ? "Preparing Update…"
          : `Downloading Update${otaProgress && otaProgress.percent >= 0 ? ` ${otaProgress.percent}%` : "…"}`
      : inlineState === "staging"
        ? "Staging Update"
        : inlineState === "applying"
          ? "Switching Inline…"
          : hasOtaUpdate
            ? isOtaStaged
              ? "Update Ready to Apply"
              : "App Update Available"
            : inlineState === "updated"
              ? "Updated Seamlessly"
              : "App Updates";

  const statusDescription =
    platform === "Android APK" && updateInfo?.nativeBridgeMissing
      ? "This APK predates Flick's built-in OTA updater. Install one upgraded APK to unlock automatic in-app updates."
      : platform === "Android APK" && updateInfo?.otaPendingPublish
        ? "A newer build exists on the server, waiting for an OTA bundle package to be published."
        : isOtaDownloading
          ? "Downloading a compact verified bundle — no 71 MB APK reinstall needed."
          : hasOtaUpdate
            ? isOtaStaged
              ? `v${updateInfo?.latestVersion} is verified on your phone and keeps you signed in.`
              : `v${updateInfo?.latestVersion}${updateInfo?.otaSizeMb ? ` (${updateInfo.otaSizeMb} MB)` : ""} downloads in-app with no sign-out.`
            : "Compact in-app updates keep Flick current without resending APKs or signing you out.";

  return (
    <div className="p-4 sm:p-5 max-w-xl mx-auto space-y-5">
      {/* Live Version & Update Channel Card */}
      <div className="rounded-3xl border border-border bg-card/80 p-5 text-center relative overflow-hidden shadow-sm">
        <div className="w-16 h-16 rounded-3xl bg-snap/15 border border-snap/30 text-snap flex items-center justify-center mx-auto mb-3 shadow-inner">
          {hasOtaUpdate || isOtaDownloading ? (
            <DownloadCloud className={`w-8 h-8 ${isOtaDownloading ? "animate-pulse" : ""}`} />
          ) : (
            <RefreshCw className={`w-7 h-7 ${checking || inlineState === "staging" ? "animate-spin" : ""}`} />
          )}
        </div>

        <h3 className="font-display font-bold text-xl text-foreground">{statusHeadline}</h3>
        <p className="text-xs text-muted-foreground mt-0.5">{statusDescription}</p>

        {isOtaDownloading && (
          <div className="mt-4 max-w-xs mx-auto space-y-1.5">
            <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full bg-snap transition-all duration-200 rounded-full"
                style={{ width: `${Math.max(4, otaProgress?.percent ?? 10)}%` }}
              />
            </div>
            <p className="text-[11px] font-mono text-muted-foreground">
              {otaProgress?.stage === "verifying"
                ? "Checking SHA-256 signature…"
                : otaProgress?.stage === "extracting"
                  ? "Unpacking verified bundle…"
                  : otaProgress?.totalBytes
                    ? `${formatMb(otaProgress.downloadedBytes)} / ${formatMb(otaProgress.totalBytes)}`
                    : "Downloading…"}
            </p>
          </div>
        )}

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

          {nativeInfo.available && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-secondary text-foreground text-xs font-semibold border border-border">
              <ShieldCheck className="w-3.5 h-3.5 text-snap" />
              <span>{nativeInfo.usingOtaBundle ? "OTA Active" : "Built-in UI"}</span>
            </span>
          )}

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-secondary text-foreground text-xs font-semibold border border-border">
            <HardDrive className="w-3.5 h-3.5 text-snap" />
            <span>
              {cacheCount} {cacheCount === 1 ? "cache" : "caches"}
            </span>
          </span>
        </div>

        <div className="mt-3 text-[11px] text-muted-foreground font-mono">
          Installed: v{installed.version} ({installed.buildId})
          {nativeInfo.available && ` · APK #${nativeInfo.versionCode}`}
          {updateInfo && ` · Live: v${updateInfo.latestVersion} (${updateInfo.latestBuildId})`}
        </div>

        {lastChecked && (
          <p className="text-[11px] text-muted-foreground mt-1 font-mono">
            Last checked at {lastChecked}
          </p>
        )}
      </div>

      {/* Legacy APK honest notice */}
      {platform === "Android APK" && updateInfo?.nativeBridgeMissing && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-1 text-muted-foreground leading-relaxed">
            <p className="font-semibold text-foreground">One final APK update required</p>
            <p>
              The APK currently on this phone does not contain Flick&apos;s native OTA updater yet.
              Install the new OTA-enabled APK once — after that, all future UI and feature updates
              download automatically in a few MB from Settings with zero resending.
            </p>
          </div>
        </div>
      )}

      {/* Native Android APK Update Card (only when native versionCode increased) */}
      {hasNativeApkUpdate && updateInfo && (
        <div className="rounded-2xl border border-snap/35 bg-snap/10 p-4 space-y-3">
          <div className="flex items-start gap-3">
            <PackageCheck className="w-5 h-5 text-snap shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-foreground">
                Android App Update v{updateInfo.latestNativeVersionName || updateInfo.latestVersion}
                {updateInfo.apkSizeMb ? ` · ${updateInfo.apkSizeMb} MB` : ""}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Includes native Android changes (calls, push services, or permissions). Verified via
                SHA-256 and installed in-place keeping your account and chats.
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
              <p className="text-[11px] font-mono text-muted-foreground text-center">
                {apkProgress?.stage === "verifying"
                  ? "Verifying APK SHA-256 checksum…"
                  : apkProgress?.totalBytes
                    ? `${formatMb(apkProgress.downloadedBytes)} / ${formatMb(apkProgress.totalBytes)}`
                    : "Downloading APK…"}
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={isApkDownloading}
            onClick={handleInstallNativeApk}
            className="w-full py-3 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition disabled:opacity-60 cursor-pointer"
          >
            <DownloadCloud className="w-4 h-4" />
            <span>
              {isApkDownloading
                ? "Downloading APK…"
                : !nativeInfo.canRequestInstalls
                  ? "Allow Install Permission & Update"
                  : "Download & Install Android Update"}
            </span>
          </button>
        </div>
      )}

      {/* Automatic Inline Update Toggle */}
      <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/50 p-4 cursor-pointer hover:bg-card/70 transition">
        <Sparkles className="w-4 h-4 text-snap shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-foreground">Automatic in-app updates</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            Download compact verified bundles in the background and switch silently when idle — keeps your account signed in.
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
        {hasOtaUpdate ? (
          <button
            type="button"
            disabled={applying || isOtaDownloading}
            onClick={() => void handleApplyOrDownloadOta()}
            className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition shadow-lg shadow-snap/20 disabled:opacity-60 cursor-pointer"
          >
            <DownloadCloud className="w-4 h-4" />
            <span>
              {applying
                ? "Switching seamlessly…"
                : isOtaDownloading
                  ? "Downloading verified bundle…"
                  : updateInfo?.updateKind === "native-ota-zip" && !isOtaStaged
                    ? `Download Update${updateInfo.otaSizeMb ? ` (${updateInfo.otaSizeMb} MB)` : ""}`
                    : "Switch to Latest Version"}
            </span>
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

        {nativeInfo.available && nativeInfo.usingOtaBundle && (
          <button
            type="button"
            onClick={handleResetToBundled}
            className="w-full py-3 px-4 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-foreground font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <RotateCcw className="w-4 h-4 text-snap" />
            <span>Reset to built-in APK UI</span>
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
          <span>How automatic updates work</span>
        </h4>
        <ul className="space-y-2 text-muted-foreground leading-relaxed">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Small in-app OTA bundles:</strong> UI, chat,
              theme, and bugfix releases download a verified ZIP (a few MB) directly inside Flick —
              no resending 71 MB APKs and no sign-out.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Automatic rollback safety:</strong> If a downloaded
              bundle ever fails to start twice, Flick automatically reverts to the built-in APK UI.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>
              <strong className="text-foreground">Native Android updates:</strong> When Java/SDK or
              permission code changes, Settings downloads the signed APK with SHA-256 verification
              and opens Android&apos;s installer in one tap (or use Google Play Internal Testing for
              silent store updates).
            </span>
          </li>
        </ul>
      </div>
    </div>
  );
}
