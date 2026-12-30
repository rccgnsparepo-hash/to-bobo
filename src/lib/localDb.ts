/**
 * Hybrid Local-First Device Database (IndexedDB) for Flick.
 *
 * Keeps conversations, chat history, cached posts/stories, groups, and offline outbox
 * (including raw voice-note / media Blobs!) persisted right on the user's device so:
 *  - Chats open and scroll instantaneously even offline.
 *  - Voice notes & messages recorded offline never fail — they queue in IndexedDB and auto-sync online.
 *  - Users can export/import a local JSON backup snapshot anytime.
 */

const DB_NAME = "flick_local_db_v1";
const DB_VERSION = 3;

export type LocalStoreName =
  | "messages"
  | "conversations"
  | "outbox"
  | "feed_cache"
  | "groups"
  | "group_messages"
  | "group_outbox";

export interface OutboxEntry {
  id: string;
  peerId: string;
  createdAt: string;
  kind: "text" | "audio" | "media";
  content?: string | null;
  replyToId?: string | null;
  replySnippet?: string | null;
  mimeType?: string;
  fileName?: string;
  blob?: Blob;
  attempts: number;
  lastError?: string | null;
}

export type GroupRole = "owner" | "admin" | "member";
export type GroupMemberStatus = "active" | "left" | "removed";

export interface LocalGroupRecord {
  id: string;
  name: string;
  description?: string;
  avatarEmoji?: string;
  avatarUrl?: string | null;
  ownerId?: string;
  memberIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
  lastMessageText?: string;
  lastMessageSender?: string;
  lastMessageAt?: string;
  unreadCount?: number;
  allowMemberAdd?: boolean;
  allowMemberEditInfo?: boolean;
  allowMemberSend?: boolean;
  allowNewMemberHistory?: boolean;
  myRole?: GroupRole;
  source?: "cloud" | "local";
}

export interface LocalGroupMessageRecord {
  id: string;
  groupId: string;
  senderId: string;
  clientId?: string | null;
  senderName?: string;
  senderHandle?: string;
  senderAvatarUrl?: string | null;
  content: string | null;
  mediaUrl?: string | null;
  mediaType?: "image" | "video" | "audio" | "file" | null;
  fileName?: string | null;
  replyToId?: string | null;
  replySnippet?: string | null;
  forwardedFromId?: string | null;
  isSystem?: boolean;
  createdAt: string;
  editedAt?: string | null;
  deletedForEveryoneAt?: string | null;
  syncStatus?: "queued" | "sending" | "sent" | "delivered" | "read" | "failed";
}

