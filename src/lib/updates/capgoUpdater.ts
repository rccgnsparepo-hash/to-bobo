// Flick Capgo Live Update Manager (@capgo/capacitor-updater v8)
// Manages safe, non-intrusive over-the-air web bundle updates on Android APK,
// with rollback protection (notifyAppReady), active-activity guards (calls,
// music playback, typing), retry backoff, deduplication, and channel selection.
//
// Safe no-op on Web & Windows EXE so cross-platform code paths stay unified.

import { CapacitorUpdater, type BundleInfo, type LatestVersion } from "@capgo/capacitor-updater";
import type { PluginListenerHandle } from "@capacitor/core";
import { toast } from "sonner";
import { callService } from "@/lib/callService";
import { isNativePlatform } from "@/lib/native/platform";

export type CapgoStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "preparing"
  | "ready"
  | "installed"
  | "failed"
  | "retrying"
  | "up_to_date"
  | "native_required";

export type CapgoChannel = "production" | "testing" | "development";

export const CAPGO_STATUS_LABELS: Record<CapgoStatus, string> = {
  idle: "You're using the latest version.",
  checking: "Checking for updates...",
  available: "Update available.",
  downloading: "Downloading update...",
  preparing: "Preparing update...",
  ready: "Update ready.",
  installed: "Update installed.",
  failed: "Update failed.",
  retrying: "Retrying...",
  up_to_date: "You're using the latest version.",
  native_required: "Update available.",
};

export interface CapgoUpdateState {
  supported: boolean;
  status: CapgoStatus;
  statusLabel: string;
  progress: number;
  currentVersion: string;
  currentBundleId: string;
  builtinVersion: string;
  nativeVersion: string;
  latestVersion: string | null;
  pendingBundleId: string | null;
  pendingVersion: string | null;
  channel: string;
  autoUpdateEnabled: boolean;
  lastCheckedAt: number | null;
  lastSuccessfulUpdateAt: number | null;
  isBreakingNativeUpdate: boolean;
  releaseNoteComment: string | null;
  releaseNoteLink: string | null;
  pluginVersion: string | null;
  friendlyHint: string | null;
  rollbackNotice: string | null;
  retryAttempt: number;
  channelSwitchPending: boolean;
}

const DEFAULT_CHANNEL: CapgoChannel = (() => {
  const envVal = import.meta.env.VITE_CAPGO_DEFAULT_CHANNEL;
  if (envVal === "development" || envVal === "testing" || envVal === "production") {
    return envVal;
  }
  return "production";
})();

const PREF_AUTO_UPDATE_KEY = "flick:capgo_auto_update_v1";
const PREF_LAST_SUCCESS_AT_KEY = "flick:capgo_last_success_at_v1";
const PREF_LAST_BUNDLE_ID_KEY = "flick:capgo_last_bundle_id_v1";
const PREF_LAST_CHECKED_AT_KEY = "flick:capgo_last_checked_at_v1";
const PREF_LAST_CHANNEL_KEY = "flick:capgo_channel_v1";

const MAX_RETRY_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 12_000;
const PERIODIC_CHECK_INTERVAL_MS = 30 * 60 * 1000;

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    /* ignore storage quota or privacy-mode errors */
  }
}

