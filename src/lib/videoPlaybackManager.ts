/**
 * Central feed video controller (X-style):
 * - Auto-plays ONLY the single most visible video in the viewport (>= 45% visible).
 * - Automatically pauses every other video scrolled out of view.
 * - Enforces a single active audio source so video sounds never clash.
 * - Pauses active playback when the browser tab becomes hidden.
 */

type VideoEntry = {
  id: string;
  el: HTMLVideoElement;
  ratio: number;
  manuallyPaused: boolean;
  onSync?: (state: { playing: boolean; muted: boolean }) => void;
};

const entries = new Map<string, VideoEntry>();
let activeId: string | null = null;
let globalMuted = true;
let visibilityBound = false;

const AUTOPLAY_MIN_RATIO = 0.45;
const muteListeners = new Set<(muted: boolean) => void>();

function notifyMuteListeners() {
  muteListeners.forEach((fn) => {
    try {
      fn(globalMuted);
    } catch {
      // ignore listener errors
    }
  });
}

function pauseEntry(entry: VideoEntry) {
  if (!entry.el.paused) {
    try {
      entry.el.pause();
    } catch {
      // ignore
    }
  }
  entry.el.muted = true;
  entry.onSync?.({ playing: false, muted: true });
}

function playEntry(entry: VideoEntry, mutedOverride?: boolean) {
  const shouldMute = mutedOverride ?? globalMuted;
  entry.el.muted = shouldMute;
  const playPromise = entry.el.play();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise
      .then(() => {
        entry.onSync?.({ playing: !entry.el.paused, muted: entry.el.muted });
      })
      .catch(() => {
        // Browser blocked unmuted autoplay — retry muted cleanly
        if (!entry.el.muted) {
          entry.el.muted = true;
          globalMuted = true;
          notifyMuteListeners();
          entry.el.play().catch(() => {});
          entry.onSync?.({ playing: !entry.el.paused, muted: true });
        } else {
          entry.onSync?.({ playing: false, muted: true });
        }
      });
  } else {
    entry.onSync?.({ playing: !entry.el.paused, muted: entry.el.muted });
  }
}

function pickBestVisible() {
  if (typeof document !== "undefined" && document.hidden) {
    entries.forEach((e) => pauseEntry(e));
    activeId = null;
    return;
  }

  let best: VideoEntry | null = null;
  for (const entry of entries.values()) {
    if (!entry.el.isConnected) continue;
    if (entry.ratio < AUTOPLAY_MIN_RATIO) continue;
    if (entry.manuallyPaused) continue;
    if (!best || entry.ratio > best.ratio) {
      best = entry;
    }
  }

  // If the current active video is still sufficiently visible and not manually paused,
  // avoid flickering unless another video is significantly more visible.
  if (activeId && entries.has(activeId)) {
    const current = entries.get(activeId)!;
    if (
      current.el.isConnected &&
      !current.manuallyPaused &&
      current.ratio >= AUTOPLAY_MIN_RATIO &&
      best &&
      best.id !== current.id &&
      best.ratio - current.ratio < 0.12
    ) {
      best = current;
    }
  }

  const nextActiveId = best ? best.id : null;

  entries.forEach((entry) => {
    if (entry.id !== nextActiveId) {
      pauseEntry(entry);
    }
  });

  if (best) {
    activeId = best.id;
    if (best.el.paused || best.el.muted !== globalMuted) {
      playEntry(best, globalMuted);
    } else {
      best.onSync?.({ playing: true, muted: best.el.muted });
    }
  } else {
    activeId = null;
  }
}

function bindDocumentVisibility() {
  if (visibilityBound || typeof document === "undefined") return;
  visibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      entries.forEach((entry) => pauseEntry(entry));
      activeId = null;
    } else {
      pickBestVisible();
    }
  });
}

export const videoPlaybackManager = {
  register(
    id: string,
    el: HTMLVideoElement,
    onSync?: (state: { playing: boolean; muted: boolean }) => void
  ) {
    bindDocumentVisibility();
    entries.set(id, { id, el, ratio: 0, manuallyPaused: false, onSync });
    el.muted = true;
  },

  unregister(id: string) {
    const entry = entries.get(id);
    if (entry) {
      try {
        entry.el.pause();
      } catch {
        // ignore
      }
      entries.delete(id);
    }
    if (activeId === id) {
      activeId = null;
      pickBestVisible();
    }
  },

  reportVisibility(id: string, ratio: number) {
    const entry = entries.get(id);
    if (!entry) return;
    entry.ratio = ratio;
    // Reset manual pause once user completely scrolls away so coming back feels natural
    if (ratio < 0.1) {
      entry.manuallyPaused = false;
    }
    pickBestVisible();
  },

  togglePlay(id: string) {
    const entry = entries.get(id);
    if (!entry) return;
    if (entry.el.paused) {
      entry.manuallyPaused = false;
      entries.forEach((other) => {
        if (other.id !== id) pauseEntry(other);
      });
      activeId = id;
      playEntry(entry, globalMuted);
    } else {
      entry.manuallyPaused = true;
      pauseEntry(entry);
      if (activeId === id) activeId = null;
    }
  },

  toggleMute(id: string) {
    const entry = entries.get(id);
    const nextMuted = !globalMuted;
    globalMuted = nextMuted;
    notifyMuteListeners();

    if (!entry) return nextMuted;

    // Immediately mute/pause every other video so sounds never clash
    entries.forEach((other) => {
      if (other.id !== id) {
        pauseEntry(other);
      }
    });

    activeId = id;
    entry.manuallyPaused = false;
    entry.el.muted = nextMuted;
    if (entry.el.paused) {
      playEntry(entry, nextMuted);
    } else {
      entry.onSync?.({ playing: true, muted: nextMuted });
    }
    return nextMuted;
  },

  pauseAll() {
    entries.forEach((entry) => pauseEntry(entry));
    activeId = null;
  },

  getGlobalMuted() {
    return globalMuted;
  },

  subscribeMute(listener: (muted: boolean) => void) {
    muteListeners.add(listener);
    return () => {
      muteListeners.delete(listener);
    };
  },
};
