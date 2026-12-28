import { toast } from "sonner";
import { isNativePlatform } from "@/lib/native/platform";

declare const __FLICK_APP_VERSION__: string | undefined;
declare const __FLICK_BUILD_ID__: string | undefined;

export type AppPlatformLabel = "Web App" | "Android APK" | "Windows EXE";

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
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000; // Gentle 10-minute background check
const UPDATE_EVENT = "flick:update-available";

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

export async function checkForAppUpdates(): Promise<AppUpdateInfo> {
  const platform = getCurrentPlatformLabel();
  const electronAPI =
    typeof window !== "undefined"
      ? (window as unknown as { electronAPI?: { checkForUpdates?: () => Promise<Record<string, unknown>> } })
          .electronAPI
      : undefined;

  // 1. Check for a waiting service worker first (web/PWA instant reload)
  let hasWaitingSw = false;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      hasWaitingSw = regs.some((r) => Boolean(r.waiting));
    } catch {
      /* ignore */
    }
  }

  // 2. If running inside Electron (.exe), check native bridge first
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

export async function applyInAppUpdate(): Promise<boolean> {
  const electronAPI =
    typeof window !== "undefined"
      ? (window as unknown as { electronAPI?: { applyHotUpdate?: () => Promise<{ success: boolean }> } })
          .electronAPI
      : undefined;

  if (electronAPI?.applyHotUpdate) {
    try {
      const res = await electronAPI.applyHotUpdate();
      if (res?.success) return true;
    } catch {
      /* fallback to reload */
    }
  }

  if (typeof window !== "undefined") {
    // Ask any waiting Service Worker to activate immediately
    if ("serviceWorker" in navigator) {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          r.waiting?.postMessage({ type: "SKIP_WAITING" });
        }
      } catch {}
    }
    // Clear stale runtime caches without signing the user out (auth lives in localStorage/native prefs)
    if ("caches" in window) {
      try {
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      } catch {}
    }
    window.location.reload();
    return true;
  }

  return false;
}

/**
 * Lightweight OTA Update Listener ("middleman") shared across Web, Android APK, and Windows EXE.
 * Checks on startup, focus/resume, and gently every 10 minutes against https://itzflick.vercel.app/version.json.
 * Skips automatic toast popups in local dev mode (`buildId === "dev"`).
 */
export function startUpdateListener(onUpdate?: (info: AppUpdateInfo) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let disposed = false;
  let notifiedBuildKey = "";

  const runCheck = async () => {
    if (disposed || !navigator.onLine) return;
    if (CURRENT_BUILD_ID === "dev") return;
    try {
      const info = await checkForAppUpdates();
      if (disposed || !info.hasUpdate) return;
      const key = `${info.latestVersion}:${info.latestBuildId}:${info.updateKind}`;
      if (key === notifiedBuildKey) return;
      notifiedBuildKey = key;

      window.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: info }));
      onUpdate?.(info);

      toast("A new Flick update is ready", {
        id: "flick-ota-update",
        description: `v${info.latestVersion}${info.latestBuildId && info.latestBuildId !== info.latestVersion ? ` (${info.latestBuildId})` : ""} is live.`,
        duration: 15000,
        action: {
          label: "Update now",
          onClick: () => {
            void applyInAppUpdate();
          },
        },
      });
    } catch {
      /* ignore transient offline errors */
    }
  };

  // Initial check shortly after boot so startup stays instant
  const bootTimer = window.setTimeout(() => void runCheck(), 6000);
  const intervalId = window.setInterval(() => void runCheck(), UPDATE_CHECK_INTERVAL_MS);

  const onVisibility = () => {
    if (document.visibilityState === "visible") void runCheck();
  };
  const onOnline = () => void runCheck();
  const onResume = () => void runCheck();

  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("online", onOnline);
  window.addEventListener("flick:system-resume", onResume);

  return () => {
    disposed = true;
    window.clearTimeout(bootTimer);
    window.clearInterval(intervalId);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("flick:system-resume", onResume);
  };
}
