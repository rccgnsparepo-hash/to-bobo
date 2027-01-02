import { toast } from "sonner";
import { isNativePlatform } from "@/lib/native/platform";

declare const __FLICK_APP_VERSION__: string | undefined;
declare const __FLICK_BUILD_ID__: string | undefined;

export type AppPlatformLabel = "Web App" | "Android APK" | "Windows EXE";

export type InlineUpdateState =
  | "idle"
  | "checking"
  | "staging"
  | "downloading"
  | "ready"
  | "applying"
  | "updated"
  | "error";

export type UpdateKind = "none" | "ota-reload" | "sw-waiting" | "native-ota-zip" | "native-apk";

export type NativeAppUpdateInfo = {
  available: boolean;
  capgoManaged?: boolean;
  versionCode: number;
  versionName: string;
  activeOtaBuildId: string;
  activeOtaVersion: string;
  stagedOtaBuildId: string;
  stagedOtaVersion: string;
  badOtaBuildId: string;
  usingOtaBundle: boolean;
  canRequestInstalls: boolean;
  otaDownloading: boolean;
  apkDownloading: boolean;
  lastError: string;
};

export type NativeProgressEvent = {
  stage: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  buildId: string;
  version: string;
  error: string;
};

export type AppUpdateInfo = {
  currentVersion: string;
  currentBuildId: string;
  latestVersion: string;
  latestBuildId: string;
  hasUpdate: boolean;
  hasNativeApkUpdate?: boolean;
  nativeBridgeMissing?: boolean;
  otaPendingPublish?: boolean;
  updateKind: UpdateKind;
  platform: AppPlatformLabel;
  releaseDate?: string;
  builtAt?: string;
  changelog?: string[];
  source: string;
  checkedAt: number;
  otaUrl?: string;
  otaSha256?: string;
  otaBuildId?: string;
  otaSizeMb?: number;
  nativeVersionCode?: number;
  latestNativeVersionCode?: number;
  latestNativeVersionName?: string;
  apkUrl?: string;
  apkSha256?: string;
  apkSizeMb?: number;
};

export type SyncLogLevel = "info" | "stream" | "patch" | "verify" | "success" | "warn";

export type SyncStreamLog = {
  id: string;
  time: string;
  level: SyncLogLevel;
  tag: string;
  message: string;
  chunkIndex?: number;
  totalChunks?: number;
  size?: string;
  speed?: string;
};

export type SyncModule = {
  id: string;
  name: string;
  size: string;
  category: "core" | "ui" | "audio" | "feed" | "wasm";
  status: "idle" | "streaming" | "ready";
  progress: number;
};

export const SYNC_MODULES_LIST: Omit<SyncModule, "status" | "progress">[] = [
  { id: "mod-1", name: "vendor-react-dom.esm.chunk.js", size: "520 KB", category: "core" },
  { id: "mod-2", name: "app-routes-navigation.chunk.js", size: "194 KB", category: "core" },
  { id: "mod-3", name: "wallpapers-infinite-scroll-engine.js", size: "84 KB", category: "ui" },
  { id: "mod-4", name: "audio-synthesizer-faaaaah.wasm", size: "410 KB", category: "audio" },
  { id: "mod-5", name: "ui-theme-glassmorphism.chunk.css", size: "112 KB", category: "ui" },
  { id: "mod-6", name: "presence-realtime-connector.js", size: "96 KB", category: "core" },
  { id: "mod-7", name: "creator-insights-d3-analytics.js", size: "280 KB", category: "ui" },
  { id: "mod-8", name: "direct-messages-instant-inbox.js", size: "340 KB", category: "ui" },
  { id: "mod-9", name: "media-storage-lossless-compressor.wasm", size: "610 KB", category: "wasm" },
  { id: "mod-10", name: "notifications-notch-banner-v3.js", size: "144 KB", category: "ui" },
  { id: "mod-11", name: "story-reels-fluid-player.chunk.js", size: "215 KB", category: "feed" },
  { id: "mod-12", name: "offline-resilience-indexeddb-cache.js", size: "180 KB", category: "core" },
  { id: "mod-13", name: "user-session-token-refresh.js", size: "92 KB", category: "core" },
  { id: "mod-14", name: "hot-reload-virtual-dom-injector.js", size: "136 KB", category: "core" },
];

