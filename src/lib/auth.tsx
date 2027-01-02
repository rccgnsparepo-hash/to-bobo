import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "@/integrations/supabase/client";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
  removePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";
import { cleanupBackgroundOnLogout } from "@/lib/background/backgroundManager";

export type Profile = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  created_at?: string;
  is_verified?: boolean;
};

type AuthCtx = {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  isOffline: boolean;
  sessionExpired: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const OFFLINE_SESSION_KEY = "flick:offline_auth_session";
const OFFLINE_PROFILE_KEY = "flick:offline_auth_profile";
const MANUAL_SIGNOUT_KEY = "flick:manual_signout";

function isDefinitiveAuthRejection(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: number; message?: string; name?: string; code?: string };
  const status = typeof e.status === "number" ? e.status : 0;
  const msg = `${e.name ?? ""} ${e.code ?? ""} ${e.message ?? ""}`.toLowerCase();
  if (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("timeout") ||
    msg.includes("aborted")
  ) {
    return false;
  }
  if (status === 400 || status === 401 || status === 403) return true;
  return /invalid refresh token|refresh token not found|already used|token is expired|jwt expired|invalid jwt|bad_jwt|session_not_found|user_not_found|revoked|invalid claim|signature is invalid|authsessionmissingerror/.test(
    msg
  );
}

