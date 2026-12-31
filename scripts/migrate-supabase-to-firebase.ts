/**
 * Staged, idempotent Supabase -> Cloud Firestore migration script for Flick.
 *
 * SAFETY DEFAULTS:
 * - Runs in DRY-RUN mode unless `--apply` is explicitly passed.
 * - NEVER deletes or modifies any Supabase records.
 * - Preserves original message IDs, group IDs, timestamps, ownership, and memberships.
 *
 * Required env vars (server-only — NEVER commit or put in VITE_*):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   FIREBASE_SERVICE_ACCOUNT_JSON  (or GOOGLE_APPLICATION_CREDENTIALS pointing to JSON file)
 *
 * Usage:
 *   npx tsx scripts/migrate-supabase-to-firebase.ts            # dry run
 *   npx tsx scripts/migrate-supabase-to-firebase.ts --apply    # write to Firestore
 */

import { createClient } from "@supabase/supabase-js";
import { initializeApp, applicationDefault, cert } from "firebase-admin/app";
import { getFirestore, Timestamp, type WriteBatch } from "firebase-admin/firestore";

const APPLY = process.argv.includes("--apply");
const PAGE_SIZE = 250;

function toTimestamp(iso?: string | null): Timestamp {
  if (!iso) return Timestamp.now();
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? Timestamp.fromMillis(parsed) : Timestamp.now();
}

function buildConversationId(a: string, b: string): string {
  return [a, b].sort().join("__");
}

function initAdminFirestore() {
  const inlineJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (inlineJson) {
    initializeApp({ credential: cert(JSON.parse(inlineJson)) });
  } else {
    initializeApp({ credential: applicationDefault() });
  }
  return getFirestore();
}

async function flushBatch(batch: WriteBatch, pendingOps: number): Promise<void> {
  if (pendingOps === 0) return;
  if (APPLY) {
    await batch.commit();
  }
}

async function migrateProfiles(
  supabase: ReturnType<typeof createClient>,
  db: ReturnType<typeof getFirestore>,
) {
  let offset = 0;
  let migrated = 0;
  while (true) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, full_name, avatar_url, updated_at")
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`profiles fetch failed: ${error.message}`);
    if (!data?.length) break;

    const batch = db.batch();
    let ops = 0;
    for (const p of data) {
      const uid = String(p.id);
      batch.set(
        db.doc(`users/${uid}/public/profile`),
        {
          uid,
          supabaseUserId: uid,
          handle: String(p.username || uid.slice(0, 12)).slice(0, 64),
          displayName: String(p.full_name || p.username || "Flicker").slice(0, 100),
          avatarUrl: p.avatar_url || null,
          updatedAt: toTimestamp(p.updated_at),
        },
        { merge: true },
      );
      ops++;
      migrated++;
    }
    await flushBatch(batch, ops);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  console.log(`[migrate] profiles: ${migrated} (${APPLY ? "applied" : "dry-run"})`);
}

