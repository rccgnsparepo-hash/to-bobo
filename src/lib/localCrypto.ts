/**
 * Optional local-device AES-GCM encryption helper for sensitive cached data at rest.
 *
 * NOTE: This encrypts data stored locally on the user's device using a non-extractable
 * Web Crypto key where supported. It does NOT provide end-to-end encryption (E2EE)
 * between users or against the server.
 */

const KEY_DB_NAME = "flick_local_keystore_v1";
const KEY_STORE = "keys";
const DEVICE_KEY_ID = "device_aes_gcm_v1";

function openKeyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(KEY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(KEY_STORE)) {
          req.result.createObjectStore(KEY_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let cachedKeyPromise: Promise<CryptoKey | null> | null = null;

async function getOrCreateDeviceKey(): Promise<CryptoKey | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  if (cachedKeyPromise) return cachedKeyPromise;

  cachedKeyPromise = (async () => {
    const db = await openKeyDb();
    if (!db) return null;

    const existing = await new Promise<CryptoKey | null>((resolve) => {
      try {
        const tx = db.transaction(KEY_STORE, "readonly");
        const req = tx.objectStore(KEY_STORE).get(DEVICE_KEY_ID);
        req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (existing) return existing;

    try {
      const key = await crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        false, // non-extractable device key
        ["encrypt", "decrypt"],
      );
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(KEY_STORE, "readwrite");
          tx.objectStore(KEY_STORE).put(key, DEVICE_KEY_ID);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      return key;
    } catch {
      return null;
    }
  })();

  return cachedKeyPromise;
}

export async function encryptLocalText(plainText: string): Promise<string> {
  const key = await getOrCreateDeviceKey();
  if (!key) return plainText;
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plainText);
    const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
    const combined = new Uint8Array(iv.length + cipherBuf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(cipherBuf), iv.length);
    let bin = "";
    for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
    return `enc1:${btoa(bin)}`;
  } catch {
    return plainText;
  }
}

export async function decryptLocalText(stored: string): Promise<string> {
  if (!stored.startsWith("enc1:")) return stored;
  const key = await getOrCreateDeviceKey();
  if (!key) return "";
  try {
    const raw = atob(stored.slice(5));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const iv = bytes.slice(0, 12);
    const cipher = bytes.slice(12);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
    return new TextDecoder().decode(plainBuf);
  } catch {
    return "";
  }
}
