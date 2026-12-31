import { initializeApp } from "firebase-admin/app";
import { FieldValue, Timestamp, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { defineSecret } from "firebase-functions/params";
import { AccessToken } from "livekit-server-sdk";

initializeApp();
const db = getFirestore();

// Managed strictly in Google Cloud Secret Manager via `firebase functions:secrets:set`
const LIVEKIT_URL = defineSecret("LIVEKIT_URL");
const LIVEKIT_API_KEY = defineSecret("LIVEKIT_API_KEY");
const LIVEKIT_API_SECRET = defineSecret("LIVEKIT_API_SECRET");
const ONESIGNAL_APP_ID = defineSecret("ONESIGNAL_APP_ID");
const ONESIGNAL_REST_API_KEY = defineSecret("ONESIGNAL_REST_API_KEY");

const FIVE_MIN_MS = 5 * 60 * 1000;
const SAFE_ID_RE = /^[a-zA-Z0-9_\-:.]{1,128}$/;

function requireUid(auth?: { uid: string } | null): string {
  if (!auth?.uid) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }
  return auth.uid;
}

function assertSafeId(value: unknown, label: string): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (!SAFE_ID_RE.test(s)) {
    throw new HttpsError("invalid-argument", `Invalid ${label}.`);
  }
  return s;
}

function createdAtMs(raw: unknown): number | null {
  if (raw instanceof Timestamp) return raw.toMillis();
  return null;
}

/**
 * Edits a direct or group message with strict server-side sender & 5-minute window checks.
 */
export const editMessage = onCall(async (request) => {
  const uid = requireUid(request.auth);
  const scope = request.data?.scope === "group" ? "group" : "dm";
  const threadId = assertSafeId(request.data?.threadId, "threadId");
  const messageId = assertSafeId(request.data?.messageId, "messageId");
  const newContent = String(request.data?.content || "").trim();

  if (!newContent || newContent.length > 8000) {
    throw new HttpsError("invalid-argument", "Message content must be 1–8000 characters.");
  }

  const msgPath =
    scope === "group"
      ? `groups/${threadId}/messages/${messageId}`
      : `conversations/${threadId}/messages/${messageId}`;
  const msgRef = db.doc(msgPath);
  const snap = await msgRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Message not found.");
  }

  const data = snap.data() || {};
  if (data.senderId !== uid) {
    throw new HttpsError("permission-denied", "Only the sender can edit this message.");
  }
  if (data.deletedForEveryoneAt) {
    throw new HttpsError("failed-precondition", "Deleted messages cannot be edited.");
  }
  const ts = createdAtMs(data.createdAt);
  if (ts !== null && Date.now() - ts > FIVE_MIN_MS) {
    throw new HttpsError(
      "deadline-exceeded",
      "Messages can only be edited within 5 minutes of sending.",
    );
  }

  await msgRef.update({
    content: newContent,
    editedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, messageId, scope };
});

/**
 * Deletes a message for everyone (scrubs payload so deleted text/media URLs never linger).
 * Allowed for sender within 5 minutes, or group owner/admin for group messages.
 */