async function migrateDirectMessages(
  supabase: ReturnType<typeof createClient>,
  db: ReturnType<typeof getFirestore>,
) {
  let offset = 0;
  let migrated = 0;
  const convSummaries = new Map<
    string,
    {
      participantIds: [string, string];
      lastMessageId: string;
      lastMessageSenderId: string;
      lastMessagePreview: string;
      lastMessageType: string;
      lastMessageAt: Timestamp;
    }
  >();

  while (true) {
    const { data, error } = await supabase
      .from("messages")
      .select(
        "id, sender_id, recipient_id, content, media_url, media_type, status, delivered_at, read_at, edited_at, deleted_at, created_at",
      )
      .order("created_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`messages fetch failed: ${error.message}`);
    if (!data?.length) break;

    const batch = db.batch();
    let ops = 0;
    for (const m of data) {
      if (!m.sender_id || !m.recipient_id || !m.id) continue;
      const convId = buildConversationId(String(m.sender_id), String(m.recipient_id));
      const msgId = String(m.id);
      const createdAt = toTimestamp(m.created_at);
      const allowedMedia = [
        "none",
        "text",
        "image",
        "video",
        "audio",
        "file",
        "fashion_look",
        "call",
      ];
      const mediaType = allowedMedia.includes(String(m.media_type))
        ? String(m.media_type)
        : m.media_url
          ? "file"
          : "text";

      batch.set(
        db.doc(`conversations/${convId}/messages/${msgId}`),
        {
          id: msgId,
          clientId: msgId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128),
          senderId: String(m.sender_id),
          recipientId: String(m.recipient_id),
          content: m.deleted_at ? null : m.content ? String(m.content).slice(0, 8000) : null,
          mediaType: m.deleted_at ? "none" : mediaType,
          mediaUrl: m.deleted_at ? null : m.media_url || null,
          status: m.deleted_at
            ? "deleted"
            : m.read_at
              ? "read"
              : m.delivered_at
                ? "delivered"
                : "sent",
          deliveredAt: m.delivered_at ? toTimestamp(m.delivered_at) : null,
          readAt: m.read_at ? toTimestamp(m.read_at) : null,
          editedAt: m.edited_at ? toTimestamp(m.edited_at) : null,
          deletedForEveryoneAt: m.deleted_at ? toTimestamp(m.deleted_at) : null,
          deletedForEveryoneBy: m.deleted_at ? String(m.sender_id) : null,
          createdAt,
          updatedAt: createdAt,
        },
        { merge: true },
      );

      convSummaries.set(convId, {
        participantIds: [String(m.sender_id), String(m.recipient_id)].sort() as [string, string],
        lastMessageId: msgId,
        lastMessageSenderId: String(m.sender_id),
        lastMessagePreview: m.deleted_at
          ? "Message deleted"
          : String(m.content || mediaType).slice(0, 280),
        lastMessageType: ["text", "image", "video", "audio", "file", "call", "deleted"].includes(
          mediaType,
        )
          ? mediaType
          : "text",
        lastMessageAt: createdAt,
      });

      ops++;
      migrated++;
    }
    await flushBatch(batch, ops);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  // Write conversation summary + inbox pointers
  let summaryOps = 0;
  let summaryBatch = db.batch();
  for (const [convId, s] of convSummaries.entries()) {
    summaryBatch.set(
      db.doc(`conversations/${convId}`),
      {
        id: convId,
        participantIds: s.participantIds,
        lastMessageId: s.lastMessageId,
        lastMessageSenderId: s.lastMessageSenderId,
        lastMessagePreview: s.lastMessagePreview,
        lastMessageType: s.lastMessageType,
        lastMessageAt: s.lastMessageAt,
        createdAt: s.lastMessageAt,
        updatedAt: s.lastMessageAt,
      },
      { merge: true },
    );
    summaryOps++;
    for (const uid of s.participantIds) {
      const peerId = s.participantIds[0] === uid ? s.participantIds[1] : s.participantIds[0];
      summaryBatch.set(
        db.doc(`users/${uid}/inbox/${convId}`),
        {
          id: convId,
          kind: "dm",
          peerId,
          lastMessagePreview: s.lastMessagePreview,
          lastMessageType: s.lastMessageType,
          lastMessageSenderId: s.lastMessageSenderId,
          unreadCount: 0,
          lastMessageAt: s.lastMessageAt,
          updatedAt: s.lastMessageAt,
        },
        { merge: true },
      );
      summaryOps++;
    }
    if (summaryOps >= 400) {
      await flushBatch(summaryBatch, summaryOps);
      summaryBatch = db.batch();
      summaryOps = 0;
    }
  }
  await flushBatch(summaryBatch, summaryOps);
  console.log(
    `[migrate] messages: ${migrated}, conversations: ${convSummaries.size} (${APPLY ? "applied" : "dry-run"})`,
  );
}

async function migrateGroups(
  supabase: ReturnType<typeof createClient>,
  db: ReturnType<typeof getFirestore>,
) {
  const { data: groups, error: groupErr } = await supabase
    .from("groups")
    .select("id, name, description, avatar_emoji, avatar_url, owner_id, created_at, updated_at");
  if (groupErr) {
    console.warn(`[migrate] skipping groups (table missing or unreadable): ${groupErr.message}`);
    return;
  }

  let groupCount = 0;
  let memberCount = 0;
  let msgCount = 0;

  for (const g of groups || []) {
    const groupId = String(g.id);
    const createdAt = toTimestamp(g.created_at);
    const updatedAt = toTimestamp(g.updated_at || g.created_at);

    if (APPLY) {
      await db.doc(`groups/${groupId}`).set(
        {
          id: groupId,
          name: String(g.name || "Group").slice(0, 80),
          description: String(g.description || "").slice(0, 500),
          avatarEmoji: String(g.avatar_emoji || "👥").slice(0, 16),
          avatarUrl: g.avatar_url || null,
          ownerId: String(g.owner_id),
          allowMemberAdd: true,
          allowMemberEditInfo: false,
          allowMemberSend: true,
          allowNewMemberHistory: true,
          createdAt,
          updatedAt,
        },
        { merge: true },
      );
    }
    groupCount++;

    const { data: members } = await supabase
      .from("group_members")
      .select("user_id, role, status, joined_at")
      .eq("group_id", groupId);
    if (members?.length) {
      const mBatch = db.batch();
      let ops = 0;
      for (const mem of members) {
        const uid = String(mem.user_id);
        mBatch.set(
          db.doc(`groups/${groupId}/members/${uid}`),
          {
            userId: uid,
            role: ["owner", "admin", "member"].includes(String(mem.role))
              ? String(mem.role)
              : uid === String(g.owner_id)
                ? "owner"
                : "member",
            status: ["active", "left", "removed"].includes(String(mem.status))
              ? String(mem.status)
              : "active",
            unreadCount: 0,
            joinedAt: toTimestamp(mem.joined_at),
            updatedAt: toTimestamp(mem.joined_at),
          },
          { merge: true },
        );
        ops++;
        memberCount++;
      }
      await flushBatch(mBatch, ops);
    }

    const { data: gMsgs } = await supabase
      .from("group_messages")
      .select("id, sender_id, content, media_url, media_type, edited_at, deleted_at, created_at")
      .eq("group_id", groupId)
      .order("created_at", { ascending: true });
    if (gMsgs?.length) {
      let msgBatch = db.batch();
      let ops = 0;
      for (const gm of gMsgs) {
        const msgId = String(gm.id);
        const ts = toTimestamp(gm.created_at);
        msgBatch.set(
          db.doc(`groups/${groupId}/messages/${msgId}`),
          {
            id: msgId,
            clientId: msgId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128),
            groupId,
            senderId: String(gm.sender_id),
            content: gm.deleted_at ? null : gm.content ? String(gm.content).slice(0, 8000) : null,
            mediaType: gm.deleted_at ? "none" : gm.media_type || "text",
            mediaUrl: gm.deleted_at ? null : gm.media_url || null,
            editedAt: gm.edited_at ? toTimestamp(gm.edited_at) : null,
            deletedForEveryoneAt: gm.deleted_at ? toTimestamp(gm.deleted_at) : null,
            deletedForEveryoneBy: gm.deleted_at ? String(gm.sender_id) : null,
            createdAt: ts,
            updatedAt: ts,
          },
          { merge: true },
        );
        ops++;
        msgCount++;
        if (ops >= 400) {
          await flushBatch(msgBatch, ops);
          msgBatch = db.batch();
          ops = 0;
        }
      }
      await flushBatch(msgBatch, ops);
    }
  }

  console.log(
    `[migrate] groups: ${groupCount}, members: ${memberCount}, group_messages: ${msgCount} (${APPLY ? "applied" : "dry-run"})`,
  );
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
    process.exit(1);
  }
  console.log(
    `=== Flick Supabase -> Firestore Migration (${APPLY ? "APPLY MODE" : "DRY RUN — no writes"}) ===`,
  );
  const supabase = createClient(supabaseUrl, serviceKey);
  const db = initAdminFirestore();

  await migrateProfiles(supabase, db);
  await migrateDirectMessages(supabase, db);
  await migrateGroups(supabase, db);
  console.log("Migration run complete.");
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