function getCachedOfflineSession(): Session | null {
  try {
    const raw = readPersistentAuthItem(OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (parsed && parsed.user && parsed.user.id) {
      return parsed;
    }
  } catch {}
  return null;
}

function getCachedOfflineProfile(): Profile | null {
  try {
    const raw = readPersistentAuthItem(OFFLINE_PROFILE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Profile;
  } catch {}
  return null;
}

function saveCachedOfflineSession(s: Session | null) {
  try {
    if (s && s.user) {
      writePersistentAuthItem(OFFLINE_SESSION_KEY, JSON.stringify(s));
    } else {
      removePersistentAuthItem(OFFLINE_SESSION_KEY);
    }
  } catch {}
}

function saveCachedOfflineProfile(p: Profile | null) {
  try {
    if (p && p.id) {
      writePersistentAuthItem(OFFLINE_PROFILE_KEY, JSON.stringify(p));
    } else {
      removePersistentAuthItem(OFFLINE_PROFILE_KEY);
    }
  } catch {}
}

function emitAuthReady(s: Session | null) {
  if (typeof window === "undefined" || !s?.user?.id || !s.access_token) return;
  try {
    const bridge = (window as unknown as {
      FlickAndroid?: { syncAuthBridge?: (url: string, key: string, token: string, uid: string) => void };
    }).FlickAndroid;
    bridge?.syncAuthBridge?.(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, s.access_token, s.user.id);
  } catch {}
  window.dispatchEvent(
    new CustomEvent("flick:auth-ready", {
      detail: { userId: s.user.id, accessToken: s.access_token },
    })
  );
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Initialize synchronously with cached/native-backed credentials so cold start is instant
  const [session, setSession] = useState<Session | null>(getCachedOfflineSession);
  const [profile, setProfile] = useState<Profile | null>(getCachedOfflineProfile);
  const [loading, setLoading] = useState(() => !getCachedOfflineSession());
  const [sessionExpired, setSessionExpired] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );

  const loadProfile = async (uid: string) => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", uid)
        .maybeSingle();

      if (!error && data) {
        const prof = data as Profile;
        setProfile(prof);
        saveCachedOfflineProfile(prof);
        return;
      }
    } catch {
      // Offline fallback
    }

    const cached = getCachedOfflineProfile();
    if (cached && cached.id === uid) {
      setProfile(cached);
    }
  };

  useEffect(() => {
    let recoveringSession = false;
    let rejectedToken = false;
    let unmounted = false;
    let activeRefreshPromise: Promise<{ session: Session | null; error: unknown }> | null = null;

    const refreshSessionSafely = async (
      refreshToken: string
    ): Promise<{ session: Session | null; error: unknown }> => {
      if (activeRefreshPromise) return activeRefreshPromise;
      activeRefreshPromise = (async () => {
        try {
          // Always re-read storage first in case a reload or concurrent tab just rotated tokens
          const latestStored = getCachedOfflineSession();
          const tokenToUse =
            latestStored?.refresh_token && latestStored.refresh_token !== refreshToken
              ? latestStored.refresh_token
              : refreshToken;
          const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession({
            refresh_token: tokenToUse,
          });
          if (!refreshErr && refreshed?.session?.user) {
            return { session: refreshed.session, error: null };
          }
          // If the token was just rotated by another context, accept the fresh stored session if valid
          const errMsg =
            refreshErr && typeof refreshErr === "object"
              ? String((refreshErr as { message?: string }).message ?? "").toLowerCase()
              : "";
          if (errMsg.includes("already used")) {
            const { data: cur } = await supabase.auth.getSession();
            if (cur?.session?.user) {
              return { session: cur.session, error: null };
            }
            const reread = getCachedOfflineSession();
            if (reread?.refresh_token && reread.refresh_token !== tokenToUse) {
              const retry = await supabase.auth.refreshSession({
                refresh_token: reread.refresh_token,
              });
              if (!retry.error && retry.data?.session?.user) {
                return { session: retry.data.session, error: null };
              }
            }
          }
          return { session: null, error: refreshErr ?? null };
        } catch (err) {
          return { session: null, error: err };
        } finally {
          activeRefreshPromise = null;
        }
      })();
      return activeRefreshPromise;
    };

    const handleExpiredSession = () => {
      if (rejectedToken || unmounted) return;
      rejectedToken = true;
      setSessionExpired(true);
      saveCachedOfflineSession(null);
      saveCachedOfflineProfile(null);
      setSession(null);
      setProfile(null);
      setLoading(false);
      void supabase.auth.signOut({ scope: "local" }).catch(() => {});
    };

    const verifyLiveSession = async (candidate: Session) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      try {
        const { error } = await supabase.auth.getUser(candidate.access_token);
        if (!error) return;
        if (!isDefinitiveAuthRejection(error)) return;
        // Access token rejected — try one serialized refresh before declaring the session dead
        if (candidate.refresh_token) {
          const { session: refreshedSession, error: refreshErr } = await refreshSessionSafely(
            candidate.refresh_token
          );
          if (refreshedSession?.user && !unmounted) {
            rejectedToken = false;
            setSessionExpired(false);
            setSession(refreshedSession);
            saveCachedOfflineSession(refreshedSession);
            emitAuthReady(refreshedSession);
            void loadProfile(refreshedSession.user.id);
            return;
          }
          if (refreshErr && !isDefinitiveAuthRejection(refreshErr)) return;
        }
        handleExpiredSession();
      } catch {
        // Transient network hiccup — keep cached session intact
      }
    };

    const tryRestoreCachedSession = async () => {
      if (recoveringSession || rejectedToken || unmounted) return;
      const cached = getCachedOfflineSession();
      if (!cached) return;
      if (!cached.refresh_token) {
        if (typeof navigator !== "undefined" && navigator.onLine) {
          handleExpiredSession();
        }
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setSession(cached);
        const cachedP = getCachedOfflineProfile();
        if (cachedP) setProfile(cachedP);
        return;
      }

      recoveringSession = true;
      let sawDefinitiveRejection = false;
      try {
        const nowSec = Math.floor(Date.now() / 1000);
        const tokenExpired =
          !cached.access_token || !cached.expires_at || cached.expires_at <= nowSec + 60;

        let liveSession: Session | null = null;
        if (!tokenExpired) {
          const { data, error } = await supabase.auth.setSession({
            access_token: cached.access_token,
            refresh_token: cached.refresh_token,
          });
          if (!error && data?.session?.user) {
            liveSession = data.session;
          } else if (isDefinitiveAuthRejection(error)) {
            sawDefinitiveRejection = true;
          }
        }

        if (!liveSession) {
          const { session: refreshedSession, error: refreshErr } = await refreshSessionSafely(
            cached.refresh_token
          );
          if (refreshedSession?.user) {
            liveSession = refreshedSession;
          } else if (isDefinitiveAuthRejection(refreshErr)) {
            sawDefinitiveRejection = true;
          }
        }

        if (liveSession && !unmounted) {
          rejectedToken = false;
          setSessionExpired(false);
          setSession(liveSession);
          saveCachedOfflineSession(liveSession);
          emitAuthReady(liveSession);
          void loadProfile(liveSession.user.id);
        } else if (sawDefinitiveRejection && navigator.onLine) {
          // Server explicitly rejected both access & refresh tokens while online.
          // Clearing the zombie session lets Protected route cleanly to /auth?reason=expired
          // instead of trapping the user on an empty 0-flicks screen.
          handleExpiredSession();
        }
      } catch {
        // Keep cached session active on transient network errors
      } finally {
        recoveringSession = false;
      }
    };

    const handleOnline = () => {
      setIsOffline(false);
      supabase.auth.startAutoRefresh();
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) {
          rejectedToken = false;
          setSessionExpired(false);
          setSession(data.session);
          saveCachedOfflineSession(data.session);
          emitAuthReady(data.session);
          void verifyLiveSession(data.session);
        } else if (!rejectedToken) {
          void tryRestoreCachedSession();
        }
      });
    };
    const handleOffline = () => setIsOffline(true);
    const handleResume = () => {
      supabase.auth.startAutoRefresh();
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) {
          rejectedToken = false;
          setSessionExpired(false);
          setSession(data.session);
          saveCachedOfflineSession(data.session);
          emitAuthReady(data.session);
        } else if (!rejectedToken && readPersistentAuthItem(MANUAL_SIGNOUT_KEY) !== "1") {
          void tryRestoreCachedSession();
        }
      });
    };
    const handlePause = () => {
      supabase.auth.stopAutoRefresh();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") handleResume();
      else handlePause();
    };

    supabase.auth.startAutoRefresh();
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("flick:system-resume", handleResume);
    window.addEventListener("flick:system-pause", handlePause);
    document.addEventListener("visibilitychange", handleVisibility);

    // 1. Listen for Supabase auth state changes (never call auth methods synchronously inside callback)
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (s?.user) {
        rejectedToken = false;
        removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
        setSessionExpired(false);
        setSession(s);
        saveCachedOfflineSession(s);
        emitAuthReady(s);
        window.setTimeout(() => void loadProfile(s.user.id), 0);
      } else if (event === "SIGNED_OUT") {
        const manualSignout =
          readPersistentAuthItem(MANUAL_SIGNOUT_KEY) === "1" ||
          sessionStorage.getItem(MANUAL_SIGNOUT_KEY) === "1";
        if (manualSignout) {
          removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
          sessionStorage.removeItem(MANUAL_SIGNOUT_KEY);
          setSessionExpired(false);
          setSession(null);
          setProfile(null);
          saveCachedOfflineSession(null);
          saveCachedOfflineProfile(null);
        } else if (!rejectedToken) {
          window.setTimeout(() => void tryRestoreCachedSession(), 0);
        }
      }
    });

    // 2. Fetch & verify session on app boot
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (data.session) {
          rejectedToken = false;
          removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
          setSessionExpired(false);
          setSession(data.session);
          saveCachedOfflineSession(data.session);
          emitAuthReady(data.session);
          if (data.session.user) {
            void loadProfile(data.session.user.id);
          }
          void verifyLiveSession(data.session);
        } else if (readPersistentAuthItem(MANUAL_SIGNOUT_KEY) !== "1") {
          void tryRestoreCachedSession();
        }
      })
      .catch(() => {
        void tryRestoreCachedSession();
      })
      .finally(() => {
        if (!unmounted) setLoading(false);
      });

    return () => {
      unmounted = true;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("flick:system-resume", handleResume);
      window.removeEventListener("flick:system-pause", handlePause);
      document.removeEventListener("visibilitychange", handleVisibility);
      sub.subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    try {
      writePersistentAuthItem(MANUAL_SIGNOUT_KEY, "1");
      sessionStorage.setItem(MANUAL_SIGNOUT_KEY, "1");
      await cleanupBackgroundOnLogout();
      try {
        const bridge = (window as unknown as { FlickAndroid?: { clearAuthBridge?: () => void } }).FlickAndroid;
        bridge?.clearAuthBridge?.();
      } catch {}
      saveCachedOfflineSession(null);
      saveCachedOfflineProfile(null);
      setSessionExpired(false);
      setSession(null);
      setProfile(null);
      await supabase.auth.signOut();
    } catch {
      // Ignored
    } finally {
      window.location.replace("/auth");
    }
  };

  const refreshProfile = async () => {
    if (session?.user) {
      await loadProfile(session.user.id);
    }
  };

  return (
    <Ctx.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        loading,
        isOffline,
        sessionExpired,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