function readNumberStorage(key: string): number | null {
  const raw = readStorage(key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function getCapgoAutoUpdateEnabled(): boolean {
  const raw = readStorage(PREF_AUTO_UPDATE_KEY);
  if (raw === null) return true;
  return raw !== "0" && raw !== "false";
}

let state: CapgoUpdateState = {
  supported: false,
  status: "idle",
  statusLabel: CAPGO_STATUS_LABELS.idle,
  progress: 0,
  currentVersion: "",
  currentBundleId: "builtin",
  builtinVersion: "",
  nativeVersion: "",
  latestVersion: null,
  pendingBundleId: null,
  pendingVersion: null,
  channel: readStorage(PREF_LAST_CHANNEL_KEY) || DEFAULT_CHANNEL,
  autoUpdateEnabled: getCapgoAutoUpdateEnabled(),
  lastCheckedAt: readNumberStorage(PREF_LAST_CHECKED_AT_KEY),
  lastSuccessfulUpdateAt: readNumberStorage(PREF_LAST_SUCCESS_AT_KEY),
  isBreakingNativeUpdate: false,
  releaseNoteComment: null,
  releaseNoteLink: null,
  pluginVersion: null,
  friendlyHint: null,
  rollbackNotice: null,
  retryAttempt: 0,
  channelSwitchPending: false,
};

type StateListener = (next: CapgoUpdateState) => void;
const listeners = new Set<StateListener>();

let initialized = false;
let notifyReadyCalled = false;
let isChecking = false;
let isDownloading = false;
let latestCandidate: LatestVersion | null = null;
let downloadedBundleIds = new Set<string>();
let downloadedVersions = new Set<string>();
let queuedBundleId: string | null = null;
let retryTimer: number | null = null;
let periodicTimer: number | null = null;
let eventHandle: PluginListenerHandle | null = null;

function emitState(patch: Partial<CapgoUpdateState>): void {
  const nextStatus = patch.status ?? state.status;
  state = {
    ...state,
    ...patch,
    status: nextStatus,
    statusLabel: patch.statusLabel ?? CAPGO_STATUS_LABELS[nextStatus],
  };
  listeners.forEach((cb) => {
    try {
      cb(state);
    } catch {
      /* never let subscriber errors break updater */
    }
  });
}

export function getCapgoState(): CapgoUpdateState {
  return state;
}

export function subscribeCapgoState(listener: StateListener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Checks whether the user is idle enough for a seamless bundle reload.
 * Never interrupts active calls, music/video playback, or active typing.
 */
export function isSafeToApplyUpdate(): boolean {
  if (typeof document === "undefined") return false;

  // Guard 1: Active voice or video call
  try {
    const activeCall = callService.getActiveCall();
    if (activeCall) return false;
  } catch {
    /* ignore */
  }

  // Guard 2: Active typing / message composing
  const active = document.activeElement as HTMLElement | null;
  if (active) {
    const tag = active.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || active.isContentEditable) {
      return false;
    }
  }

  // Guard 3: Active music or video playback
  try {
    const mediaEls = Array.from(document.querySelectorAll("audio, video")) as HTMLMediaElement[];
    if (mediaEls.some((el) => !el.paused && !el.ended && el.readyState >= 2)) {
      return false;
    }
  } catch {
    /* ignore */
  }

  return true;
}

/**
 * CRITICAL rollback protection: must run as early as possible on native startup
 * (before heavy API calls or auth requests) so Capgo knows the JS bundle booted cleanly.
 */
export function notifyCapgoAppReadyEarly(): void {
  if (notifyReadyCalled || !isNativePlatform()) return;
  notifyReadyCalled = true;
  void CapacitorUpdater.notifyAppReady()
    .then((result) => {
      const bundle = result?.bundle;
      if (bundle) {
        const prevBundleId = readStorage(PREF_LAST_BUNDLE_ID_KEY);
        const switchedToNewOta =
          bundle.id &&
          bundle.id !== "builtin" &&
          prevBundleId &&
          prevBundleId !== bundle.id;

        if (bundle.id) {
          writeStorage(PREF_LAST_BUNDLE_ID_KEY, bundle.id);
        }
        if (switchedToNewOta) {
          const now = Date.now();
          writeStorage(PREF_LAST_SUCCESS_AT_KEY, String(now));
          emitState({
            supported: true,
            currentBundleId: bundle.id,
            currentVersion: bundle.version || state.currentVersion,
            lastSuccessfulUpdateAt: now,
            status: "installed",
            friendlyHint: "Flick updated smoothly in the background.",
          });
        } else {
          emitState({
            supported: true,
            currentBundleId: bundle.id || "builtin",
            currentVersion: bundle.version || state.currentVersion,
          });
        }
      }
    })
    .catch(() => {
      /* Safe fallback — notifyAppReady never blocks app boot */
    });
}

function clearRetryTimer(): void {
  if (retryTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry(reason: "check" | "download"): void {
  if (typeof window === "undefined") return;
  if (!navigator.onLine) {
    emitState({
      status: "failed",
      friendlyHint: "You're offline. We'll check again once your connection returns.",
    });
    return;
  }
  const nextAttempt = state.retryAttempt + 1;
  if (nextAttempt > MAX_RETRY_ATTEMPTS) {
    emitState({
      status: "failed",
      retryAttempt: nextAttempt,
      friendlyHint: "We couldn't reach the update server right now. Try again later.",
    });
    return;
  }

  const delayMs = RETRY_BASE_DELAY_MS * Math.pow(2, nextAttempt - 1);
  emitState({
    status: "retrying",
    retryAttempt: nextAttempt,
    friendlyHint: "Connection interrupted. Retrying automatically shortly.",
  });
  clearRetryTimer();
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    if (!navigator.onLine) return;
    if (reason === "download" && latestCandidate?.url) {
      void downloadCapgoUpdate({ silent: true });
    } else {
      void checkCapgoUpdates({ silent: true });
    }
  }, delayMs);
}

async function refreshCurrentMetadata(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const [cur, builtin, nextBundle, failed, pluginVer] = await Promise.all([
      CapacitorUpdater.current().catch(() => null),
      CapacitorUpdater.getBuiltinVersion().catch(() => null),
      CapacitorUpdater.getNextBundle().catch(() => null),
      CapacitorUpdater.getFailedUpdate().catch(() => null),
      CapacitorUpdater.getPluginVersion().catch(() => null),
    ]);

    const patch: Partial<CapgoUpdateState> = { supported: true };
    if (cur?.bundle) {
      patch.currentBundleId = cur.bundle.id || "builtin";
      patch.currentVersion = cur.bundle.version || cur.native || "";
      patch.nativeVersion = cur.native || "";
    }
    if (builtin?.version) {
      patch.builtinVersion = builtin.version;
    }
    if (pluginVer?.version) {
      patch.pluginVersion = pluginVer.version;
    }
    if (nextBundle?.id) {
      queuedBundleId = nextBundle.id;
      downloadedBundleIds.add(nextBundle.id);
      if (nextBundle.version) downloadedVersions.add(nextBundle.version);
      patch.pendingBundleId = nextBundle.id;
      patch.pendingVersion = nextBundle.version || null;
      patch.status = "ready";
      patch.progress = 100;
      patch.friendlyHint = "Ready to apply when you leave Flick or restart.";
    }
    if (failed?.bundle) {
      patch.rollbackNotice =
        "A recent update couldn't start cleanly, so Flick safely kept the previous working version.";
    }

    emitState(patch);

    // Query active channel quietly
    try {
      const ch = await CapacitorUpdater.getChannel();
      if (ch?.channel) {
        writeStorage(PREF_LAST_CHANNEL_KEY, ch.channel);
        emitState({ channel: ch.channel });
      }
    } catch {
      /* channel endpoint may be unreachable offline or before Capgo dashboard setup */
    }
  } catch {
    /* ignore */
  }
}

export async function queueCapgoUpdateForIdle(bundleId?: string | null): Promise<boolean> {
  if (!isNativePlatform()) return false;
  const targetId = bundleId || state.pendingBundleId;
  if (!targetId) return false;
  if (queuedBundleId === targetId) return true;
  try {
    await CapacitorUpdater.next({ id: targetId });
    queuedBundleId = targetId;
    emitState({
      pendingBundleId: targetId,
      status: "ready",
      progress: 100,
      friendlyHint: "Ready to apply safely next time you switch away or restart Flick.",
    });
    return true;
  } catch {
    emitState({
      status: "failed",
      friendlyHint: "We couldn't prepare this update just yet. Try again shortly.",
    });
    return false;
  }
}

export async function applyCapgoUpdateNow(opts?: { bypassIdleGuard?: boolean }): Promise<boolean> {
  if (!isNativePlatform()) return false;
  const targetId = state.pendingBundleId;
  if (!targetId) return false;
  if (!opts?.bypassIdleGuard && !isSafeToApplyUpdate()) {
    await queueCapgoUpdateForIdle(targetId);
    toast.info("Update will apply after your call, song, or message finishes.", {
      id: "flick-capgo-deferred",
    });
    return false;
  }
  try {
    emitState({ status: "preparing", friendlyHint: "Applying your update now..." });
    await CapacitorUpdater.set({ id: targetId });
    return true;
  } catch {
    emitState({
      status: "failed",
      friendlyHint: "Could not restart with the new version. Please try again.",
    });
    return false;
  }
}

export async function downloadCapgoUpdate(opts?: { silent?: boolean }): Promise<boolean> {
  if (!isNativePlatform() || isDownloading) return false;
  if (!latestCandidate?.url || !latestCandidate?.version) {
    return false;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    emitState({
      status: "failed",
      friendlyHint: "You're offline. Reconnect to download this update.",
    });
    return false;
  }

  // Deduplicate: do not re-download an already staged version
  if (
    state.pendingBundleId &&
    state.pendingVersion &&
    state.pendingVersion === latestCandidate.version
  ) {
    emitState({
      status: "ready",
      progress: 100,
      friendlyHint: "Ready to apply safely when you restart Flick.",
    });
    return true;
  }
  if (downloadedVersions.has(latestCandidate.version) && queuedBundleId) {
    emitState({ status: "ready", progress: 100 });
    return true;
  }

  isDownloading = true;
  clearRetryTimer();
  emitState({
    status: "downloading",
    progress: Math.max(2, state.progress),
    friendlyHint: "Downloading only changed files in the background.",
  });

  try {
    const bundle: BundleInfo = await CapacitorUpdater.download({
      url: latestCandidate.url,
      version: latestCandidate.version,
      checksum: latestCandidate.checksum,
      sessionKey: latestCandidate.sessionKey,
      manifest: latestCandidate.manifest,
    });

    downloadedBundleIds.add(bundle.id);
    if (bundle.version) downloadedVersions.add(bundle.version);

    emitState({
      status: "preparing",
      progress: 100,
      pendingBundleId: bundle.id,
      pendingVersion: bundle.version || latestCandidate.version,
      retryAttempt: 0,
      friendlyHint: "Verifying update package...",
    });

    if (state.autoUpdateEnabled) {
      await queueCapgoUpdateForIdle(bundle.id);
      if (!opts?.silent) {
        toast("Update ready", {
          id: "flick-capgo-ready",
          description: `Flick ${bundle.version || latestCandidate.version} applies safely when you switch away or restart.`,
          duration: 7000,
          action: {
            label: "Apply now",
            onClick: () => {
              void applyCapgoUpdateNow({ bypassIdleGuard: true });
            },
          },
        });
      }
    } else {
      emitState({
        status: "ready",
        progress: 100,
        pendingBundleId: bundle.id,
        pendingVersion: bundle.version || latestCandidate.version,
        friendlyHint: "Ready to apply whenever you tap Restart & Update.",
      });
    }
    return true;
  } catch {
    if (opts?.silent) {
      scheduleRetry("download");
    } else {
      emitState({
        status: "failed",
        friendlyHint: "The download didn't finish. Check your connection and try again.",
      });
    }
    return false;
  } finally {
    isDownloading = false;
  }
}

export async function checkCapgoUpdates(opts?: {
  silent?: boolean;
  autoDownload?: boolean;
}): Promise<CapgoUpdateState> {
  if (!isNativePlatform() || isChecking) return state;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    emitState({
      status: "failed",
      friendlyHint: "You're offline. Connect to the internet to check for updates.",
    });
    return state;
  }

  isChecking = true;
  const now = Date.now();
  writeStorage(PREF_LAST_CHECKED_AT_KEY, String(now));
  emitState({
    status: "checking",
    lastCheckedAt: now,
    friendlyHint: null,
    isBreakingNativeUpdate: false,
  });

  try {
    const latest = await CapacitorUpdater.getLatest();
    if (latest.kind === "up_to_date" || latest.error === "no_new_version_available") {
      latestCandidate = null;
      emitState({
        status: state.pendingBundleId ? "ready" : "up_to_date",
        latestVersion: latest.version || state.currentVersion || null,
        retryAttempt: 0,
        friendlyHint: state.pendingBundleId
          ? "A downloaded update is ready to apply."
          : "You're all caught up.",
      });
      return state;
    }

    if (latest.breaking || latest.major || latest.kind === "blocked") {
      latestCandidate = null;
      emitState({
        status: "native_required",
        latestVersion: latest.version || null,
        isBreakingNativeUpdate: true,
        releaseNoteComment: latest.comment || null,
        releaseNoteLink: latest.link || null,
        retryAttempt: 0,
        friendlyHint:
          "This release includes native Android improvements. Install the latest Flick APK below.",
      });
      return state;
    }

    if (latest.url && latest.version && latest.version !== state.currentVersion) {
      latestCandidate = latest;
      const alreadyPending = state.pendingVersion === latest.version && Boolean(state.pendingBundleId);
      emitState({
        status: alreadyPending ? "ready" : "available",
        latestVersion: latest.version,
        releaseNoteComment: latest.comment || null,
        releaseNoteLink: latest.link || null,
        retryAttempt: 0,
        friendlyHint: alreadyPending
          ? "Ready to apply safely next time you switch away or restart Flick."
          : "A compact live update is ready to download — no full APK reinstall needed.",
      });

      const shouldDownload = opts?.autoDownload ?? state.autoUpdateEnabled;
      if (shouldDownload && !alreadyPending && !isDownloading) {
        void downloadCapgoUpdate({ silent: opts?.silent });
      }
      return state;
    }

    latestCandidate = null;
    emitState({
      status: "up_to_date",
      latestVersion: latest.version || state.currentVersion || null,
      retryAttempt: 0,
      friendlyHint: "You're all caught up.",
    });
    return state;
  } catch {
    if (opts?.silent) {
      scheduleRetry("check");
    } else {
      emitState({
        status: "failed",
        friendlyHint: "Unable to check for updates right now. Please try again in a moment.",
      });
    }
    return state;
  } finally {
    isChecking = false;
  }
}

