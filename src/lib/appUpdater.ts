import { toast } from "sonner";
import { isNativePlatform } from "@/lib/native/platform";

declare const __FLICK_APP_VERSION__: string | undefined;
declare const __FLICK_BUILD_ID__: string | undefined;

export type AppPlatformLabel = "Web App" | "Android APK" | "Windows EXE";

export type InlineUpdateState = "idle" | "checking" | "staging" | "ready" | "applying" | "updated";

export type AppUpdateInfo = {
  currentVersion: string;
  currentBuildId: string;
  latestVersion: string;
  latestBuildId: string;
  hasUpdate: boolean;
  updateKind: "none" | "ota-reload" | "sw-waiting";
  platform: AppPlatformLabel;
  releaseDate?: string;
  builtAt?: string;
  changelog?: string[];
  source: string;
  checkedAt: number;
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
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000; // Gentle 10-minute background check
export const UPDATE_EVENT = "flick:update-available";
export const UPDATE_STATE_EVENT = "flick:update-state";

let currentInlineState: InlineUpdateState = "idle";
let stagedUpdateInfo: AppUpdateInfo | null = null;
let isApplyingUpdate = false;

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
    if (raw === null) return true; // Automatic seamless inline updates ON by default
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

export function getInstalledAppVersion(): { version: string; buildId: string } {
  return { version: CURRENT_VERSION, buildId: CURRENT_BUILD_ID };
}

function isAppServiceWorker(reg: ServiceWorkerRegistration): boolean {
  const url =
    reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || "";
  // Never interfere with OneSignal's isolated push worker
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

/**
 * Quietly pre-downloads updated HTML/CSS/JS chunks in the background so the swap
 * happens almost instantaneously without wiping caches or touching auth tokens.
 */
async function prefetchUpdateAssets(): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return;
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
    /* non-fatal — SW update or navigation will fetch normally */
  }
}

export async function checkForAppUpdates(): Promise<AppUpdateInfo> {
  const platform = getCurrentPlatformLabel();
  const electronAPI =
    typeof window !== "undefined"
      ? (
          window as unknown as {
            electronAPI?: { checkForUpdates?: () => Promise<Record<string, unknown>> };
          }
        ).electronAPI
      : undefined;

  // 1. Check for a waiting app service worker first (never touch OneSignal's isolated SW)
  let hasWaitingSw = false;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const regs = (await navigator.serviceWorker.getRegistrations()).filter(isAppServiceWorker);
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      hasWaitingSw = regs.some((r) => Boolean(r.waiting));
    } catch {
      /* ignore */
    }
  }

  // 2. Electron (.exe) update check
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

  // 3. Fetch live manifest published automatically on every GitHub/Vercel push
  const data = await fetchManifest();
  if (data) {
    const latestVersion = String(data.version || CURRENT_VERSION);
    const latestBuildId = String(data.buildId || latestVersion);
    const versionChanged = latestVersion !== CURRENT_VERSION;
    const buildChanged =
      CURRENT_BUILD_ID !== "dev" &&
      Boolean(data.buildId) &&
      latestBuildId !== CURRENT_BUILD_ID;
    const hasUpdate = hasWaitingSw || versionChanged || buildChanged;

    const info: AppUpdateInfo = {
      currentVersion: CURRENT_VERSION,
      currentBuildId: CURRENT_BUILD_ID,
      latestVersion,
      latestBuildId,
      hasUpdate,
      updateKind: hasWaitingSw ? "sw-waiting" : hasUpdate ? "ota-reload" : "none",
      platform,
      releaseDate: typeof data.releaseDate === "string" ? data.releaseDate : undefined,
      builtAt: typeof data.builtAt === "string" ? data.builtAt : undefined,
      changelog: Array.isArray(data.changelog) ? data.changelog.map(String) : [],
      source: String(data.updateSource || "https://itzflick.vercel.app"),
      checkedAt: Date.now(),
    };
    try {
      localStorage.setItem(LAST_CHECK_KEY, JSON.stringify(info));
    } catch {}
    return info;
  }

  return {
    currentVersion: CURRENT_VERSION,
    currentBuildId: CURRENT_BUILD_ID,
    latestVersion: CURRENT_VERSION,
    latestBuildId: CURRENT_BUILD_ID,
    hasUpdate: hasWaitingSw,
    updateKind: hasWaitingSw ? "sw-waiting" : "none",
    platform,
    source: "https://itzflick.vercel.app",
    checkedAt: Date.now(),
  };
}

/**
 * Clears ONLY static/runtime asset caches — strictly preserves localStorage,
 * auth session tokens, native SharedPreferences, drafts, and push subscriptions.
 */