export interface GroupOutboxEntry {
  clientId: string;
  groupId: string;
  senderId: string;
  senderName?: string;
  senderHandle?: string;
  senderAvatarUrl?: string | null;
  content: string | null;
  mediaType?: "image" | "video" | "audio" | "file" | null;
  fileName?: string;
  mimeType?: string;
  blob?: Blob;
  replyToId?: string | null;
  replySnippet?: string | null;
  forwardedFromId?: string | null;
  createdAt: string;
  attempts: number;
  lastError?: string | null;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openLocalDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("messages")) {
          const store = db.createObjectStore("messages", { keyPath: "id" });
          store.createIndex("by_peer", "peerKey", { unique: false });
        }
        if (!db.objectStoreNames.contains("conversations")) {
          db.createObjectStore("conversations", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("outbox")) {
          db.createObjectStore("outbox", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("feed_cache")) {
          db.createObjectStore("feed_cache", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("groups")) {
          db.createObjectStore("groups", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("group_messages")) {
          const gmStore = db.createObjectStore("group_messages", { keyPath: "id" });
          gmStore.createIndex("by_group", "groupId", { unique: false });
        }
        if (!db.objectStoreNames.contains("group_outbox")) {
          const goStore = db.createObjectStore("group_outbox", { keyPath: "clientId" });
          goStore.createIndex("by_group", "groupId", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function makePeerKey(myId: string, peerId: string): string {
  return [myId, peerId].sort().join(":");
}

export async function cacheMessagesForThread<T extends { id: string; created_at?: string }>(
  myId: string,
  peerId: string,
  rows: T[],
): Promise<void> {
  const db = await openLocalDb();
  if (!db || !myId || !peerId) return;
  const peerKey = makePeerKey(myId, peerId);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("messages", "readwrite");
      const store = tx.objectStore("messages");
      for (const row of rows.slice(-250)) {
        store.put({ ...row, peerKey });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readCachedMessagesForThread<T extends { id: string; created_at?: string }>(
  myId: string,
  peerId: string,
): Promise<T[]> {
  const db = await openLocalDb();
  if (!db || !myId || !peerId) return [];
  const peerKey = makePeerKey(myId, peerId);

  return new Promise((resolve) => {
    try {
      const tx = db.transaction("messages", "readonly");
      const idx = tx.objectStore("messages").index("by_peer");
      const req = idx.getAll(peerKey);
      req.onsuccess = () => {
        const list = (req.result || []) as (T & { peerKey?: string })[];
        list.sort((a, b) =>
          String(a.created_at || "").localeCompare(String(b.created_at || "")),
        );
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function cacheConversations<T extends { id: string }>(rows: T[]): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("conversations", "readwrite");
      const store = tx.objectStore("conversations");
      for (const row of rows.slice(0, 120)) {
        store.put(row);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readCachedConversations<T>(): Promise<T[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction("conversations", "readonly").objectStore("conversations").getAll();
      req.onsuccess = () => resolve((req.result || []) as T[]);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function saveOutboxEntry(entry: OutboxEntry): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("outbox", "readwrite");
      tx.objectStore("outbox").put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listOutboxEntries(): Promise<OutboxEntry[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction("outbox", "readonly").objectStore("outbox").getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as OutboxEntry[];
        items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(items);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function removeOutboxEntry(id: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("outbox", "readwrite");
      tx.objectStore("outbox").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheFeedSnapshot(key: string, payload: unknown): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("feed_cache", "readwrite");
      tx.objectStore("feed_cache").put({ key, payload, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function readFeedSnapshot<T>(key: string): Promise<T | null> {
  const db = await openLocalDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction("feed_cache", "readonly").objectStore("feed_cache").get(key);
      req.onsuccess = () => resolve((req.result?.payload as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalGroup(group: LocalGroupRecord): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("groups", "readwrite");
      tx.objectStore("groups").put(group);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listLocalGroups(): Promise<LocalGroupRecord[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction("groups", "readonly").objectStore("groups").getAll();
      req.onsuccess = () => {
        const list = (req.result || []) as LocalGroupRecord[];
        list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getLocalGroup(groupId: string): Promise<LocalGroupRecord | null> {
  const db = await openLocalDb();
  if (!db || !groupId) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction("groups", "readonly").objectStore("groups").get(groupId);
      req.onsuccess = () => resolve((req.result as LocalGroupRecord) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteLocalGroup(groupId: string): Promise<void> {
  const db = await openLocalDb();
  if (!db || !groupId) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(["groups", "group_messages"], "readwrite");
      tx.objectStore("groups").delete(groupId);
      const idx = tx.objectStore("group_messages").index("by_group");
      const req = idx.getAllKeys(groupId);
      req.onsuccess = () => {
        const gmStore = tx.objectStore("group_messages");
        for (const key of req.result || []) {
          gmStore.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveLocalGroupMessage(msg: LocalGroupMessageRecord): Promise<void> {
  const db = await openLocalDb();
  if (!db || !msg.id || !msg.groupId) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("group_messages", "readwrite");
      tx.objectStore("group_messages").put(msg);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listLocalGroupMessages(groupId: string): Promise<LocalGroupMessageRecord[]> {
  const db = await openLocalDb();
  if (!db || !groupId) return [];
  return new Promise((resolve) => {
    try {
      const idx = db.transaction("group_messages", "readonly").objectStore("group_messages").index("by_group");
      const req = idx.getAll(groupId);
      req.onsuccess = () => {
        const list = (req.result || []) as LocalGroupMessageRecord[];
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteLocalGroupMessage(messageId: string): Promise<void> {
  const db = await openLocalDb();
  if (!db || !messageId) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("group_messages", "readwrite");
      tx.objectStore("group_messages").delete(messageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function saveGroupOutboxEntry(entry: GroupOutboxEntry): Promise<void> {
  const db = await openLocalDb();
  if (!db || !entry.clientId) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("group_outbox", "readwrite");
      tx.objectStore("group_outbox").put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listGroupOutboxEntries(groupId?: string): Promise<GroupOutboxEntry[]> {
  const db = await openLocalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const store = db.transaction("group_outbox", "readonly").objectStore("group_outbox");
      const req = groupId ? store.index("by_group").getAll(groupId) : store.getAll();
      req.onsuccess = () => {
        const list = (req.result || []) as GroupOutboxEntry[];
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function removeGroupOutboxEntry(clientId: string): Promise<void> {
  const db = await openLocalDb();
  if (!db || !clientId) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction("group_outbox", "readwrite");
      tx.objectStore("group_outbox").delete(clientId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function exportLocalBackupJson(): Promise<string> {
  const [conversations, groups, outbox] = await Promise.all([
    readCachedConversations<Record<string, unknown>>(),
    listLocalGroups(),
    listOutboxEntries(),
  ]);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      conversations,
      groups,
      pendingOutboxCount: outbox.length,
    },
    null,
    2,
  );
}

export async function importLocalBackupJson(raw: string): Promise<{ groupsImported: number; conversationsImported: number }> {
  const parsed = JSON.parse(raw) as {
    conversations?: { id: string }[];
    groups?: LocalGroupRecord[];
  };
  let groupsImported = 0;
  let conversationsImported = 0;
  if (Array.isArray(parsed.conversations) && parsed.conversations.length > 0) {
    await cacheConversations(parsed.conversations.filter((c) => c && typeof c.id === "string"));
    conversationsImported = parsed.conversations.length;
  }
  if (Array.isArray(parsed.groups)) {
    for (const g of parsed.groups) {
      if (g && g.id && g.name) {
        await saveLocalGroup(g);
        groupsImported += 1;
      }
    }
  }
  return { groupsImported, conversationsImported };
}
