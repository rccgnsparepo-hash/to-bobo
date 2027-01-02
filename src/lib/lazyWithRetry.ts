import { type ComponentType, lazy, type LazyExoticComponent } from "react";

/**
 * Robust lazy wrapper that handles Vite dynamic module import failures
 * caused by server restarts, stale chunk hashes, or network hiccups.
 *
 * It will automatically retry the dynamic import up to 2 times. If it still fails,
 * it will perform a clean one-time window reload (with session debounce to prevent loops)
 * so the browser fetches the latest module manifest from the server.
 */
export function lazyWithRetry<T extends ComponentType<any>>(
  componentImport: () => Promise<{ default: T }>,
  chunkName?: string
): LazyExoticComponent<T> {
  return lazy(async () => {
    const storageKey = `flick_chunk_reload_${chunkName || "route"}`;
    let attempts = 0;
    const maxRetries = 2;

    while (attempts <= maxRetries) {
      try {
        const module = await componentImport();
        // Clear any previous reload marker on success
        try {
          if (typeof window !== "undefined") {
            sessionStorage.removeItem(storageKey);
          }
        } catch {
          /* ignore */
        }
        return module;
      } catch (error: any) {
        attempts++;
        const isDynamicImportError =
          error?.message?.includes?.("dynamically imported module") ||
          error?.message?.includes?.("Failed to fetch") ||
          error?.name === "ChunkLoadError" ||
          error?.message?.includes?.("Loading chunk") ||
          error?.message?.includes?.("Importing a module script failed");

        if (isDynamicImportError && attempts <= maxRetries) {
          // Brief exponential backoff before retry
          await new Promise((resolve) => setTimeout(resolve, attempts * 300));
          continue;
        }

        // If it's a dynamic import error and retries failed:
        if (isDynamicImportError && typeof window !== "undefined") {
          const lastReload = sessionStorage.getItem(storageKey);
          const now = Date.now();
          // Only auto-reload once every 15 seconds per route to prevent infinite loops
          if (!lastReload || now - parseInt(lastReload, 10) > 15000) {
            sessionStorage.setItem(storageKey, String(now));
            console.warn(
              `[lazyWithRetry] Stale module detected for ${chunkName || "route"}. Reloading app...`,
              error
            );
            window.location.reload();
            // Return a hanging promise while page reloads
            return new Promise<{ default: T }>(() => {});
          }
        }

        throw error;
      }
    }

    throw new Error(`Failed to load ${chunkName || "component"} after ${maxRetries} retries.`);
  });
}