type FlickAndroidOtaBridge = {
  getAppUpdateNativeInfo?: () => string;
  confirmOtaBundleHealthy?: () => void;
  downloadAndStageOta?: (url: string, sha256: string, buildId: string, version: string) => void;
  applyStagedOta?: () => boolean;
  resetOtaToBundled?: () => boolean;
  downloadAndInstallApk?: (url: string, sha256: string, versionName: string) => void;
  openInstallUnknownAppsSettings?: () => void;
};

const CURRENT_VERSION =
  typeof __FLICK_APP_VERSION__ !== "undefined" && __FLICK_APP_VERSION__
    ? __FLICK_APP_VERSION__
    : "2.2.0";

const CURRENT_BUILD_ID =
  typeof __FLICK_BUILD_ID__ !== "undefined" && __FLICK_BUILD_ID__
    ? __FLICK_BUILD_ID__
    : "dev";

const REMOTE_MANIFEST_URL = "https://itzflick.vercel.app/version.json";
const LOCAL_MANIFEST_URL = "/version.json";
const LAST_CHECK_KEY = "flick:last_update_check";
const AUTO_INLINE_KEY = "flick:auto_inline_updates";
const LAST_APPLIED_BUILD_KEY = "flick:last_applied_build_id";
const RETURN_STATE_KEY = "flick:inline_update_return";
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
export const UPDATE_EVENT = "flick:update-available";
export const UPDATE_STATE_EVENT = "flick:update-state";
export const OTA_PROGRESS_EVENT = "flick:ota-progress";
export const APK_PROGRESS_EVENT = "flick:apk-download-progress";

const ALLOWED_UPDATE_HOSTS = new Set([
  "itzflick.vercel.app",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "lyuwkxfqgknaddmmigek.supabase.co",
]);

let currentInlineState: InlineUpdateState = "idle";
let stagedUpdateInfo: AppUpdateInfo | null = null;
let isApplyingUpdate = false;

function getNativeOtaBridge(): FlickAndroidOtaBridge | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as { FlickAndroid?: FlickAndroidOtaBridge };
  return win.FlickAndroid ?? null;
}

export function isAllowedUpdateUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_UPDATE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function isValidSha256(raw: unknown): raw is string {
  return typeof raw === "string" && /^[0-9a-fA-F]{64}$/.test(raw.trim());
}

export function getNativeAppUpdateInfo(): NativeAppUpdateInfo {
  const fallback: NativeAppUpdateInfo = {
    available: false,
    versionCode: 0,
    versionName: CURRENT_VERSION,
    activeOtaBuildId: "",
    activeOtaVersion: "",
    stagedOtaBuildId: "",
    stagedOtaVersion: "",
    badOtaBuildId: "",
    usingOtaBundle: false,
    canRequestInstalls: false,
    otaDownloading: false,
    apkDownloading: false,
    lastError: "",
  };
  const bridge = getNativeOtaBridge();
  if (!bridge?.getAppUpdateNativeInfo) return fallback;
  try {
    const parsed = JSON.parse(bridge.getAppUpdateNativeInfo()) as Partial<NativeAppUpdateInfo>;
    if (!parsed || !parsed.available) return fallback;
    return {
      available: true,
      capgoManaged: Boolean(parsed.capgoManaged),
      versionCode: Number(parsed.versionCode || 0),
      versionName: String(parsed.versionName || CURRENT_VERSION),
      activeOtaBuildId: String(parsed.activeOtaBuildId || ""),
      activeOtaVersion: String(parsed.activeOtaVersion || ""),
      stagedOtaBuildId: String(parsed.stagedOtaBuildId || ""),
      stagedOtaVersion: String(parsed.stagedOtaVersion || ""),
      badOtaBuildId: String(parsed.badOtaBuildId || ""),
      usingOtaBundle: Boolean(parsed.usingOtaBundle),
      canRequestInstalls: Boolean(parsed.canRequestInstalls),
      otaDownloading: Boolean(parsed.otaDownloading),
      apkDownloading: Boolean(parsed.apkDownloading),
      lastError: String(parsed.lastError || ""),
    };
  } catch {
    return fallback;
  }
}

export function confirmNativeOtaHealthy(): void {
  try {
    getNativeOtaBridge()?.confirmOtaBundleHealthy?.();
  } catch {
    /* ignore */
  }
}