export const deleteMessageForEveryone = onCall(async (request) => {
  const uid = requireUid(request.auth);
  const scope = request.data?.scope === "group" ? "group" : "dm";
  const threadId = assertSafeId(request.data?.threadId, "threadId");
  const messageId = assertSafeId(request.data?.messageId, "messageId");

  const msgPath =
    scope === "group"
      ? `groups/${threadId}/messages/${messageId}`
      : `conversations/${threadId}/messages/${messageId}`;
  const msgRef = db.doc(msgPath);
  const snap = await msgRef.get();
  if (!snap.exists) {
    throw new HttpsError("not-found", "Message not found.");
  }

  const data = snap.data() || {};
  const isSender = data.senderId === uid;
  const ts = createdAtMs(data.createdAt);
  const withinWindow = ts !== null && Date.now() - ts <= FIVE_MIN_MS;

  let isAdmin = false;
  if (scope === "group" && !isSender) {
    const memberSnap = await db.doc(`groups/${threadId}/members/${uid}`).get();
    const member = memberSnap.data();
    isAdmin =
      memberSnap.exists &&
      member?.status === "active" &&
      (member?.role === "owner" || member?.role === "admin");
  }

  if (!(isSender && withinWindow) && !isAdmin) {
    throw new HttpsError(
      "permission-denied",
      "Cannot delete this message for everyone (sender within 5 min or group admin required).",
    );
  }

  const updatePayload: Record<string, unknown> = {
    content: null,
    mediaUrl: null,
    mediaType: "none",
    fileName: null,
    replySnippet: null,
    deletedForEveryoneAt: FieldValue.serverTimestamp(),
    deletedForEveryoneBy: uid,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (scope === "dm") {
    updatePayload.status = "deleted";
  }

  await msgRef.update(updatePayload);
  return { ok: true, messageId, scope };
});

/**
 * Records a private per-user deletion tombstone so other participants still see the message.
 */
export const deleteMessageForMe = onCall(async (request) => {
  const uid = requireUid(request.auth);
  const scope = request.data?.scope === "group" ? "group" : "dm";
  const threadId = assertSafeId(request.data?.threadId, "threadId");
  const messageId = assertSafeId(request.data?.messageId, "messageId");

  if (scope === "group") {
    const member = await db.doc(`groups/${threadId}/members/${uid}`).get();
    if (!member.exists || member.data()?.status !== "active") {
      throw new HttpsError("permission-denied", "Active group membership required.");
    }
  } else {
    const conv = await db.doc(`conversations/${threadId}`).get();
    const participants: string[] = Array.isArray(conv.data()?.participantIds)
      ? conv.data()?.participantIds
      : [];
    if (!participants.includes(uid)) {
      throw new HttpsError("permission-denied", "Conversation membership required.");
    }
  }

  const deletionPath =
    scope === "group"
      ? `groups/${threadId}/deletions/${uid}_${messageId}`
      : `conversations/${threadId}/deletions/${uid}_${messageId}`;

  await db.doc(deletionPath).set({
    userId: uid,
    messageId,
    deletedAt: FieldValue.serverTimestamp(),
  });

  return { ok: true, messageId };
});

/**
 * Atomically creates a group, assigns owner, registers all selected members,
 * and writes the welcome system message.
 */
export const createGroup = onCall(async (request) => {
  const uid = requireUid(request.auth);
  const name = String(request.data?.name || "").trim();
  if (!name || name.length > 80) {
    throw new HttpsError("invalid-argument", "Group name must be 1–80 characters.");
  }

  const description = String(request.data?.description || "").trim().slice(0, 500);
  const avatarEmoji = String(request.data?.avatarEmoji || "👥").slice(0, 16);
  const avatarUrl =
    typeof request.data?.avatarUrl === "string" && request.data.avatarUrl.length <= 1024
      ? request.data.avatarUrl
      : null;
  const ownerName = String(request.data?.ownerName || "Member").slice(0, 100);
  const rawMembers = Array.isArray(request.data?.memberIds) ? request.data.memberIds : [];
  const memberIds = Array.from(
    new Set(
      rawMembers
        .map((m: unknown) => String(m || "").trim())
        .filter((m: string) => SAFE_ID_RE.test(m) && m !== uid),
    ),
  ).slice(0, 250);

  const groupId =
    request.data?.groupId && SAFE_ID_RE.test(String(request.data.groupId))
      ? String(request.data.groupId)
      : `grp_${db.collection("groups").doc().id}`;

  const batch = db.batch();
  batch.set(db.doc(`groups/${groupId}`), {
    id: groupId,
    name,
    description,
    avatarEmoji,
    avatarUrl,
    ownerId: uid,
    allowMemberAdd: request.data?.allowMemberAdd !== false,
    allowMemberEditInfo: request.data?.allowMemberEditInfo === true,
    allowMemberSend: request.data?.allowMemberSend !== false,
    allowNewMemberHistory: request.data?.allowNewMemberHistory !== false,
    lastMessagePreview: `${ownerName} created "${name}"`,
    lastMessageSenderName: ownerName,
    lastMessageAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(db.doc(`groups/${groupId}/members/${uid}`), {
    userId: uid,
    role: "owner",
    status: "active",
    unreadCount: 0,
    lastReadAt: FieldValue.serverTimestamp(),
    addedBy: uid,
    joinedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const memberId of memberIds) {
    batch.set(db.doc(`groups/${groupId}/members/${memberId}`), {
      userId: memberId,
      role: "member",
      status: "active",
      unreadCount: 1,
      lastReadAt: null,
      addedBy: uid,
      joinedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const sysMsgId = `sys_${Date.now()}`;
  batch.set(db.doc(`groups/${groupId}/messages/${sysMsgId}`), {
    id: sysMsgId,
    clientId: sysMsgId,
    groupId,
    senderId: uid,
    senderName: ownerName,
    content: `${ownerName} created this group with ${memberIds.length + 1} members`,
    mediaType: "text",
    isSystem: true,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();
  return { groupId, memberCount: memberIds.length + 1 };
});

/**
 * Adds a member to an existing group while enforcing group permissions.
 */
export const addGroupMember = onCall(async (request) => {
  const uid = requireUid(request.auth);
  const groupId = assertSafeId(request.data?.groupId, "groupId");
  const targetUserId = assertSafeId(request.data?.targetUserId, "targetUserId");

  const [groupSnap, actorSnap] = await Promise.all([
    db.doc(`groups/${groupId}`).get(),
    db.doc(`groups/${groupId}/members/${uid}`).get(),
  ]);

  if (!groupSnap.exists) {
    throw new HttpsError("not-found", "Group not found.");
  }
  const actor = actorSnap.data();
  if (!actorSnap.exists || actor?.status !== "active") {
    throw new HttpsError("permission-denied", "Active group membership required.");
  }
  const isAdmin = actor.role === "owner" || actor.role === "admin";
  if (!isAdmin && groupSnap.data()?.allowMemberAdd !== true) {
    throw new HttpsError("permission-denied", "Only admins can add members to this group.");
  }

  await db.doc(`groups/${groupId}/members/${targetUserId}`).set(
    {
      userId: targetUserId,
      role: "member",
      status: "active",
      unreadCount: 1,
      addedBy: uid,
      joinedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { ok: true, groupId, targetUserId };
});

/**
 * Mints a short-lived LiveKit room access token strictly on the server.
 * Verifies the caller is authorized for the referenced call record before issuing a token.
 */
export const mintLiveKitToken = onCall(
  { secrets: [LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET] },
  async (request) => {
    const uid = requireUid(request.auth);
    const callId = request.data?.callId ? assertSafeId(request.data.callId, "callId") : null;
    const roomName = assertSafeId(request.data?.roomName, "roomName");
    const participantName = String(request.data?.participantName || uid).slice(0, 80);

    if (callId) {
      const callSnap = await db.doc(`calls/${callId}`).get();
      if (!callSnap.exists) {
        throw new HttpsError("not-found", "Call record not found.");
      }
      const callData = callSnap.data() || {};
      const callees: string[] = Array.isArray(callData.calleeIds) ? callData.calleeIds : [];
      if (callData.callerId !== uid && !callees.includes(uid)) {
        throw new HttpsError("permission-denied", "You are not a participant in this call.");
      }
    }

    const serverUrl = LIVEKIT_URL.value().trim();
    const apiKey = LIVEKIT_API_KEY.value().trim();
    const apiSecret = LIVEKIT_API_SECRET.value().trim();
    if (!serverUrl || !apiKey || !apiSecret) {
      throw new HttpsError("failed-precondition", "LiveKit secrets are not configured.");
    }

    const at = new AccessToken(apiKey, apiSecret, {
      identity: uid,
      name: participantName,
      ttl: 1800,
    });
    at.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    return {
      token: await at.toJwt(),
      serverUrl,
      expiresInSeconds: 1800,
    };
  },
);

/**
 * Privacy-safe OneSignal dispatch helper.
 * NEVER sends private message bodies, drafts, or voice note contents.
 */
async function sendGenericOneSignalPush(params: {
  appId: string;
  restApiKey: string;
  externalUserIds: string[];
  headings: string;
  contents: string;
  data: Record<string, string>;
}): Promise<void> {
  if (!params.appId || !params.restApiKey || params.externalUserIds.length === 0) return;

  const res = await fetch("https://api.onesignal.com/notifications", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Key ${params.restApiKey}`,
    },
    body: JSON.stringify({
      app_id: params.appId,
      target_channel: "push",
      include_aliases: {
        external_id: params.externalUserIds.slice(0, 200),
      },
      headings: { en: params.headings },
      contents: { en: params.contents },
      data: params.data,
    }),
  });
  if (!res.ok) {
    console.warn("[OneSignal] Push dispatch returned status:", res.status);
  }
}

export const onDirectMessageCreated = onDocumentCreated(
  {
    document: "conversations/{convId}/messages/{messageId}",
    secrets: [ONESIGNAL_APP_ID, ONESIGNAL_REST_API_KEY],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data?.recipientId || !data?.senderId) return;
    const convId = event.params.convId;

    await sendGenericOneSignalPush({
      appId: ONESIGNAL_APP_ID.value().trim(),
      restApiKey: ONESIGNAL_REST_API_KEY.value().trim(),
      externalUserIds: [String(data.recipientId)],
      headings: "Flick",
      contents:
        data.mediaType === "audio"
          ? "Sent you a voice note"
          : data.mediaType === "image"
            ? "Sent you a photo"
            : data.mediaType === "video"
              ? "Sent you a video"
              : "New message on Flick",
      data: {
        type: "dm",
        conversationId: convId,
        messageId: event.params.messageId,
      },
    });
  },
);

export const onGroupMessageCreated = onDocumentCreated(
  {
    document: "groups/{groupId}/messages/{messageId}",
    secrets: [ONESIGNAL_APP_ID, ONESIGNAL_REST_API_KEY],
  },
  async (event) => {
    const data = event.data?.data();
    if (!data?.senderId || data.isSystem) return;
    const groupId = event.params.groupId;

    const [groupSnap, membersSnap] = await Promise.all([
      db.doc(`groups/${groupId}`).get(),
      db.collection(`groups/${groupId}/members`).where("status", "==", "active").get(),
    ]);

    const recipientIds = membersSnap.docs
      .map((d) => d.id)
      .filter((id) => id !== String(data.senderId));

    const groupName = String(groupSnap.data()?.name || "Group");
    await sendGenericOneSignalPush({
      appId: ONESIGNAL_APP_ID.value().trim(),
      restApiKey: ONESIGNAL_REST_API_KEY.value().trim(),
      externalUserIds: recipientIds,
      headings: groupName.slice(0, 80),
      contents: "New group message on Flick",
      data: {
        type: "group",
        groupId,
        messageId: event.params.messageId,
      },
    });
  },
);
