import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { readAppPrefs, writeAppPrefs } from "@/lib/appPrefs";
import { apiUrl } from "@/lib/apiBase";

export type ConnectionState = "online" | "reconnecting" | "offline";

const PRESENCE_CHANNEL_NAME = "flick-global-presence";
const ACTIVE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes of recent activity = Online
const HEARTBEAT_INTERVAL_MS = 18_000;
const LEAVE_GRACE_MS = 35_000;

// In-memory state shared across the entire app
let onlineUserIds = new Set<string>();
const recentActivityMap = new Map<string, number>();
let presenceChannel: ReturnType<typeof supabase.channel> | null = null;
let currentTrackingUserId: string | null = null;
let heartbeatTimer: number | null = null;
let reconnectTimer: number | null = null;
let socketStatus: "IDLE" | "SUBSCRIBING" | "SUBSCRIBED" | "ERROR" = "IDLE";
let backendReachable = typeof navigator !== "undefined" ? navigator.onLine : true;
let connectionState: ConnectionState = backendReachable ? "online" : "offline";
let lastPongSentAt = 0;
let activeSubscribers = 0;
let channelGeneration = 0;
let lifecycleListenersBound = false;
let cleanupLifecycleListeners: (() => void) | null = null;
const initializedChannels = new WeakSet<object>();

function computeConnectionState(): ConnectionState {
  if (typeof navigator !== "undefined" && !navigator.onLine) return "offline";
  if (!backendReachable && socketStatus !== "SUBSCRIBED") return "offline";
  if (socketStatus === "SUBSCRIBED" || backendReachable) return "online";
  return "reconnecting";
}

function broadcastPresenceUpdate() {
  connectionState = computeConnectionState();
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("flick:presence-update", {
      detail: {
        onlineIds: Array.from(onlineUserIds),
        recentActivity: Object.fromEntries(recentActivityMap.entries()),
        connectionState,
        socketStatus,
        backendReachable,
      },
    })
  );
}

/**
 * Ping the backend presence API to verify real Internet reachability AND
 * synchronize server-side online roster across active app sessions.
 */
async function sendBackendHeartbeat(userId: string | null, active = true): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    backendReachable = false;
    broadcastPresenceUpdate();
    return false;
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(apiUrl("/api/presence/heartbeat"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify({
        userId: userId && isOnlinePrivacyEnabled() ? userId : undefined,
        route: window.location.pathname,
        visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
        active: active && isOnlinePrivacyEnabled(),
      }),
    });
    if (!res.ok) {
      // Endpoint unavailable (e.g. pure static host / Capacitor APK) — rely on Realtime socket
      if (res.status === 404 || res.status === 405) {
        backendReachable = navigator.onLine;
      }
      return backendReachable;
    }
    const data = (await res.json()) as { ok?: boolean; onlineUserIds?: string[] };
    backendReachable = Boolean(data?.ok !== false);
    const now = Date.now();
    if (Array.isArray(data?.onlineUserIds)) {
      for (const uid of data.onlineUserIds) {
        if (typeof uid === "string" && uid) {
          onlineUserIds.add(uid);
          recentActivityMap.set(uid, now);
        }
      }
    }
    if (userId && active && isOnlinePrivacyEnabled()) {
      onlineUserIds.add(userId);
      recentActivityMap.set(userId, now);
    }
    broadcastPresenceUpdate();
    return true;
  } catch {
    // Fallback probe to Supabase URL or keep true if socket is connected
    if (socketStatus === "SUBSCRIBED") {
      backendReachable = true;
    } else if (typeof navigator !== "undefined" && !navigator.onLine) {
      backendReachable = false;
    }
    broadcastPresenceUpdate();
    return backendReachable;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Register that a given user performed a real-time action (sent a message, navigated, is typing, etc.).
 * Immediately marks them Online across the entire client.
 */
export function recordUserActivity(userId: string | null | undefined) {
  if (!userId) return;
  if (userId === currentTrackingUserId && !isOnlinePrivacyEnabled()) return;
  const now = Date.now();
  recentActivityMap.set(userId, now);
  onlineUserIds.add(userId);
  broadcastPresenceUpdate();
}

const ONLINE_PRIVACY_KEY = "flick:privacy_show_online";

export function isOnlinePrivacyEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = localStorage.getItem(ONLINE_PRIVACY_KEY);
    if (val === "false") return false;
    return readAppPrefs().showActivityStatus !== false;
  } catch {
    return true;
  }
}