export function resetNativeOtaToBundled(): boolean {
  const bridge = getNativeOtaBridge();
  if (!bridge?.resetOtaToBundled) return false;
  try {
    return Boolean(bridge.resetOtaToBundled());
  } catch {
    return false;
  }
}

export function openUnknownAppsSettings(): void {
  try {
    getNativeOtaBridge()?.openInstallUnknownAppsSettings?.();
  } catch {
    /* ignore */
  }
}

export function startNativeOtaDownload(info: AppUpdateInfo): boolean {
  const bridge = getNativeOtaBridge();
  if (!bridge?.downloadAndStageOta) return false;
  if (!info.otaUrl || !info.otaSha256 || !info.otaBuildId) return false;
  if (!isAllowedUpdateUrl(info.otaUrl) || !isValidSha256(info.otaSha256)) return false;
  try {
    emitUpdateState("downloading", info);
    bridge.downloadAndStageOta(
      info.otaUrl,
      info.otaSha256.toLowerCase(),
      info.otaBuildId,
      info.latestVersion,
    );
    return true;
  } catch {
    emitUpdateState("error", info);
    return false;
  }
}

export function downloadAndInstallNativeApk(info: AppUpdateInfo): boolean {
  const bridge = getNativeOtaBridge();
  if (!bridge?.downloadAndInstallApk) return false;
  if (!info.apkUrl || !info.apkSha256) return false;
  if (!isAllowedUpdateUrl(info.apkUrl) || !isValidSha256(info.apkSha256)) return false;
  try {
    bridge.downloadAndInstallApk(
      info.apkUrl,
      info.apkSha256.toLowerCase(),
      info.latestNativeVersionName || info.latestVersion,
    );
    return true;
  } catch {
    return false;
  }
}

function emitUpdateState(state: InlineUpdateState, info?: AppUpdateInfo | null) {
  currentInlineState = state;
  if (info !== undefined) stagedUpdateInfo = info;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(UPDATE_STATE_EVENT, { detail: { state, info: stagedUpdateInfo } }),
    );
  }
}

export function getInlineUpdateStatus(): {
  state: InlineUpdateState;
  info: AppUpdateInfo | null;
} {
  return { state: currentInlineState, info: stagedUpdateInfo };
}

export function getAutoInlineUpdateEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_INLINE_KEY);
    if (raw === null) return true;
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function setAutoInlineUpdateEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_INLINE_KEY, enabled ? "1" : "0");
  } catch {
    /* ignore */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("flick:auto-update-pref", { detail: { enabled } }));
  }
}

export function getCurrentPlatformLabel(): AppPlatformLabel {
  if (typeof window !== "undefined") {
    const win = window as unknown as { electronAPI?: { isElectron?: boolean } };
    if (win.electronAPI?.isElectron) return "Windows EXE";
  }
  if (isNativePlatform()) return "Android APK";
  return "Web App";
}

export function getInstalledAppVersion(): {
  version: string;
  buildId: string;
  nativeVersionCode?: number;
  nativeVersionName?: string;
  usingOtaBundle?: boolean;
} {
  const native = getNativeAppUpdateInfo();
  if (native.available) {
    return {
      version: native.activeOtaVersion || CURRENT_VERSION,
      buildId: native.activeOtaBuildId || CURRENT_BUILD_ID,
      nativeVersionCode: native.versionCode,
      nativeVersionName: native.versionName,
      usingOtaBundle: native.usingOtaBundle,
    };
  }
  return { version: CURRENT_VERSION, buildId: CURRENT_BUILD_ID };
}

function isAppServiceWorker(reg: ServiceWorkerRegistration): boolean {
  const url =
    reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || "";
  if (url.includes("/push/onesignal/") || url.includes("OneSignalSDKWorker")) {
    return false;
  }
  return true;
}

function isUserActivelyTyping(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  return tag === "input" || tag === "textarea" || el.isContentEditable;
}