export function setCapgoAutoUpdateEnabled(enabled: boolean): void {
  writeStorage(PREF_AUTO_UPDATE_KEY, enabled ? "1" : "0");
  emitState({ autoUpdateEnabled: enabled });
  if (enabled && state.pendingBundleId && isNativePlatform()) {
    void queueCapgoUpdateForIdle(state.pendingBundleId);
  }
}

export async function switchCapgoChannel(channel: CapgoChannel): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!isNativePlatform()) {
    return {
      ok: false,
      message: "Release channels apply to the Flick Android app.",
    };
  }
  emitState({ channelSwitchPending: true });
  try {
    const res = await CapacitorUpdater.setChannel({
      channel,
      triggerAutoUpdate: state.autoUpdateEnabled,
    });
    if (res?.error) {
      emitState({ channelSwitchPending: false });
      return {
        ok: false,
        message: "This channel is restricted. Enable self-assignment for it in your Capgo dashboard.",
      };
    }
    writeStorage(PREF_LAST_CHANNEL_KEY, channel);
    emitState({
      channel,
      channelSwitchPending: false,
      friendlyHint: `Switched to ${channel} channel.`,
    });
    void checkCapgoUpdates({ silent: false, autoDownload: state.autoUpdateEnabled });
    return {
      ok: true,
      message: `Switched to the ${channel} release channel.`,
    };
  } catch {
    emitState({ channelSwitchPending: false });
    return {
      ok: false,
      message: "Could not switch release channel right now. Ensure self-assign is enabled in Capgo.",
    };
  }
}

