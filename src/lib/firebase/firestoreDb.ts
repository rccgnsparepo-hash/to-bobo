import {
  doc,
  getDocFromServer,
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import { getStorage, type FirebaseStorage } from "firebase/storage";
import { firebaseApp, firebaseAuth } from "@/lib/firebaseAuth";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid,
      email: firebaseAuth.currentUser?.email,
      emailVerified: firebaseAuth.currentUser?.emailVerified,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous,
      tenantId: firebaseAuth.currentUser?.tenantId,
      providerInfo:
        firebaseAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let cachedDb: Firestore | null = null;
let cachedStorage: FirebaseStorage | null = null;

/**
 * Returns Cloud Firestore configured with persistent IndexedDB offline caching
 * (multi-tab safe on web/EXE and durable in Android Capacitor WebView).
 */
export function getFlickFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  try {
    cachedDb = initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } catch {
    // Already initialized (e.g., HMR or repeated module import)
    cachedDb = getFirestore(firebaseApp);
  }
  return cachedDb;
}

export function getFlickStorage(): FirebaseStorage {
  if (cachedStorage) return cachedStorage;
  cachedStorage = getStorage(firebaseApp);
  return cachedStorage;
}

let testedOnce = false;

/**
 * Startup connectivity validation required by Firebase SDK guidelines.
 */
export async function testFirestoreConnection(): Promise<boolean> {
  if (testedOnce) return true;
  testedOnce = true;
  try {
    const db = getFlickFirestore();
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes("the client is offline")) {
      console.warn("Offline mode active — reading locally cached conversations.");
    }
    return false;
  }
}

/**
 * Deterministic conversation ID shared identically by both DM participants.
 */
export function buildConversationId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join("__");
}

/**
 * Returns true when Firebase Auth has an active signed-in session eligible to
 * execute authenticated Firestore operations.
 */
export function hasFirebaseMessagingSession(): boolean {
  return Boolean(firebaseAuth.currentUser?.uid);
}