export async function clearAssetCachesSafely(): Promise<number> {
  if (typeof window === "undefined" || !("caches" in window)) return 0;
  const names = await window.caches.keys();
  const safeToDelete = names.filter((n) => !n.toLowerCase().includes("onesignal"));
  await Promise.all(safeToDelete.map((n) => window.caches.delete(n).catch(() => false)));
  if ("serviceWorker" in navigator) {
    try {
      const regs = (await navigator.serviceWorker.getRegistrations()).filter(isAppServiceWorker);
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    } catch {
      /* ignore */
    }
  }
  return safeToDelete.length;
}

/**
 * Seamless inline update activation:
 * - Preserves current route, scroll position, and login session (never clears localStorage/auth).
 * - Waits cleanly for any waiting app Service Worker to activate before switching.
 * - Guards against reload loops using sessionStorage.
 */
export async function applyInAppUpdate(opts?: {
  silent?: boolean;
  targetBuildId?: string;
  targetVersion?: string;
}): Promise<boolean> {
  if (typeof window === "undefined" || isApplyingUpdate) return false;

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

  // Snapshot route & scroll so the user resumes in the exact same spot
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

  // Activate waiting app Service Worker cleanly (never touch OneSignal's isolated worker)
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
      /* continue with safe reload */
    }
  }

  if (electronAPI?.applyHotUpdate && !waitedForSw) {
    try {
      const res = await electronAPI.applyHotUpdate();
      if (res?.success) return true;
    } catch {
      /* fallback to in-place reload */
    }
  }

  // Soft in-place reload keeps localStorage, nativeAuthStorage, cookies & IndexedDB 100% intact
  window.location.reload();
  return true;
}

/**
 * Automatic background inline micro-update engine shared across Web, Android APK, and Windows EXE.
 * 1. Quietly checks version.json & SW updates on boot, every 10 min, resume, and reconnect.
 * 2. Pre-downloads updated assets in the background while the user keeps using Flick.
 * 3. Automatically switches cleanly when the app/tab goes idle (hidden) without signing out.
 */
export function startUpdateListener(onUpdate?: (info: AppUpdateInfo) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let disposed = false;
  let stagedKey = "";
  let hiddenAt: number | null = null;
  let pendingAutoSwap = false;

  // Restore scroll position & surface subtle confirmation after a seamless inline update
  try {
    const rawReturn = sessionStorage.getItem(RETURN_STATE_KEY);
    if (rawReturn) {
      sessionStorage.removeItem(RETURN_STATE_KEY);
      const parsed = JSON.parse(rawReturn) as {
        scrollY?: number;
        version?: string;
        silent?: boolean;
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

  const stageAndPrepare = async (info: AppUpdateInfo) => {
    const key = `${info.latestVersion}:${info.latestBuildId}:${info.updateKind}`;
    if (key === stagedKey) return;
    stagedKey = key;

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

    emitUpdateState("ready", info);
    pendingAutoSwap = true;

    if (getAutoInlineUpdateEnabled()) {
      // If user already backgrounded the tab/app, swap cleanly right away
      if (document.hidden && !isUserActivelyTyping()) {
        pendingAutoSwap = false;
        void applyInAppUpdate({
          silent: true,
          targetBuildId: info.latestBuildId,
          targetVersion: info.latestVersion,
        });
        return;
      }
      toast("Update staged in background", {
        id: "flick-ota-update",
        description: `v${info.latestVersion} applies seamlessly when you switch away — you stay signed in.`,
        duration: 6000,
        action: {
          label: "Switch now",
          onClick: () => {
            pendingAutoSwap = false;
            void applyInAppUpdate({
              silent: false,
              targetBuildId: info.latestBuildId,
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
              targetBuildId: info.latestBuildId,
              targetVersion: info.latestVersion,
            });
          },
        },
      });
    }
  };

  const runCheck = async () => {
    if (disposed || !navigator.onLine) return;
    if (CURRENT_BUILD_ID === "dev") return;
    try {
      const info = await checkForAppUpdates();
      if (disposed || !info.hasUpdate) return;
      await stageAndPrepare(info);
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
      targetBuildId: stagedUpdateInfo.latestBuildId,
      targetVersion: stagedUpdateInfo.latestVersion,
    });
  };

  // Initial gentle check after startup so cold boot stays instant
  const bootTimer = window.setTimeout(() => void runCheck(), 6000);
  const intervalId = window.setInterval(() => void runCheck(), UPDATE_CHECK_INTERVAL_MS);

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      // Swap silently while hidden if already staged & ready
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

  return () => {
    disposed = true;
    window.clearTimeout(bootTimer);
    window.clearInterval(intervalId);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("flick:system-resume", onResume);
    window.removeEventListener("flick:system-pause", onPause);
  };
}
