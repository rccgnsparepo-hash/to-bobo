import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
  removePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";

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
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const OFFLINE_SESSION_KEY = "flick:offline_auth_session";
const OFFLINE_PROFILE_KEY = "flick:offline_auth_profile";
const MANUAL_SIGNOUT_KEY = "flick:manual_signout";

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

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Initialize synchronously with cached/native-backed credentials so cold start is never signed out
  const [session, setSession] = useState<Session | null>(getCachedOfflineSession);
  const [profile, setProfile] = useState<Profile | null>(getCachedOfflineProfile);
  const [loading, setLoading] = useState(() => !getCachedOfflineSession());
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

    const tryRestoreCachedSession = async () => {
      if (recoveringSession) return;
      const cached = getCachedOfflineSession();
      if (!cached) return;
      setSession(cached);
      const cachedP = getCachedOfflineProfile();
      if (cachedP) setProfile(cachedP);
      if (!cached.access_token || !cached.refresh_token || !navigator.onLine) return;
      recoveringSession = true;
      try {
        const { data } = await supabase.auth.setSession({
          access_token: cached.access_token,
          refresh_token: cached.refresh_token,
        });
        if (data?.session?.user) {
          setSession(data.session);
          saveCachedOfflineSession(data.session);
          void loadProfile(data.session.user.id);
        }
      } catch {
        // Keep cached session active until next online wake
      } finally {
        recoveringSession = false;
      }
    };

    const handleOnline = () => {
      setIsOffline(false);
      supabase.auth.startAutoRefresh();
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) {
          setSession(data.session);
          saveCachedOfflineSession(data.session);
        } else {
          void tryRestoreCachedSession();
        }
      });
    };
    const handleOffline = () => setIsOffline(true);
    const handleResume = () => {
      supabase.auth.startAutoRefresh();
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session) {
          setSession(data.session);
          saveCachedOfflineSession(data.session);
        } else if (readPersistentAuthItem(MANUAL_SIGNOUT_KEY) !== "1") {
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

    // 1. Listen for Supabase auth state changes
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, s) => {
      if (s?.user) {
        removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
        setSession(s);
        saveCachedOfflineSession(s);
        setTimeout(() => void loadProfile(s.user.id), 0);
      } else if (event === "SIGNED_OUT") {
        // NEVER kick the user out unless they explicitly tapped Sign Out.
        // Transient token refresh hiccups on mobile/APK wake can emit SIGNED_OUT.
        const manualSignout =
          readPersistentAuthItem(MANUAL_SIGNOUT_KEY) === "1" ||
          sessionStorage.getItem(MANUAL_SIGNOUT_KEY) === "1";
        if (manualSignout) {
          removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
          sessionStorage.removeItem(MANUAL_SIGNOUT_KEY);
          setSession(null);
          setProfile(null);
          saveCachedOfflineSession(null);
          saveCachedOfflineProfile(null);
        } else {
          void tryRestoreCachedSession();
        }
      }
    });

    // 2. Fetch session on app boot (never wipe cached session on transient null)
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (data.session) {
          removePersistentAuthItem(MANUAL_SIGNOUT_KEY);
          setSession(data.session);
          saveCachedOfflineSession(data.session);
          if (data.session.user) {
            void loadProfile(data.session.user.id);
          }
        } else if (readPersistentAuthItem(MANUAL_SIGNOUT_KEY) !== "1") {
          void tryRestoreCachedSession();
        }
      })
      .catch(() => {
        void tryRestoreCachedSession();
      })
      .finally(() => {
        setLoading(false);
      });

    return () => {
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
      saveCachedOfflineSession(null);
      saveCachedOfflineProfile(null);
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
