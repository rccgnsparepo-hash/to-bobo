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
  type Unsubscribe,
  type Timestamp,
} from "firebase/firestore";
import {
  getFlickFirestore,
  handleFirestoreError,
  OperationType,
} from "@/lib/firebase/firestoreDb";
import { createIdempotentMessageId } from "@/lib/firebase/messagingRepo";

export interface FirestoreGroupDoc {
  id: string;
  name: string;
  description?: string | null;
  avatarEmoji?: string | null;
  avatarUrl?: string | null;
  ownerId: string;
  allowMemberAdd: boolean;
  allowMemberEditInfo: boolean;
  allowMemberSend: boolean;
  allowNewMemberHistory: boolean;
  lastMessagePreview?: string | null;
  lastMessageSenderName?: string | null;
  lastMessageAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface FirestoreGroupMessageDoc {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  senderName?: string | null;
  senderHandle?: string | null;
  senderAvatarUrl?: string | null;
  content: string | null;
  mediaType: "none" | "text" | "image" | "video" | "audio" | "file";
  mediaUrl?: string | null;
  fileName?: string | null;
  durationSec?: number | null;
  replyToId?: string | null;
  replySnippet?: string | null;
  isSystem?: boolean;
  editedAt?: Timestamp | null;
  deletedForEveryoneAt?: Timestamp | null;
  deletedForEveryoneBy?: string | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

/**
 * Atomically creates a persistent Firestore group, registers the owner and all
 * selected members in `/groups/{groupId}/members/{uid}`, and adds a welcome message.
 */
export async function createFirestoreGroup(params: {
  groupId?: string;
  name: string;
  description?: string;
  avatarEmoji?: string;
  avatarUrl?: string | null;
  ownerId: string;
  ownerName: string;
  memberIds: string[];
}): Promise<string> {
  const db = getFlickFirestore();
  const groupId = params.groupId || `grp_${createIdempotentMessageId().slice(2)}`;
  const uniqueMembers = Array.from(new Set(params.memberIds.filter((id) => id && id !== params.ownerId)));
  const batch = writeBatch(db);

  batch.set(doc(db, "groups", groupId), {
    id: groupId,
    name: params.name.trim().slice(0, 80),
    description: (params.description || "").slice(0, 500),
    avatarEmoji: (params.avatarEmoji || "👥").slice(0, 16),
    avatarUrl: params.avatarUrl ?? null,
    ownerId: params.ownerId,
    allowMemberAdd: true,
    allowMemberEditInfo: false,
    allowMemberSend: true,
    allowNewMemberHistory: true,
    lastMessagePreview: `${params.ownerName} created "${params.name.trim()}"`,
    lastMessageSenderName: params.ownerName.slice(0, 100),
    lastMessageAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, "groups", groupId, "members", params.ownerId), {
    userId: params.ownerId,
    role: "owner",
    status: "active",
    unreadCount: 0,
    lastReadAt: serverTimestamp(),
    addedBy: params.ownerId,
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const memberId of uniqueMembers) {
    batch.set(doc(db, "groups", groupId, "members", memberId), {
      userId: memberId,
      role: "member",
      status: "active",
      unreadCount: 1,
      lastReadAt: null,
      addedBy: params.ownerId,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const sysMsgId = createIdempotentMessageId();
  batch.set(doc(db, "groups", groupId, "messages", sysMsgId), {
    id: sysMsgId,
    clientId: sysMsgId,
    groupId,
    senderId: params.ownerId,
    senderName: params.ownerName.slice(0, 100),
    content: `${params.ownerName} created this group with ${uniqueMembers.length + 1} members`,
    mediaType: "text",
    isSystem: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return groupId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `groups/${groupId}`);
  }
}

export async function addFirestoreGroupMembers(params: {
  groupId: string;
  addedBy: string;
  memberIds: string[];
}): Promise<void> {
  const db = getFlickFirestore();
  const batch = writeBatch(db);
  for (const memberId of params.memberIds) {
    if (!memberId) continue;
    batch.set(
      doc(db, "groups", params.groupId, "members", memberId),
      {
        userId: memberId,
        role: "member",
        status: "active",
        unreadCount: 1,
        addedBy: params.addedBy,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `groups/${params.groupId}/members`);
  }
}

export async function sendFirestoreGroupMessage(params: {
  clientId?: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderHandle?: string;
  senderAvatarUrl?: string | null;
  content: string | null;
  mediaType?: "none" | "text" | "image" | "video" | "audio" | "file";
  mediaUrl?: string | null;
  fileName?: string | null;
  durationSec?: number | null;
  replyToId?: string | null;
  replySnippet?: string | null;
}): Promise<string> {
  const db = getFlickFirestore();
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
          : params.fileName || "Attachment")
  ).slice(0, 280);

  const batch = writeBatch(db);
  batch.set(doc(db, "groups", params.groupId, "messages", messageId), {
    id: messageId,
    clientId: messageId,
    groupId: params.groupId,
    senderId: params.senderId,
    senderName: params.senderName.slice(0, 100),
    senderHandle: params.senderHandle?.slice(0, 64) ?? null,
    senderAvatarUrl: params.senderAvatarUrl ?? null,
    content: params.content ? params.content.slice(0, 8000) : null,
    mediaType,
    mediaUrl: params.mediaUrl ?? null,
    fileName: params.fileName ?? null,
    durationSec: typeof params.durationSec === "number" ? params.durationSec : null,
    replyToId: params.replyToId ?? null,
    replySnippet: params.replySnippet?.slice(0, 240) ?? null,
    isSystem: false,
    editedAt: null,
    deletedForEveryoneAt: null,
    deletedForEveryoneBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, "groups", params.groupId), {
    lastMessagePreview: preview,
    lastMessageSenderName: params.senderName.slice(0, 100),
    lastMessageAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return messageId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `groups/${params.groupId}/messages/${messageId}`);
  }
}

export async function editFirestoreGroupMessage(params: {
  groupId: string;
  messageId: string;
  newContent: string;
}): Promise<void> {
  const db = getFlickFirestore();
  const path = `groups/${params.groupId}/messages/${params.messageId}`;
  try {
    await updateDoc(doc(db, path), {
      content: params.newContent.trim().slice(0, 8000),
      editedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreGroupMessageForEveryone(params: {
  groupId: string;
  messageId: string;
  actorId: string;
}): Promise<void> {
  const db = getFlickFirestore();
  const path = `groups/${params.groupId}/messages/${params.messageId}`;
  try {
    await updateDoc(doc(db, path), {
      content: null,
      mediaUrl: null,
      mediaType: "none",
      fileName: null,
      replySnippet: null,
      deletedForEveryoneAt: serverTimestamp(),
      deletedForEveryoneBy: params.actorId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreGroupMessageForMe(params: {
  groupId: string;
  messageId: string;
  userId: string;
}): Promise<void> {
  const db = getFlickFirestore();
  const path = `groups/${params.groupId}/deletions/${params.userId}_${params.messageId}`;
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

export function subscribeGroupMessages(
  groupId: string,
  onData: (messages: FirestoreGroupMessageDoc[]) => void,
  maxItems = 120,
): Unsubscribe {
  const db = getFlickFirestore();
  const path = `groups/${groupId}/messages`;
  const q = query(collection(db, path), orderBy("createdAt", "desc"), limit(maxItems));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ ...(d.data() as FirestoreGroupMessageDoc), id: d.id }))
        .reverse();
      onData(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    },
  );
}
