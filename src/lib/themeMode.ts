// Theme mode ("dark" | "light") and UI Theme ("classic" | "studio" | "neubrutalism") synced per logged-in user
// via Supabase user_settings.theme and cached in localStorage for instant zero-flash startup
// on Web, Android APK, and Windows EXE.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export type ThemeMode = "dark" | "light";
export type UiTheme = "classic" | "studio" | "neubrutalism";

export const THEME_MODE_KEY = "flick:theme-mode";
export const UI_THEME_KEY = "flick:ui-theme";
const THEME_EVT = "flick:theme-mode-changed";
const UI_THEME_EVT = "flick:ui-theme-changed";

let cloudUserId: string | null = null;
let cloudSaveTimer: number | null = null;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function normalizeThemeMode(raw: unknown): ThemeMode {
  return raw === "light" ? "light" : "dark";
}

function normalizeUiTheme(raw: unknown): UiTheme {
  if (raw === "studio") return "studio";
  if (raw === "neubrutalism") return "neubrutalism";
  return "classic";
}

export function getThemeMode(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    return normalizeThemeMode(window.localStorage.getItem(THEME_MODE_KEY));
  } catch {
    return "dark";
  }
}

export function getUiTheme(): UiTheme {
  if (typeof window === "undefined") return "classic";
  try {
    return normalizeUiTheme(window.localStorage.getItem(UI_THEME_KEY));
  } catch {
    return "classic";
  }
}

export function applyThemeModeToDOM(mode: ThemeMode, uiTheme?: UiTheme) {
  if (typeof document === "undefined") return;
  const activeUi = uiTheme ?? getUiTheme();
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(mode);
  root.setAttribute("data-ui-theme", activeUi);
  root.style.colorScheme = mode;

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    const color =
      activeUi === "neubrutalism"
        ? mode === "light"
          ? "#fffdf5"
          : "#121212"
        : activeUi === "studio"
          ? mode === "light"
            ? "#eef4f0"
            : "#050907"
          : mode === "light"
            ? "#ffffff"
            : "#090a0c";
    themeMeta.setAttribute("content", color);
  }
}

export function initThemeMode(): ThemeMode {
  const mode = getThemeMode();
  const uiTheme = getUiTheme();
  applyThemeModeToDOM(mode, uiTheme);
  return mode;
}

function scheduleCloudSave(patch: { mode?: ThemeMode; ui_theme?: UiTheme }) {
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
      const nextTheme = {
        ...currentTheme,
        mode: patch.mode ?? currentTheme.mode ?? getThemeMode(),
        ui_theme: patch.ui_theme ?? currentTheme.ui_theme ?? getUiTheme(),
      } as unknown as Json;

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
  }, 220);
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
  applyThemeModeToDOM(normalized, getUiTheme());
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVT, { detail: normalized }));
  }
  if (!opts?.skipCloud) {
    scheduleCloudSave({ mode: normalized, ui_theme: getUiTheme() });
  }
}

export function setUiTheme(uiTheme: UiTheme, opts?: { skipCloud?: boolean; autoMode?: boolean }) {
  const normalized = normalizeUiTheme(uiTheme);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(UI_THEME_KEY, normalized);
    } catch {
      /* noop */
    }
  }
  const nextMode: ThemeMode = opts?.autoMode
    ? normalized === "neubrutalism"
      ? "light"
      : "dark"
    : getThemeMode();

  if (opts?.autoMode && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_MODE_KEY, nextMode);
    } catch {
      /* noop */
    }
  }

  applyThemeModeToDOM(nextMode, normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<UiTheme>(UI_THEME_EVT, { detail: normalized }));
    if (opts?.autoMode) {
      window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_EVT, { detail: nextMode }));
    }
  }
  if (!opts?.skipCloud) {
    scheduleCloudSave({ ui_theme: normalized, mode: nextMode });
  }
}

export async function syncThemeModeFromCloud(userId: string): Promise<ThemeMode> {
  cloudUserId = userId;
  const localMode = getThemeMode();
  const localUi = getUiTheme();
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj = isPlainObject(data?.theme) ? data.theme : null;
    const remoteMode = themeObj?.mode;
    const remoteUi = themeObj?.ui_theme;

    const resolvedMode: ThemeMode =
      remoteMode === "light" || remoteMode === "dark" ? remoteMode : localMode;
    const resolvedUi: UiTheme =
      remoteUi === "studio" || remoteUi === "classic" || remoteUi === "neubrutalism"
        ? remoteUi
        : localUi;

    if (remoteUi === "studio" || remoteUi === "classic" || remoteUi === "neubrutalism") {
      setUiTheme(resolvedUi, { skipCloud: true });
    }
    if (remoteMode === "light" || remoteMode === "dark") {
      setThemeMode(resolvedMode, { skipCloud: true });
    }

    if (!remoteMode && !remoteUi && (localMode === "light" || localUi !== "classic")) {
      scheduleCloudSave({ mode: localMode, ui_theme: localUi });
    }

    applyThemeModeToDOM(resolvedMode, resolvedUi);
    return resolvedMode;
  } catch {
    /* ignore transient network errors */
  }
  applyThemeModeToDOM(localMode, localUi);
  return localMode;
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
        applyThemeModeToDOM(next, getUiTheme());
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

export function useUiTheme() {
  const [uiTheme, setUiThemeState] = useState<UiTheme>(getUiTheme);

  useEffect(() => {
    const sync = () => setUiThemeState(getUiTheme());
    const onStorage = (e: StorageEvent) => {
      if (e.key === UI_THEME_KEY) {
        const next = getUiTheme();
        applyThemeModeToDOM(getThemeMode(), next);
        setUiThemeState(next);
      }
    };
    window.addEventListener(UI_THEME_EVT, sync);
    window.addEventListener("flick:theme-changed", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(UI_THEME_EVT, sync);
      window.removeEventListener("flick:theme-changed", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const updateUiTheme = (next: UiTheme, opts?: { autoMode?: boolean }) => {
    setUiTheme(next, opts);
    setUiThemeState(next);
  };

  return {
    uiTheme,
    isStudio: uiTheme === "studio",
    isClassic: uiTheme === "classic",
    isNeubrutalism: uiTheme === "neubrutalism",
    setUiTheme: updateUiTheme,
  };
}