export function setOnlinePrivacyEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(ONLINE_PRIVACY_KEY, String(enabled));
    const current = readAppPrefs();
    if (current.showActivityStatus !== enabled) {
      writeAppPrefs({ ...current, showActivityStatus: enabled });
    }
    if (currentTrackingUserId) {
      if (enabled) {
        recordUserActivity(currentTrackingUserId);
        void sendBackendHeartbeat(currentTrackingUserId, true);
        void presenceChannel
          ?.track({
            user_id: currentTrackingUserId,
            online_at: Date.now(),
            in_app: true,
            route: typeof window !== "undefined" ? window.location.pathname : "/",
          })
          .catch(() => {});
      } else {
        onlineUserIds.delete(currentTrackingUserId);
        recentActivityMap.delete(currentTrackingUserId);
        void sendBackendHeartbeat(currentTrackingUserId, false);
        void presenceChannel?.untrack().catch(() => {});
      }
    }
    broadcastPresenceUpdate();
  } catch {}
}

/**
 * Checks whether a given user is currently online in realtime.
 * Validates internet connectivity + active app session across the entire app (not just chats).
 */
export function checkIsOnline(uid: string | null | undefined): boolean {
  if (!uid) return false;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return false;
  }
  if (uid === currentTrackingUserId) {
    if (!isOnlinePrivacyEnabled()) return false;
    return computeConnectionState() === "online";
  }
  if (onlineUserIds.has(uid)) return true;
  const lastActive = recentActivityMap.get(uid);
  if (lastActive && Date.now() - lastActive < ACTIVE_THRESHOLD_MS) {
    return true;
  }
  return false;
}

export function getConnectionState(): ConnectionState {
  return computeConnectionState();
}

/**
 * Initialize app-wide presence tracking for the authenticated user.
 * Joins the global presence channel, runs bidirectional ping/pong handshake,
 * and sends periodic backend internet heartbeats. Safe to call multiple times (idempotent).
 */