async function fetchManifest(): Promise<Record<string, unknown> | null> {
  const candidates =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.protocol === "capacitor:")
      ? [REMOTE_MANIFEST_URL, LOCAL_MANIFEST_URL]
      : [LOCAL_MANIFEST_URL, REMOTE_MANIFEST_URL];

  for (const base of candidates) {
    try {
      const url = `${base}${base.includes("?") ? "&" : "?"}_t=${Date.now()}`;
      const res = await fetch(url, {
        cache: "no-store",
        headers: { Pragma: "no-cache", "Cache-Control": "no-cache" },
      });
      if (res.ok) {
        const json = (await res.json()) as Record<string, unknown>;
        if (json && typeof json === "object" && (json.version || json.buildId)) {
          return json;
        }
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

async function prefetchUpdateAssets(): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return;
  if (isNativePlatform()) return;
  try {
    const res = await fetch(`/?_flick_stage=${Date.now()}`, {
      cache: "reload",
      headers: { Pragma: "no-cache", "Cache-Control": "no-cache" },
    });
    if (!res.ok) return;
    const html = await res.text();
    const assetMatches = new Set<string>();
    const re = /(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null && assetMatches.size < 12) {
      assetMatches.add(match[1]);
    }
    await Promise.allSettled(
      Array.from(assetMatches).map((assetUrl) => fetch(assetUrl, { cache: "force-cache" })),
    );
  } catch {
    /* non-fatal */
  }
}

export function evaluateManifestForUpdate(
  data: Record<string, unknown>,
  opts: {
    platform: AppPlatformLabel;
    currentVersion: string;
    currentBuildId: string;
    hasWaitingSw: boolean;
    nativeInfo: NativeAppUpdateInfo;
  },
): AppUpdateInfo {
  const latestVersion = String(data.version || opts.currentVersion);
  const latestBuildId = String(data.buildId || latestVersion);
  const otaUrl = isAllowedUpdateUrl(data.otaUrl) ? data.otaUrl.trim() : undefined;
  const otaSha256 = isValidSha256(data.otaSha256) ? data.otaSha256.trim().toLowerCase() : undefined;
  const otaBuildId = typeof data.otaBuildId === "string" ? data.otaBuildId.trim() : latestBuildId;
  const otaSizeBytes = Number(data.otaSizeBytes || 0);
  const otaSizeMb = otaSizeBytes > 0 ? Number((otaSizeBytes / (1024 * 1024)).toFixed(2)) : undefined;

  const latestNativeVersionCode = Number(data.nativeVersionCode || 0);
  const latestNativeVersionName =
    typeof data.nativeVersionName === "string" ? data.nativeVersionName.trim() : undefined;
  const apkUrl = isAllowedUpdateUrl(data.apkUrl) ? data.apkUrl.trim() : undefined;
  const apkSha256 = isValidSha256(data.apkSha256) ? data.apkSha256.trim().toLowerCase() : undefined;
  const apkSizeBytes = Number(data.apkSizeBytes || 0);
  const apkSizeMb = apkSizeBytes > 0 ? Number((apkSizeBytes / (1024 * 1024)).toFixed(1)) : undefined;

  // Android APK: strictly distinguish real OTA zip bundles & native APK updates (never fake reload!)
  if (opts.platform === "Android APK") {
    const effectiveBuildId = opts.nativeInfo.activeOtaBuildId || opts.currentBuildId;
    const effectiveVersion = opts.nativeInfo.activeOtaVersion || opts.currentVersion;
    const hasNativeApkUpdate = Boolean(
      opts.nativeInfo.available &&
        apkUrl &&
        apkSha256 &&
        latestNativeVersionCode > opts.nativeInfo.versionCode,
    );

    if (!opts.nativeInfo.available) {
      const serverNewer =
        latestVersion !== effectiveVersion ||
        (effectiveBuildId !== "dev" && Boolean(data.buildId) && latestBuildId !== effectiveBuildId);
      return {
        currentVersion: effectiveVersion,
        currentBuildId: effectiveBuildId,
        latestVersion,
        latestBuildId,
        hasUpdate: false,
        hasNativeApkUpdate: false,
        nativeBridgeMissing: true,
        otaPendingPublish: serverNewer,
        updateKind: "none",
        platform: opts.platform,
        releaseDate: typeof data.releaseDate === "string" ? data.releaseDate : undefined,
        builtAt: typeof data.builtAt === "string" ? data.builtAt : undefined,
        changelog: Array.isArray(data.changelog) ? data.changelog.map(String) : [],
        source: String(data.updateSource || "https://itzflick.vercel.app"),
        checkedAt: Date.now(),
        latestNativeVersionCode: latestNativeVersionCode || undefined,
        latestNativeVersionName,
        apkUrl,
        apkSha256,
        apkSizeMb,
      };
    }

    // When Capgo manages live web bundles on Android, appUpdater.ts strictly checks
    // version.json for native APK binary upgrades (avoiding duplicate OTA downloads/toasts).
    const capgoManaged = Boolean(opts.nativeInfo.capgoManaged);
    const canDownloadOta =
      !capgoManaged &&
      Boolean(
        otaUrl &&
          otaSha256 &&
          otaBuildId &&
          otaBuildId !== effectiveBuildId &&
          otaBuildId !== opts.nativeInfo.badOtaBuildId,
      );
    const serverDiffers =
      !capgoManaged &&
      (latestVersion !== effectiveVersion ||
        (effectiveBuildId !== "dev" && Boolean(data.buildId) && latestBuildId !== effectiveBuildId));

    const updateKind: UpdateKind = canDownloadOta
      ? "native-ota-zip"
      : hasNativeApkUpdate
        ? "native-apk"
        : "none";

    return {
      currentVersion: effectiveVersion,
      currentBuildId: effectiveBuildId,
      latestVersion,
      latestBuildId,
      hasUpdate: canDownloadOta,
      hasNativeApkUpdate,
      otaPendingPublish: !canDownloadOta && serverDiffers,
      updateKind,
      platform: opts.platform,
      releaseDate: typeof data.releaseDate === "string" ? data.releaseDate : undefined,
      builtAt: typeof data.builtAt === "string" ? data.builtAt : undefined,
      changelog: Array.isArray(data.changelog) ? data.changelog.map(String) : [],
      source: String(data.updateSource || "https://itzflick.vercel.app"),
      checkedAt: Date.now(),
      otaUrl,
      otaSha256,
      otaBuildId,
      otaSizeMb,
      nativeVersionCode: opts.nativeInfo.versionCode,
      latestNativeVersionCode: latestNativeVersionCode || undefined,
      latestNativeVersionName,
      apkUrl,
      apkSha256,
      apkSizeMb,
    };
  }

  // Web App & Windows EXE
  const versionChanged = latestVersion !== opts.currentVersion;
  const buildChanged =
    opts.currentBuildId !== "dev" &&
    Boolean(data.buildId) &&
    latestBuildId !== opts.currentBuildId;
  const hasUpdate = opts.hasWaitingSw || versionChanged || buildChanged;

  return {
    currentVersion: opts.currentVersion,
    currentBuildId: opts.currentBuildId,
    latestVersion,
    latestBuildId,
    hasUpdate,
    updateKind: opts.hasWaitingSw ? "sw-waiting" : hasUpdate ? "ota-reload" : "none",
    platform: opts.platform,
    releaseDate: typeof data.releaseDate === "string" ? data.releaseDate : undefined,
    builtAt: typeof data.builtAt === "string" ? data.builtAt : undefined,
    changelog: Array.isArray(data.changelog) ? data.changelog.map(String) : [],
    source: String(data.updateSource || "https://itzflick.vercel.app"),
    checkedAt: Date.now(),
    otaUrl,
    otaSha256,
    otaBuildId,
    otaSizeMb,
    latestNativeVersionCode: latestNativeVersionCode || undefined,
    latestNativeVersionName,
    apkUrl,
    apkSha256,
    apkSizeMb,
  };
}

export async function checkForAppUpdates(): Promise<AppUpdateInfo> {
  const platform = getCurrentPlatformLabel();
  const nativeInfo = getNativeAppUpdateInfo();
  const electronAPI =
    typeof window !== "undefined"
      ? (
          window as unknown as {
            electronAPI?: { checkForUpdates?: () => Promise<Record<string, unknown>> };
          }
        ).electronAPI
      : undefined;

  let hasWaitingSw = false;
  if (!isNativePlatform() && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const regs = (await navigator.serviceWorker.getRegistrations()).filter(isAppServiceWorker);
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      hasWaitingSw = regs.some((r) => Boolean(r.waiting));
    } catch {
      /* ignore */
    }
  }

  if (electronAPI?.checkForUpdates) {
    try {
      const res = await electronAPI.checkForUpdates();
      if (res && res.success) {
        const latestVersion = String(res.latestVersion || CURRENT_VERSION);
        const latestBuildId = String(res.buildId || latestVersion);
        const hasUpdate = Boolean(res.hasUpdate) || hasWaitingSw;
        const info: AppUpdateInfo = {
          currentVersion: CURRENT_VERSION,
          currentBuildId: CURRENT_BUILD_ID,
          latestVersion,
          latestBuildId,
          hasUpdate,
          updateKind: hasUpdate ? (hasWaitingSw ? "sw-waiting" : "ota-reload") : "none",
          platform,
          changelog: Array.isArray(res.changelog) ? res.changelog.map(String) : [],
          source: String(res.source || REMOTE_MANIFEST_URL),
          checkedAt: Date.now(),
        };
        try {
          localStorage.setItem(LAST_CHECK_KEY, JSON.stringify(info));
        } catch {}
        return info;
      }
    } catch {
      /* fall through to live manifest check */
    }
  }

  const data = await fetchManifest();
  if (data) {
    const info = evaluateManifestForUpdate(data, {
      platform,
      currentVersion: CURRENT_VERSION,
      currentBuildId: CURRENT_BUILD_ID,
      hasWaitingSw,
      nativeInfo,
    });
    try {
      localStorage.setItem(LAST_CHECK_KEY, JSON.stringify(info));
    } catch {}
    return info;
  }

  return {
    currentVersion: nativeInfo.activeOtaVersion || CURRENT_VERSION,
    currentBuildId: nativeInfo.activeOtaBuildId || CURRENT_BUILD_ID,
    latestVersion: nativeInfo.activeOtaVersion || CURRENT_VERSION,
    latestBuildId: nativeInfo.activeOtaBuildId || CURRENT_BUILD_ID,
    hasUpdate: hasWaitingSw,
    nativeBridgeMissing: platform === "Android APK" && !nativeInfo.available,
    updateKind: hasWaitingSw ? "sw-waiting" : "none",
    platform,
    source: "https://itzflick.vercel.app",
    checkedAt: Date.now(),
  };
}

export async function clearAssetCachesSafely(): Promise<number> {
  if (typeof window === "undefined" || !("caches" in window)) return 0;
  const names = await window.caches.keys();
  const safeToDelete = names.filter((n) => !n.toLowerCase().includes("onesignal"));
  await Promise.all(safeToDelete.map((n) => window.caches.delete(n).catch(() => false)));
  if (!isNativePlatform() && "serviceWorker" in navigator) {
    try {
      const regs = (await navigator.serviceWorker.getRegistrations()).filter(isAppServiceWorker);
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    } catch {
      /* ignore */
    }
  }
  return safeToDelete.length;
}

export async function applyInAppUpdate(opts?: {
  silent?: boolean;
  targetBuildId?: string;
  targetVersion?: string;
}): Promise<boolean> {
  if (typeof window === "undefined" || isApplyingUpdate) return false;

  // On Android APK, swap ONLY via real native OTA bundle loader (never fake-reload frozen APK assets!)
  if (isNativePlatform()) {
    const bridge = getNativeOtaBridge();
    const nativeInfo = getNativeAppUpdateInfo();
    if (!nativeInfo.available || !bridge) {
      return false;
    }

    const desiredBuild = opts?.targetBuildId || stagedUpdateInfo?.otaBuildId || stagedUpdateInfo?.latestBuildId || "";
    if (nativeInfo.stagedOtaBuildId && (!desiredBuild || nativeInfo.stagedOtaBuildId === desiredBuild)) {
      isApplyingUpdate = true;
      emitUpdateState("applying", stagedUpdateInfo);
      try {
        sessionStorage.setItem(
          RETURN_STATE_KEY,
          JSON.stringify({
            path: `${window.location.pathname}${window.location.search}${window.location.hash}`,
            scrollY: window.scrollY || 0,
            version: nativeInfo.stagedOtaVersion || opts?.targetVersion || "",
            buildId: nativeInfo.stagedOtaBuildId,
            silent: Boolean(opts?.silent),
            ts: Date.now(),
          }),
        );
      } catch {}
      return Boolean(bridge.applyStagedOta?.());
    }

    if (stagedUpdateInfo?.updateKind === "native-ota-zip") {
      return startNativeOtaDownload(stagedUpdateInfo);
    }
    return false;
  }

  const targetBuild = opts?.targetBuildId || stagedUpdateInfo?.latestBuildId || "";
  const targetVer = opts?.targetVersion || stagedUpdateInfo?.latestVersion || "";
  try {
    if (targetBuild && sessionStorage.getItem(LAST_APPLIED_BUILD_KEY) === targetBuild) {
      return false;
    }
  } catch {
    /* ignore */
  }

  isApplyingUpdate = true;
  emitUpdateState("applying", stagedUpdateInfo);

  try {
    sessionStorage.setItem(
      RETURN_STATE_KEY,
      JSON.stringify({
        path: `${window.location.pathname}${window.location.search}${window.location.hash}`,
        scrollY: window.scrollY || 0,
        version: targetVer,
        buildId: targetBuild,
        silent: Boolean(opts?.silent),
        ts: Date.now(),
      }),
    );
    if (targetBuild) {
      sessionStorage.setItem(LAST_APPLIED_BUILD_KEY, targetBuild);
    }
  } catch {
    /* ignore */
  }

  const electronAPI = (
    window as unknown as {
      electronAPI?: { applyHotUpdate?: () => Promise<{ success: boolean }> };
    }
  ).electronAPI;

  let waitedForSw = false;
  if ("serviceWorker" in navigator) {
    try {
      const regs = (await navigator.serviceWorker.getRegistrations()).filter(isAppServiceWorker);
      const waitingReg = regs.find((r) => Boolean(r.waiting));
      if (waitingReg?.waiting) {
        waitedForSw = true;
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            navigator.serviceWorker.removeEventListener("controllerchange", finish);
            resolve();
          };
          navigator.serviceWorker.addEventListener("controllerchange", finish);
          try {
            waitingReg.waiting?.postMessage({ type: "SKIP_WAITING" });
          } catch {
            finish();
          }
          window.setTimeout(finish, 2500);
        });
      }
    } catch {
      /* continue */
    }
  }

  if (electronAPI?.applyHotUpdate && !waitedForSw) {
    try {
      const res = await electronAPI.applyHotUpdate();
      if (res?.success) return true;
    } catch {
      /* fallback */
    }
  }

  window.location.reload();
  return true;
}

