import { brokeredPreviewStorage } from "./previewAuthStorage";

type FlickAndroidAuthBridge = {
  saveAuthItem?: (key: string, value: string) => void;
  getAuthItem?: (key: string) => string | null;
  removeAuthItem?: (key: string) => void;
};

function getNativeBridge(): FlickAndroidAuthBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickAndroidAuthBridge };
    if (win.FlickAndroid?.saveAuthItem && win.FlickAndroid?.getAuthItem) {
      return win.FlickAndroid;
    }
  } catch {
    /* not on native Android */
  }
  return null;
}

export function readPersistentAuthItem(key: string): string | null {
  const bridge = getNativeBridge();
  try {
    const localVal = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (localVal) return localVal;
  } catch {
    /* ignore */
  }
  if (bridge?.getAuthItem) {
    try {
      const nativeVal = bridge.getAuthItem(key);
      if (nativeVal) {
        try {
          localStorage.setItem(key, nativeVal);
        } catch {
          /* ignore */
        }
        return nativeVal;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function writePersistentAuthItem(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
  const bridge = getNativeBridge();
  if (bridge?.saveAuthItem) {
    try {
      bridge.saveAuthItem(key, value);
    } catch {
      /* ignore */
    }
  }
}

export function removePersistentAuthItem(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  const bridge = getNativeBridge();
  if (bridge?.removeAuthItem) {
    try {
      bridge.removeAuthItem(key);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Supabase auth storage adapter:
 * - On Android APK (MainActivity FlickAndroid bridge present), mirrors auth tokens
 *   into native Android SharedPreferences so users stay signed in permanently even
 *   if Android clears WebView cache or kills the background process.
 * - On web/preview, delegates directly to the default brokeredPreviewStorage().
 */
export function nativeAuthStorage() {
  if (typeof window === "undefined") return undefined;
  const bridge = getNativeBridge();
  if (!bridge) {
    return brokeredPreviewStorage();
  }
  return {
    getItem: (key: string) => readPersistentAuthItem(key),
    setItem: (key: string, value: string) => writePersistentAuthItem(key, value),
    removeItem: (key: string) => removePersistentAuthItem(key),
  };
}
