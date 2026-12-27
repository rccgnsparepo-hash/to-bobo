import { toast } from "sonner";
import { isNativePlatform } from "@/lib/native/platform";

const DEFAULT_PUBLIC_APP_ORIGIN = "https://itzflick.vercel.app";

export const PUBLIC_APP_ORIGIN = (
  ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_PUBLIC_APP_URL || "")
    .trim()
    .replace(/\/+$/, "") || DEFAULT_PUBLIC_APP_ORIGIN
);

function isLocalhostHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "0.0.0.0" || h.endsWith(".localhost");
}

/**
 * Canonical embedded Flick app link helpers.
 * Ensures every shared or copied link points back to the real public Flick origin,
 * never exposing localhost (inside the APK) or raw backend/storage URLs to users.
 */
export function getAppOrigin(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    if (isNativePlatform() || isLocalhostHost(window.location.hostname || "")) {
      return PUBLIC_APP_ORIGIN;
    }
    return window.location.origin.replace(/\/+$/, "");
  }
  return PUBLIC_APP_ORIGIN;
}

export function isExternalStorageUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const lower = rawUrl.toLowerCase();
  return (
    lower.includes(".supabase.co") ||
    lower.includes("/storage/v1/object") ||
    lower.includes("/storage/v1/render") ||
    lower.includes("supabase.in")
  );
}

export function getAppHomeUrl(): string {
  return `${getAppOrigin()}/`;
}

export function getPostShareUrl(postId: string): string {
  return `${getAppOrigin()}/post/${encodeURIComponent(postId.trim())}`;
}

export function getProfileShareUrl(handle: string): string {
  const clean = handle.trim().replace(/^@+/, "") || "me";
  return `${getAppOrigin()}/u/${encodeURIComponent(clean)}`;
}

export function getLiveShareUrl(sessionId: string): string {
  return `${getAppOrigin()}/space?tab=live&session=${encodeURIComponent(sessionId.trim())}`;
}

export function getAnonBoxShareUrl(boxCode: string): string {
  return `${getAppOrigin()}/anonymous?box=${encodeURIComponent(boxCode.trim())}`;
}

export function getAnonDropShareUrl(dropId: string): string {
  return `${getAppOrigin()}/anonymous?drop=${encodeURIComponent(dropId.trim())}`;
}

export function sanitizeShareUrl(rawUrl: string | null | undefined, fallbackPath = "/"): string {
  if (!rawUrl || isExternalStorageUrl(rawUrl)) {
    return `${getAppOrigin()}${fallbackPath.startsWith("/") ? fallbackPath : `/${fallbackPath}`}`;
  }
  try {
    const parsed = new URL(rawUrl);
    if (isLocalhostHost(parsed.hostname)) {
      return `${getAppOrigin()}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    if (rawUrl.startsWith("/")) {
      return `${getAppOrigin()}${rawUrl}`;
    }
  }
  return rawUrl;
}

export async function copyAppLink(url: string, successMessage = "Link copied"): Promise<boolean> {
  const safeUrl = sanitizeShareUrl(url);
  try {
    await navigator.clipboard.writeText(safeUrl);
    toast.success(successMessage);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = safeUrl;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      toast.success(successMessage);
      return true;
    } catch {
      toast.error("Could not copy link");
      return false;
    }
  }
}

export async function shareOrCopyAppLink(options: {
  title: string;
  text?: string;
  url: string;
  copiedMessage?: string;
}): Promise<boolean> {
  const safeUrl = sanitizeShareUrl(options.url);
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: options.title,
        text: options.text,
        url: safeUrl,
      });
      return true;
    } catch (err) {
      // User dismissed share sheet — do not overwrite clipboard silently
      if ((err as DOMException)?.name === "AbortError") return false;
    }
  }
  return copyAppLink(safeUrl, options.copiedMessage || "Link copied");
}
