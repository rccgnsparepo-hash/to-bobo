import { isNativePlatform } from "@/lib/native/platform";

const DEFAULT_REMOTE_API_ORIGIN = "https://itzflick.vercel.app";

function isPackagedDesktopOrNative(): boolean {
  if (isNativePlatform()) return true;
  if (typeof window === "undefined") return false;
  const proto = window.location?.protocol || "";
  if (proto === "file:" || proto === "app:") return true;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent.toLowerCase() : "";
  if (ua.includes("electron") && !window.location.origin.startsWith("http://localhost")) {
    return true;
  }
  return false;
}

/**
 * Resolves an API path so it hits same-origin serverless endpoints on web
 * (Vercel / Vite dev server) and reaches the live deployed backend when running
 * inside the packaged Android Capacitor APK or Electron desktop EXE.
 */
export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (typeof window === "undefined") return normalized;

  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const configuredBase = (env?.VITE_API_BASE_URL || env?.VITE_PUBLIC_APP_URL || "")
    .trim()
    .replace(/\/+$/, "");

  if (configuredBase && isPackagedDesktopOrNative()) {
    return `${configuredBase}${normalized}`;
  }

  if (env?.VITE_API_BASE_URL?.trim()) {
    return `${env.VITE_API_BASE_URL.trim().replace(/\/+$/, "")}${normalized}`;
  }

  if (isPackagedDesktopOrNative()) {
    return `${DEFAULT_REMOTE_API_ORIGIN}${normalized}`;
  }

  return normalized;
}