export function initPresenceTracking(userId: string) {
  if (!userId) return () => {};

  const isSameUser = currentTrackingUserId === userId;
  activeSubscribers += 1;
  currentTrackingUserId = userId;
  recordUserActivity(userId);

  const trackSelf = async (ch: ReturnType<typeof supabase.channel> | null = presenceChannel) => {
    try {
      if (!isOnlinePrivacyEnabled()) {
        onlineUserIds.delete(userId);
        recentActivityMap.delete(userId);
        await ch?.untrack().catch(() => {});
        await sendBackendHeartbeat(userId, false);
        broadcastPresenceUpdate();
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        backendReachable = false;
        broadcastPresenceUpdate();
        return;
      }
      recordUserActivity(userId);
      if (ch && ch.state === "joined") {
        await ch.track({
          user_id: userId,
          online_at: Date.now(),
          in_app: true,
          route: typeof window !== "undefined" ? window.location.pathname : "/",
        });
      }
    } catch {}
  };

  const emitPing = (
    ch: ReturnType<typeof supabase.channel> | null,
    event: "presence-ping" | "presence-pong",
  ) => {
    if (!ch || !isOnlinePrivacyEnabled()) return;
    if (ch.state !== "joined" && socketStatus !== "SUBSCRIBED") return;
    void ch
      .send({
        type: "broadcast",
        event,
        payload: { userId, at: Date.now() },
      })
      .catch(() => {});
  };

  const syncState = (ch: ReturnType<typeof supabase.channel> | null = presenceChannel) => {
    if (!ch) return;
    try {
      const state = ch.presenceState<{ user_id?: string; online_at?: number }>();
      const nextSet = new Set<string>();
      const now = Date.now();

      Object.keys(state).forEach((key) => {
        nextSet.add(key);
        recentActivityMap.set(key, Math.max(recentActivityMap.get(key) || 0, now));
        const presences = state[key];
        if (Array.isArray(presences)) {
          presences.forEach((p) => {
            if (p.user_id) {
              nextSet.add(p.user_id);
              recentActivityMap.set(p.user_id, Math.max(recentActivityMap.get(p.user_id) || 0, p.online_at || now));
            }
          });
        }
      });

      // Retain users with recent activity within the active threshold (prevents flapping)
      recentActivityMap.forEach((timestamp, uid) => {
        if (now - timestamp < ACTIVE_THRESHOLD_MS) {
          nextSet.add(uid);
        } else {
          recentActivityMap.delete(uid);
        }
      });

      // Always keep self online when connected & privacy allows
      if (isOnlinePrivacyEnabled() && (typeof navigator === "undefined" || navigator.onLine)) {
        nextSet.add(userId);
        recentActivityMap.set(userId, now);
      }

      onlineUserIds = nextSet;
      broadcastPresenceUpdate();
    } catch {}
  };

  const connectChannel = async (gen: number, forceReset = false) => {
    if (gen !== channelGeneration || currentTrackingUserId !== userId) return;

    // Look for any existing channel with the same global presence topic
    const topic = `realtime:${PRESENCE_CHANNEL_NAME}`;
    const existingList = supabase.getChannels().filter((c) => c.topic === topic);

    if (forceReset && existingList.length > 0) {
      for (const old of existingList) {
        try {
          await old.untrack().catch(() => {});
          await supabase.removeChannel(old);
        } catch {}
      }
      presenceChannel = null;
      if (gen !== channelGeneration || currentTrackingUserId !== userId) return;
    }

    // Re-check after optional async cleanup
    const liveExisting = supabase.getChannels().find((c) => c.topic === topic);
    if (
      liveExisting &&
      (liveExisting.state === "joined" || liveExisting.state === "joining" || initializedChannels.has(liveExisting))
    ) {
      presenceChannel = liveExisting;
      if (liveExisting.state === "joined") {
        socketStatus = "SUBSCRIBED";
        backendReachable = true;
        await trackSelf(liveExisting);
        emitPing(liveExisting, "presence-ping");
        syncState(liveExisting);
      } else {
        socketStatus = "SUBSCRIBING";
      }
      broadcastPresenceUpdate();
      return;
    }

    socketStatus = "SUBSCRIBING";
    broadcastPresenceUpdate();

    const ch = supabase.channel(PRESENCE_CHANNEL_NAME, {
      config: {
        presence: { key: userId },
        broadcast: { self: false },
      },
    });

    // Hard safety guard: never attach presence listeners if supabase-js returned an already-subscribed channel
    const alreadySubscribed =
      ch.state === "joined" || ch.state === "joining" || initializedChannels.has(ch);

    if (!alreadySubscribed) {
      initializedChannels.add(ch);

      ch.on("presence", { event: "sync" }, () => syncState(ch));

      ch.on("presence", { event: "join" }, ({ key, newPresences }) => {
        const now = Date.now();
        onlineUserIds.add(key);
        recentActivityMap.set(key, now);
        if (Array.isArray(newPresences)) {
          newPresences.forEach((p: Record<string, unknown>) => {
            if (typeof p?.user_id === "string") {
              onlineUserIds.add(p.user_id);
              recentActivityMap.set(p.user_id, typeof p.online_at === "number" ? p.online_at : now);
            }
          });
        }
        broadcastPresenceUpdate();
      });

      ch.on("presence", { event: "leave" }, ({ key }) => {
        if (
          key === userId &&
          isOnlinePrivacyEnabled() &&
          (typeof navigator === "undefined" || navigator.onLine)
        ) {
          return;
        }
        const last = recentActivityMap.get(key) || 0;
        if (Date.now() - last > LEAVE_GRACE_MS) {
          onlineUserIds.delete(key);
          broadcastPresenceUpdate();
        }
      });

      // Bidirectional handshake: when someone joins and pings, everyone currently online pongs back immediately!
      ch.on("broadcast", { event: "presence-ping" }, (payload) => {
        const sender = (payload.payload as { userId?: string })?.userId;
        if (sender && sender !== userId) {
          recordUserActivity(sender);
          const now = Date.now();
          if (now - lastPongSentAt > 3000) {
            lastPongSentAt = now;
            emitPing(ch, "presence-pong");
          }
        }
      });

      ch.on("broadcast", { event: "presence-pong" }, (payload) => {
        const sender = (payload.payload as { userId?: string })?.userId;
        if (sender && sender !== userId) {
          recordUserActivity(sender);
        }
      });

      presenceChannel = ch;

      ch.subscribe(async (status) => {
        if (gen !== channelGeneration || presenceChannel !== ch) return;
        if (status === "SUBSCRIBED") {
          socketStatus = "SUBSCRIBED";
          backendReachable = true;
          await trackSelf(ch);
          emitPing(ch, "presence-ping");
          void sendBackendHeartbeat(userId, true);
          syncState(ch);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          socketStatus = "ERROR";
          broadcastPresenceUpdate();
          // Auto-retry reconnect after brief backoff by cleanly removing old channel first
          if (reconnectTimer) clearTimeout(reconnectTimer);
          if (typeof navigator === "undefined" || navigator.onLine) {
            reconnectTimer = window.setTimeout(() => {
              if (currentTrackingUserId === userId && activeSubscribers > 0) {
                void sendBackendHeartbeat(userId, true);
                const nextGen = ++channelGeneration;
                void connectChannel(nextGen, true);
              }
            }, 5000);
          }
        }
      });
    } else {
      presenceChannel = ch;
      if (ch.state === "joined") {
        socketStatus = "SUBSCRIBED";
        backendReachable = true;
        await trackSelf(ch);
        emitPing(ch, "presence-ping");
        syncState(ch);
      }
    }
  };

  // Start or reuse global presence channel
  if (!isSameUser || !presenceChannel || socketStatus === "ERROR") {
    const gen = ++channelGeneration;
    void connectChannel(gen, !isSameUser || socketStatus === "ERROR");
  } else {
    void trackSelf(presenceChannel);
    emitPing(presenceChannel, "presence-ping");
  }

  // Immediate backend internet heartbeat on launch
  void sendBackendHeartbeat(userId, true);

  // Bind global lifecycle listeners & heartbeat timer strictly once while subscribers exist
  if (!lifecycleListenersBound) {
    lifecycleListenersBound = true;

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = window.setInterval(() => {
      const uid = currentTrackingUserId;
      if (!uid) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        backendReachable = false;
        broadcastPresenceUpdate();
        return;
      }
      void sendBackendHeartbeat(uid, true);
      if (socketStatus === "SUBSCRIBED") {
        void trackSelf(presenceChannel);
      }
    }, HEARTBEAT_INTERVAL_MS);

    const onWake = () => {
      const uid = currentTrackingUserId;
      if (!uid) return;
      if (typeof navigator !== "undefined" && navigator.onLine) {
        backendReachable = true;
        void trackSelf(presenceChannel);
        void sendBackendHeartbeat(uid, true);
        emitPing(presenceChannel, "presence-ping");
        syncState(presenceChannel);
      } else {
        backendReachable = false;
        broadcastPresenceUpdate();
      }
    };

    const onOffline = () => {
      backendReachable = false;
      broadcastPresenceUpdate();
    };

    const onPageHide = () => {
      const uid = currentTrackingUserId;
      if (uid && navigator.sendBeacon && isOnlinePrivacyEnabled()) {
        try {
          const blob = new Blob(
            [JSON.stringify({ userId: uid, active: false })],
            { type: "application/json" }
          );
          navigator.sendBeacon(apiUrl("/api/presence/heartbeat"), blob);
        } catch {}
      }
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === ONLINE_PRIVACY_KEY || e.key === "flick:app-prefs") {
        void trackSelf(presenceChannel);
      }
    };

    const onPrefsSync = () => {
      void trackSelf(presenceChannel);
    };

    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("offline", onOffline);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("flick:system-resume", onWake);
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("storage", onStorageSync);
    window.addEventListener("flick:app-prefs-changed", onPrefsSync);

    cleanupLifecycleListeners = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("flick:system-resume", onWake);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("storage", onStorageSync);
      window.removeEventListener("flick:app-prefs-changed", onPrefsSync);
      lifecycleListenersBound = false;
      cleanupLifecycleListeners = null;
    };
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSubscribers = Math.max(0, activeSubscribers - 1);

    if (activeSubscribers === 0) {
      cleanupLifecycleListeners?.();
      const uid = currentTrackingUserId;
      const chToRemove = presenceChannel;
      channelGeneration += 1;
      presenceChannel = null;
      currentTrackingUserId = null;
      socketStatus = "IDLE";
      if (uid) {
        void sendBackendHeartbeat(uid, false);
      }
      if (chToRemove) {
        void chToRemove.untrack().catch(() => {});
        void supabase.removeChannel(chToRemove);
      }
    }
  };
}

