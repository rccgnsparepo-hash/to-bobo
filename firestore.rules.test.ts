/**
 * Firestore Security Rules test suite covering all 12 "Dirty Dozen" adversarial payloads
 * documented in security_spec.md.
 *
 * Run against the Firebase Local Emulator:
 *   firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 *
 * Requires devDependency: @firebase/rules-unit-testing
 */

import fs from "node:fs";
import path from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";

let testEnv: RulesTestEnvironment;

export async function setupRulesEnv() {
  testEnv = await initializeTestEnvironment({
    projectId: "gen-lang-client-0982710068",
    firestore: {
      rules: fs.readFileSync(path.resolve(__dirname, "firestore.rules"), "utf8"),
    },
  });
}

export async function runDirtyDozenChecks() {
  await setupRulesEnv();
  try {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "conversations/userA__userB"), {
        id: "userA__userB",
        participantIds: ["userA", "userB"],
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "conversations/userA__userB/messages/msg_recent"), {
        id: "msg_recent",
        clientId: "msg_recent",
        senderId: "userA",
        recipientId: "userB",
        content: "hello",
        mediaType: "text",
        status: "sent",
        deletedForEveryoneAt: null,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "conversations/userA__userB/messages/msg_old"), {
        id: "msg_old",
        clientId: "msg_old",
        senderId: "userA",
        recipientId: "userB",
        content: "old message",
        mediaType: "text",
        status: "sent",
        deletedForEveryoneAt: null,
        createdAt: Timestamp.fromMillis(Date.now() - 10 * 60 * 1000),
        updatedAt: Timestamp.fromMillis(Date.now() - 10 * 60 * 1000),
      });
      await setDoc(doc(db, "users/userA/private/info"), {
        uid: "userA",
        email: "usera@example.com",
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "groups/g1"), {
        id: "g1",
        name: "Flick Core",
        ownerId: "userA",
        allowMemberAdd: true,
        allowMemberSend: true,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "groups/g1/members/userA"), {
        userId: "userA",
        role: "owner",
        status: "active",
        joinedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "groups/g1/members/userB"), {
        userId: "userB",
        role: "member",
        status: "active",
        joinedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "groups/g1/members/userR"), {
        userId: "userR",
        role: "member",
        status: "removed",
        joinedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(db, "calls/call1"), {
        callId: "call1",
        roomName: "room_1",
        callerId: "userA",
        calleeIds: ["userB"],
        callType: "video",
        status: "ringing",
        createdAt: Timestamp.now(),
      });
    });

    const userA = testEnv.authenticatedContext("userA").firestore();
    const userB = testEnv.authenticatedContext("userB").firestore();
    const userC = testEnv.authenticatedContext("userC").firestore();
    const userR = testEnv.authenticatedContext("userR").firestore();

    // 1. Identity Spoofing (DM)
    await assertFails(
      setDoc(doc(userA, "conversations/userA__userB/messages/spoof1"), {
        id: "spoof1",
        clientId: "spoof1",
        senderId: "userB",
        recipientId: "userA",
        content: "spoofed",
        mediaType: "text",
        status: "sent",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 2. Shadow Field Injection (Profile)
    await assertFails(
      setDoc(doc(userA, "users/userA/public/profile"), {
        uid: "userA",
        handle: "alice",
        displayName: "Alice",
        isVerified: true,
        updatedAt: serverTimestamp(),
      }),
    );

    // 3. Expired Edit (>5 min)
    await assertFails(
      updateDoc(doc(userA, "conversations/userA__userB/messages/msg_old"), {
        content: "too late",
        editedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 4. Non-Sender Edit
    await assertFails(
      updateDoc(doc(userB, "conversations/userA__userB/messages/msg_recent"), {
        content: "hijacked edit",
        editedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 5. Non-Sender Delete-for-Everyone
    await assertFails(
      updateDoc(doc(userB, "conversations/userA__userB/messages/msg_recent"), {
        content: null,
        status: "deleted",
        deletedForEveryoneAt: serverTimestamp(),
        deletedForEveryoneBy: "userB",
        updatedAt: serverTimestamp(),
      }),
    );

    // 6. Cross-User Tombstone Write
    await assertFails(
      setDoc(doc(userB, "conversations/userA__userB/deletions/userA_msg_recent"), {
        userId: "userA",
        messageId: "msg_recent",
        deletedAt: serverTimestamp(),
      }),
    );

    // 7. Non-Member Group Message
    await assertFails(
      setDoc(doc(userC, "groups/g1/messages/intruder1"), {
        id: "intruder1",
        clientId: "intruder1",
        groupId: "g1",
        senderId: "userC",
        content: "let me in",
        mediaType: "text",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );

    // 8. Removed Member Access
    await assertFails(getDoc(doc(userR, "groups/g1/messages/any")));

    // 9. Self-Promotion in Group
    await assertFails(
      updateDoc(doc(userB, "groups/g1/members/userB"), {
        role: "owner",
        updatedAt: serverTimestamp(),
      }),
    );

    // 10. PII Leak Read
    await assertFails(getDoc(doc(userB, "users/userA/private/info")));

    // 11. Draft Leak in Typing
    await assertFails(
      setDoc(doc(userA, "conversations/userA__userB/typing/userA"), {
        userId: "userA",
        sessionId: "sess1",
        isTyping: true,
        draft: "secret unsent draft",
        updatedAt: serverTimestamp(),
      }),
    );

    // 12. Call Hijack
    await assertFails(getDoc(doc(userC, "calls/call1")));

    // Positive sanity checks
    await assertSucceeds(
      updateDoc(doc(userA, "conversations/userA__userB/messages/msg_recent"), {
        content: "edited inside window",
        editedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertSucceeds(getDoc(doc(userB, "calls/call1")));
  } finally {
    await testEnv.cleanup();
  }
}
