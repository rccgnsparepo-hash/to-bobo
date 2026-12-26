import { isNativePlatform } from "@/lib/native/platform";

const DEFAULT_REMOTE_API_ORIGIN = "https://itzflick.vercel.app";

/**
 * Resolves an API path so it hits same-origin serverless endpoints on web
 * (Vercel / Vite dev server) and reaches the live deployed backend when running
 * inside the packaged Android Capacitor APK.
 */
export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (typeof window === "undefined") return normalized;

  const configuredBase = (
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (configuredBase) {
    return `${configuredBase}${normalized}`;
  }

  if (isNativePlatform()) {
    return `${DEFAULT_REMOTE_API_ORIGIN}${normalized}`;
  }

  return normalized;
}