/**
 * React hook to read online users and real-time internet/backend connectivity state.
 */
export function useOnlinePresence() {
  const [onlineSet, setOnlineSet] = useState<Set<string>>(() => new Set(onlineUserIds));
  const [connState, setConnState] = useState<ConnectionState>(() => computeConnectionState());
  const [, setTick] = useState(0);

  useEffect(() => {
    setOnlineSet(new Set(onlineUserIds));
    setConnState(computeConnectionState());

    const handler = (e: Event) => {
      const detail = (
        e as CustomEvent<{
          onlineIds?: string[];
          connectionState?: ConnectionState;
        }>
      ).detail;
      if (detail?.onlineIds) {
        setOnlineSet(new Set(detail.onlineIds));
      }
      if (detail?.connectionState) {
        setConnState(detail.connectionState);
      } else {
        setConnState(computeConnectionState());
      }
    };

    window.addEventListener("flick:presence-update", handler);
    const ticker = window.setInterval(() => {
      setTick((t) => t + 1);
      setOnlineSet(new Set(onlineUserIds));
      setConnState(computeConnectionState());
    }, 5000);

    return () => {
      window.removeEventListener("flick:presence-update", handler);
      window.clearInterval(ticker);
    };
  }, []);

  const isUserOnline = (uid?: string | null): boolean => {
    return checkIsOnline(uid);
  };

  return {
    onlineUserIds: onlineSet,
    isUserOnline,
    connectionState: connState,
    isConnected: connState === "online",
    onlineCount: onlineSet.size,
  };
}