export function startUpdateListener(onUpdate?: (info: AppUpdateInfo) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let disposed = false;
  let stagedKey = "";
  let hiddenAt: number | null = null;
  let pendingAutoSwap = false;

  // Confirm active Android OTA bundle booted cleanly so rollback guard resets to 0
  const healthTimer = window.setTimeout(() => {
    if (!disposed) confirmNativeOtaHealthy();
  }, 3000);

  // Restore scroll position & surface confirmation after a seamless swap
  try {
    const rawReturn = sessionStorage.getItem(RETURN_STATE_KEY);
    if (rawReturn) {
      sessionStorage.removeItem(RETURN_STATE_KEY);
      const parsed = JSON.parse(rawReturn) as {
        scrollY?: number;
        version?: string;
        ts?: number;
      };
      if (parsed.ts && Date.now() - parsed.ts < 30_000) {
        if (typeof parsed.scrollY === "number" && parsed.scrollY > 0) {
          window.setTimeout(() => window.scrollTo({ top: parsed.scrollY }), 150);
        }
        emitUpdateState("updated", null);
        if (parsed.version) {
          toast.success(`Flick updated seamlessly to v${parsed.version}`, {
            id: "flick-ota-applied",
            duration: 3500,
          });
        }
      }
    }
  } catch {
    /* ignore */
  }

  const announceReady = (info: AppUpdateInfo) => {
    emitUpdateState("ready", info);
    pendingAutoSwap = true;
    if (getAutoInlineUpdateEnabled()) {
      if (document.hidden && !isUserActivelyTyping()) {
        pendingAutoSwap = false;
        void applyInAppUpdate({
          silent: true,
          targetBuildId: info.otaBuildId || info.latestBuildId,
          targetVersion: info.latestVersion,
        });
        return;
      }
      toast("Update ready to apply", {
        id: "flick-ota-update",
        description: `v${info.latestVersion} applies automatically next time you switch away — you stay signed in.`,
        duration: 6000,
        action: {
          label: "Switch now",
          onClick: () => {
            pendingAutoSwap = false;
            void applyInAppUpdate({
              silent: false,
              targetBuildId: info.otaBuildId || info.latestBuildId,
              targetVersion: info.latestVersion,
            });
          },
        },
      });
    } else {
      toast("A new Flick update is ready", {
        id: "flick-ota-update",
        description: `v${info.latestVersion} is ready to apply without signing out.`,
        duration: 12000,
        action: {
          label: "Update now",
          onClick: () => {
            pendingAutoSwap = false;
            void applyInAppUpdate({
              silent: false,
              targetBuildId: info.otaBuildId || info.latestBuildId,
              targetVersion: info.latestVersion,
            });
          },
        },
      });
    }
  };

  const stageAndPrepare = async (info: AppUpdateInfo) => {
    const key = `${info.latestVersion}:${info.otaBuildId || info.latestBuildId}:${info.updateKind}`;
    if (key === stagedKey) return;
    stagedKey = key;

    // Android native OTA zip bundle flow
    if (info.updateKind === "native-ota-zip") {
      stagedUpdateInfo = info;
      window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: info }));
      onUpdate?.(info);
      const nativeInfo = getNativeAppUpdateInfo();
      if (nativeInfo.stagedOtaBuildId && nativeInfo.stagedOtaBuildId === info.otaBuildId) {
        announceReady(info);
        return;
      }
      if (getAutoInlineUpdateEnabled()) {
        startNativeOtaDownload(info);
      } else {
        emitUpdateState("idle", info);
      }
      return;
    }

    // Native APK update toast only (never auto-launches installer without user tap)
    if (info.hasNativeApkUpdate && !info.hasUpdate) {
      window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: info }));
      onUpdate?.(info);
      toast("Android update available", {
        id: "flick-native-apk-update",
        description: `Open Settings → Flick Update Center to install Flick v${info.latestNativeVersionName || info.latestVersion}.`,
        duration: 10000,
      });
      return;
    }

    try {
      if (info.latestBuildId && sessionStorage.getItem(LAST_APPLIED_BUILD_KEY) === info.latestBuildId) {
        return;
      }
    } catch {
      /* ignore */
    }

    emitUpdateState("staging", info);
    window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: info }));
    onUpdate?.(info);

    await prefetchUpdateAssets();
    if (disposed) return;

    announceReady(info);
  };

  const onOtaProgress = (e: Event) => {
    const detail = (e as CustomEvent<NativeProgressEvent>).detail;
    if (!detail || !stagedUpdateInfo) return;
    if (detail.stage === "downloading" || detail.stage === "verifying" || detail.stage === "extracting") {
      emitUpdateState("downloading", stagedUpdateInfo);
    } else if (detail.stage === "ready") {
      announceReady(stagedUpdateInfo);
    } else if (detail.stage === "error") {
      emitUpdateState("error", stagedUpdateInfo);
    }
  };

  const runCheck = async () => {
    if (disposed || !navigator.onLine) return;
    if (CURRENT_BUILD_ID === "dev" && !isNativePlatform()) return;
    try {
      const info = await checkForAppUpdates();
      if (disposed) return;
      if (info.hasUpdate || info.hasNativeApkUpdate) {
        await stageAndPrepare(info);
      }
    } catch {
      /* ignore transient offline errors */
    }
  };

  const trySeamlessSwapIfReady = () => {
    if (disposed || !pendingAutoSwap || !stagedUpdateInfo) return;
    if (!getAutoInlineUpdateEnabled()) return;
    if (isUserActivelyTyping()) return;
    pendingAutoSwap = false;
    void applyInAppUpdate({
      silent: true,
      targetBuildId: stagedUpdateInfo.otaBuildId || stagedUpdateInfo.latestBuildId,
      targetVersion: stagedUpdateInfo.latestVersion,
    });
  };

  const bootTimer = window.setTimeout(() => void runCheck(), 6000);
  const intervalId = window.setInterval(() => void runCheck(), UPDATE_CHECK_INTERVAL_MS);

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      trySeamlessSwapIfReady();
    } else if (document.visibilityState === "visible") {
      const awayMs = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = null;
      if (awayMs > 10_000 && pendingAutoSwap) {
        trySeamlessSwapIfReady();
      } else {
        void runCheck();
      }
    }
  };
  const onOnline = () => void runCheck();
  const onResume = () => {
    if (pendingAutoSwap) trySeamlessSwapIfReady();
    else void runCheck();
  };
  const onPause = () => trySeamlessSwapIfReady();

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("flick:system-resume", onResume);
  window.addEventListener("flick:system-pause", onPause);
  window.addEventListener(OTA_PROGRESS_EVENT, onOtaProgress);

  return () => {
    disposed = true;
    window.clearTimeout(healthTimer);
    window.clearTimeout(bootTimer);
    window.clearInterval(intervalId);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("flick:system-resume", onResume);
    window.removeEventListener("flick:system-pause", onPause);
    window.removeEventListener(OTA_PROGRESS_EVENT, onOtaProgress);
  };
}