export async function getAvailableCapgoChannels(): Promise<string[]> {
  if (!isNativePlatform()) return ["production"];
  try {
    const res = await CapacitorUpdater.listChannels();
    if (Array.isArray(res?.channels) && res.channels.length > 0) {
      return res.channels.map((c) => c.name);
    }
  } catch {
    /* ignore */
  }
  return ["production", "testing", "development"];
}

/**
 * Starts the Capgo live update listener & background lifecycle checks on native Android.
 * Safe to call multiple times — subsequent calls are no-ops returning a cleanup handle.
 */
export function initCapgoUpdater(): () => void {
  if (typeof window === "undefined" || !isNativePlatform()) return () => {};
  notifyCapgoAppReadyEarly();

  if (initialized) return () => {};
  initialized = true;

  void refreshCurrentMetadata();

  // Unified v8 non-deprecated listener
  void CapacitorUpdater.addListener("updaterEvent", (event) => {
    switch (event.type) {
      case "download": {
        const pct = Math.max(0, Math.min(100, Math.round(event.data.percent ?? 0)));
        emitState({
          status: "downloading",
          progress: pct,
          latestVersion: event.data.bundle?.version || state.latestVersion,
          friendlyHint: "Downloading only changed files in the background.",
        });
        break;
      }
      case "updateAvailable": {
        const ver = event.data.bundle?.version || state.latestVersion;
        if (ver && !downloadedVersions.has(ver)) {
          emitState({
            status: "available",
            latestVersion: ver,
            friendlyHint: "A compact live update is available.",
          });
        }
        break;
      }
      case "downloadComplete": {
        const bundle = event.data.bundle;
        if (bundle?.id) {
          downloadedBundleIds.add(bundle.id);
          if (bundle.version) downloadedVersions.add(bundle.version);
          emitState({
            status: "ready",
            progress: 100,
            pendingBundleId: bundle.id,
            pendingVersion: bundle.version || state.latestVersion,
            retryAttempt: 0,
            friendlyHint: "Ready to apply safely when you switch away or restart Flick.",
          });
          if (state.autoUpdateEnabled && isSafeToApplyUpdate()) {
            void queueCapgoUpdateForIdle(bundle.id);
          }
        }
        break;
      }
      case "noNeedUpdate": {
        if (!state.pendingBundleId) {
          emitState({
            status: "up_to_date",
            retryAttempt: 0,
            friendlyHint: "You're all caught up.",
          });
        }
        break;
      }
      case "updateCheckResult": {
        if (event.data.kind === "up_to_date" && !state.pendingBundleId) {
          emitState({ status: "up_to_date", retryAttempt: 0 });
        } else if (event.data.kind === "blocked") {
          emitState({
            status: "native_required",
            isBreakingNativeUpdate: true,
            friendlyHint:
              "A newer Flick APK is required for this release's native Android changes.",
          });
        }
        break;
      }
      case "downloadFailed": {
        scheduleRetry("download");
        break;
      }
      case "updateFailed": {
        emitState({
          status: "failed",
          pendingBundleId: null,
          pendingVersion: null,
          rollbackNotice:
            "The last update didn't start properly, so Flick safely restored the previous working version.",
          friendlyHint: "We kept your previous working version safe.",
        });
        break;
      }
      case "set": {
        const now = Date.now();
        writeStorage(PREF_LAST_SUCCESS_AT_KEY, String(now));
        if (event.data.bundle?.id) {
          writeStorage(PREF_LAST_BUNDLE_ID_KEY, event.data.bundle.id);
        }
        emitState({
          status: "installed",
          currentBundleId: event.data.bundle?.id || state.currentBundleId,
          currentVersion: event.data.bundle?.version || state.currentVersion,
          pendingBundleId: null,
          pendingVersion: null,
          lastSuccessfulUpdateAt: now,
          friendlyHint: "Flick is now running the latest live update.",
        });
        break;
      }
      case "channelPrivate": {
        emitState({
          channelSwitchPending: false,
          friendlyHint: "That release channel is restricted to authorized testers.",
        });
        break;
      }
      default:
        break;
    }
  })
    .then((handle) => {
      eventHandle = handle;
    })
    .catch(() => {
      /* ignore listener errors */
    });

  // Gentle background check after boot (native Capgo also runs its own foreground check)
  const bootTimer = window.setTimeout(() => {
    if (navigator.onLine && state.autoUpdateEnabled) {
      void checkCapgoUpdates({ silent: true, autoDownload: true });
    }
  }, 8000);

  periodicTimer = window.setInterval(() => {
    if (navigator.onLine && state.autoUpdateEnabled) {
      void checkCapgoUpdates({ silent: true, autoDownload: true });
    }
  }, PERIODIC_CHECK_INTERVAL_MS);

  // When the user leaves the app or network returns, safely queue pending updates or retry
  const onOnline = () => {
    if (state.retryAttempt > 0 && state.retryAttempt <= MAX_RETRY_ATTEMPTS) {
      emitState({ retryAttempt: 0 });
      void checkCapgoUpdates({ silent: true, autoDownload: state.autoUpdateEnabled });
    }
  };

  const onVisibilityOrPause = () => {
    if (
      document.visibilityState === "hidden" &&
      state.pendingBundleId &&
      state.autoUpdateEnabled &&
      isSafeToApplyUpdate()
    ) {
      void queueCapgoUpdateForIdle(state.pendingBundleId);
    }
  };

  const onResume = () => {
    void refreshCurrentMetadata();
  };

  window.addEventListener("online", onOnline);
  window.addEventListener("flick:system-pause", onVisibilityOrPause);
  window.addEventListener("flick:system-resume", onResume);
  document.addEventListener("visibilitychange", onVisibilityOrPause);

  return () => {
    window.clearTimeout(bootTimer);
    if (periodicTimer !== null) {
      window.clearInterval(periodicTimer);
      periodicTimer = null;
    }
    clearRetryTimer();
    window.removeEventListener("online", onOnline);
    window.removeEventListener("flick:system-pause", onVisibilityOrPause);
    window.removeEventListener("flick:system-resume", onResume);
    document.removeEventListener("visibilitychange", onVisibilityOrPause);
    if (eventHandle) {
      void eventHandle.remove().catch(() => undefined);
      eventHandle = null;
    }
    initialized = false;
  };
}
