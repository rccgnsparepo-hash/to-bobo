// Theme mode ("dark" | "light") synced per logged-in user via Supabase user_settings.theme.mode
// and cached in localStorage for instant zero-flash startup on Web, Android APK, and Windows EXE.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export type ThemeMode = "dark" | "light";

export const THEME_MODE_KEY = "flick:theme-mode";
const THEME_EVT = "flick:theme-mode-changed";

let cloudUserId: string | null = null;
let cloudSaveTimer: number | null = null;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === "light" ? "light" : "dark";
}

export function getThemeMode(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    return normalizeThemeMode(window.localStorage.getItem(THEME_MODE_KEY));
  } catch {
    return "dark";
  }
}

export function applyThemeModeToDOM(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(mode);
  root.style.colorScheme = mode;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute("content", mode === "light" ? "#ffffff" : "#0a0a0a");
  }
}

export function initThemeMode(): ThemeMode {
  const mode = getThemeMode();
  applyThemeModeToDOM(mode);
  return mode;
}

function scheduleCloudSave(mode: ThemeMode) {
  if (!cloudUserId || typeof window === "undefined") return;
  const uid = cloudUserId;
  if (cloudSaveTimer) window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(async () => {
    try {
      const { data: existing } = await supabase
        .from("user_settings")
        .select("theme")
        .eq("user_id", uid)
        .maybeSingle();

      const currentTheme = isPlainObject(existing?.theme) ? existing.theme : {};
      const nextTheme = { ...currentTheme, mode } as unknown as Json;

      if (existing) {
        await supabase
          .from("user_settings")
          .update({ theme: nextTheme, updated_at: new Date().toISOString() })
          .eq("user_id", uid);
      } else {
        await supabase.from("user_settings").insert({
          user_id: uid,
          theme: nextTheme,
          updated_at: new Date().toISOString(),
        });
      }
    } catch {
      /* offline or unavailable — local cache stays active */
    }
  }, 250);
}

export function setThemeMode(mode: ThemeMode, opts?: { skipCloud?: boolean }) {
  const normalized = normalizeThemeMode(mode);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_MODE_KEY, normalized);
    } catch {
      /* noop */
    }
  }
  applyThemeModeToDOM(normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVT, { detail: normalized }));
  }
  if (!opts?.skipCloud) {
    scheduleCloudSave(normalized);
  }
}

export async function syncThemeModeFromCloud(userId: string): Promise<ThemeMode> {
  cloudUserId = userId;
  const local = getThemeMode();
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj = isPlainObject(data?.theme) ? data.theme : null;
    const remoteMode = themeObj?.mode;
    if (remoteMode === "light" || remoteMode === "dark") {
      setThemeMode(remoteMode, { skipCloud: true });
      return remoteMode;
    }

    // Seed cloud preference once if user already picked a local theme before signing in
    if (local === "light") {
      scheduleCloudSave(local);
    }
  } catch {
    /* ignore transient network errors */
  }
  applyThemeModeToDOM(local);
  return local;
}

export function clearThemeModeCloudUser() {
  cloudUserId = null;
  if (cloudSaveTimer) {
    window.clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
}

export function useThemeMode() {
  const [mode, setModeState] = useState<ThemeMode>(getThemeMode);

  useEffect(() => {
    const sync = () => setModeState(getThemeMode());
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_MODE_KEY) {
        const next = getThemeMode();
        applyThemeModeToDOM(next);
        setModeState(next);
      }
    };
    window.addEventListener(THEME_EVT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(THEME_EVT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const updateMode = (next: ThemeMode) => {
    setThemeMode(next);
    setModeState(next);
  };

  const toggleMode = () => {
    const next: ThemeMode = getThemeMode() === "dark" ? "light" : "dark";
    updateMode(next);
  };

  return { mode, isDark: mode === "dark", setMode: updateMode, toggleMode };
}
