import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  increment,
  type Unsubscribe,
  type Timestamp,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import {
  buildConversationId,
  getFlickFirestore,
  getFlickStorage,
  handleFirestoreError,
  OperationType,
} from "@/lib/firebase/firestoreDb";

export type FirestoreMessageMediaType =
  | "none"
  | "text"
  | "image"
  | "video"
  | "audio"
  | "file"
  | "fashion_look"
  | "call";

export type FirestoreMessageStatus = "sent" | "delivered" | "read" | "deleted";

export interface FirestoreMessageDoc {
  id: string;
  clientId: string;
  senderId: string;
  recipientId: string;
  content: string | null;
  mediaType: FirestoreMessageMediaType;
  mediaUrl: string | null;
  fileName?: string | null;
  durationSec?: number | null;
  replyToId?: string | null;
  replySnippet?: string | null;
  status: FirestoreMessageStatus;
  deliveredAt?: Timestamp | null;
  readAt?: Timestamp | null;
  editedAt?: Timestamp | null;
  deletedForEveryoneAt?: Timestamp | null;
  deletedForEveryoneBy?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FirestoreInboxDoc {
  id: string;
  kind: "dm" | "group";
  peerId?: string | null;
  groupId?: string | null;
  title?: string | null;
  lastMessagePreview?: string | null;
  lastMessageType?: string | null;
  lastMessageSenderId?: string | null;
  lastMessageStatus?: FirestoreMessageStatus;
  unreadCount: number;
  muted?: boolean;
  pinned?: boolean;
  lastMessageAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

const FIVE_MIN_MS = 5 * 60 * 1000;

/**
 * Generates an idempotent client message ID used as the Firestore document ID so
 * offline retries never create duplicate messages.
 */
export function createIdempotentMessageId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now()}${Math.random().toString(36).slice(2, 10)}`;
  return `m_${rand}`;
}

export async function uploadFirestoreDmMedia(params: {
  senderId: string;
  recipientId: string;
  file: Blob;
  fileName: string;
  contentType?: string;
}): Promise<{ storagePath: string; downloadUrl: string }> {
  const storage = getFlickStorage();
  const folder = buildConversationId(params.senderId, params.recipientId);
  const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const storagePath = `dm-media/${folder}/${Date.now()}-${safeName}`;
  const storageRef = ref(storage, storagePath);
  await uploadBytes(storageRef, params.file, {
    contentType: params.contentType || "application/octet-stream",
  });
  const downloadUrl = await getDownloadURL(storageRef);
  return { storagePath, downloadUrl };
}

/**
 * Sends a direct message atomically:
 * - Writes message under /conversations/{convId}/messages/{clientId} (idempotent!)
 * - Updates conversation summary
 * - Updates both users' /inbox entries so recent chat order & unread counters sync immediately
 */
export async function sendFirestoreDirectMessage(params: {
  clientId?: string;
  senderId: string;
  recipientId: string;
  recipientDisplayName?: string;
  senderDisplayName?: string;
  content: string | null;
  mediaType?: FirestoreMessageMediaType;
  mediaUrl?: string | null;
  fileName?: string | null;
  durationSec?: number | null;
  replyToId?: string | null;
  replySnippet?: string | null;
}): Promise<{ conversationId: string; messageId: string }> {
  const db = getFlickFirestore();
  const convId = buildConversationId(params.senderId, params.recipientId);
  const messageId = params.clientId || createIdempotentMessageId();
  const mediaType = params.mediaType || "text";
  const preview = (
    params.content?.trim() ||
    (mediaType === "audio"
      ? "Voice note"
      : mediaType === "image"
        ? "Photo"
        : mediaType === "video"
          ? "Video"
          : mediaType === "file"
            ? params.fileName || "Attachment"
            : "New message")
  ).slice(0, 280);

  const batch = writeBatch(db);
  const convRef = doc(db, "conversations", convId);
  const msgRef = doc(db, "conversations", convId, "messages", messageId);
  const senderInboxRef = doc(db, "users", params.senderId, "inbox", convId);
  const recipientInboxRef = doc(db, "users", params.recipientId, "inbox", convId);

  batch.set(
    convRef,
    {
      id: convId,
      participantIds: [params.senderId, params.recipientId].sort(),
      lastMessageId: messageId,
      lastMessageSenderId: params.senderId,
      lastMessagePreview: preview,
      lastMessageType: mediaType === "none" || mediaType === "fashion_look" ? "text" : mediaType,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(msgRef, {
    id: messageId,
    clientId: messageId,
    senderId: params.senderId,
    recipientId: params.recipientId,
    content: params.content ? params.content.slice(0, 8000) : null,
    mediaType,
    mediaUrl: params.mediaUrl ?? null,
    fileName: params.fileName ?? null,
    durationSec: typeof params.durationSec === "number" ? params.durationSec : null,
    replyToId: params.replyToId ?? null,
    replySnippet: params.replySnippet ? params.replySnippet.slice(0, 240) : null,
    status: "sent",
    deliveredAt: null,
    readAt: null,
    editedAt: null,
    deletedForEveryoneAt: null,
    deletedForEveryoneBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(
    senderInboxRef,
    {
      id: convId,
      kind: "dm",
      peerId: params.recipientId,
      title: params.recipientDisplayName || null,
      lastMessagePreview: preview,
      lastMessageType: mediaType,
      lastMessageSenderId: params.senderId,
      lastMessageStatus: "sent",
      unreadCount: 0,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(
    recipientInboxRef,
    {
      id: convId,
      kind: "dm",
      peerId: params.senderId,
      title: params.senderDisplayName || null,
      lastMessagePreview: preview,
      lastMessageType: mediaType,
      lastMessageSenderId: params.senderId,
      lastMessageStatus: "delivered",
      unreadCount: increment(1),
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  try {
    await batch.commit();
    return { conversationId: convId, messageId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `conversations/${convId}/messages/${messageId}`);
  }
}

export async function editFirestoreDirectMessage(params: {
  conversationId: string;
  messageId: string;
  newContent: string;
  createdAtMs?: number;
}): Promise<void> {
  const trimmed = params.newContent.trim();
  if (!trimmed) throw new Error("Message cannot be empty.");
  if (params.createdAtMs && Date.now() - params.createdAtMs > FIVE_MIN_MS) {
    throw new Error("Messages can only be edited within 5 minutes of sending.");
  }
  const db = getFlickFirestore();
  const path = `conversations/${params.conversationId}/messages/${params.messageId}`;
  try {
    await updateDoc(doc(db, path), {
      content: trimmed.slice(0, 8000),
      editedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreMessageForEveryone(params: {
  conversationId: string;
  messageId: string;
  senderId: string;
  createdAtMs?: number;
}): Promise<void> {
  if (params.createdAtMs && Date.now() - params.createdAtMs > FIVE_MIN_MS) {
    throw new Error("Messages can only be deleted for everyone within 5 minutes of sending.");
  }
  const db = getFlickFirestore();
  const path = `conversations/${params.conversationId}/messages/${params.messageId}`;
  try {
    await updateDoc(doc(db, path), {
      content: null,
      mediaUrl: null,
      mediaType: "none",
      fileName: null,
      replySnippet: null,
      status: "deleted",
      deletedForEveryoneAt: serverTimestamp(),
      deletedForEveryoneBy: params.senderId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreMessageForMe(params: {
  conversationId: string;
  messageId: string;
  userId: string;
}): Promise<void> {
  const db = getFlickFirestore();
  const deletionId = `${params.userId}_${params.messageId}`;
  const path = `conversations/${params.conversationId}/deletions/${deletionId}`;
  try {
    await setDoc(doc(db, path), {
      userId: params.userId,
      messageId: params.messageId,
      deletedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markFirestoreConversationRead(params: {
  userId: string;
  conversationId: string;
}): Promise<void> {
  const db = getFlickFirestore();
  const path = `users/${params.userId}/inbox/${params.conversationId}`;
  try {
    await updateDoc(doc(db, path), {
      unreadCount: 0,
      updatedAt: serverTimestamp(),
    });
  } catch {
    /* ignore if inbox entry doesn't exist yet */
  }
}

export function subscribeConversationMessages(
  conversationId: string,
  onData: (messages: FirestoreMessageDoc[]) => void,
  maxItems = 120,
): Unsubscribe {
  const db = getFlickFirestore();
  const path = `conversations/${conversationId}/messages`;
  const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as FirestoreMessageDoc), id: d.id }))
        .reverse();
      onData(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}

export function subscribeUserInbox(
  userId: string,
  onData: (entries: FirestoreInboxDoc[]) => void,
  maxItems = 100,
): Unsubscribe {
  const db = getFlickFirestore();
  const path = `users/${userId}/inbox`;
  const q = query(collection(db, path), orderBy("updatedAt", "desc"), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ ...(d.data() as FirestoreInboxDoc), id: d.id }));
      onData(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}
