# Flick Messaging & LiveKit Firestore Security Specification

## 1. Core Data Invariants
1. **Master Gate Membership**: No user can read, list, create, update, or delete messages under `/groups/{groupId}/messages` unless `/groups/{groupId}/members/{uid}` exists with `status == "active"`.
2. **DM Participant Isolation**: A 1:1 conversation under `/conversations/{convId}` always has `participantIds.size() == 2` and only those two UIDs may access the conversation, messages, or typing subcollection.
3. **5-Minute Sender Edit / Delete-for-Everyone Window**: Only `existing().senderId == request.auth.uid` may edit content or redact a message for everyone, and only when `request.time <= existing().createdAt + duration.value(5, 'm')`.
4. **Delete-for-Myself Isolation**: Tombstone records under `deletions/{deletionId}` can only be created, read, or deleted by `userId == request.auth.uid`, and never mutate another user's view.
5. **PII Split Collection**: `email` and push device tokens live exclusively in `/users/{userId}/private/info` (owner-only read/write), never in `/users/{userId}/public/profile`.
6. **Zero Secret / Zero Draft Leaks**: Typing documents store only `{userId, sessionId, isTyping, updatedAt}` — draft text is rejected by strict `hasOnly(...)`.
7. **LiveKit Authorization**: Only `callerId` or UIDs in `calleeIds` may read or update `/calls/{callId}`; access tokens are minted exclusively server-side with `LIVEKIT_API_SECRET`.
8. **Temporal Integrity**: `createdAt` and `updatedAt` are validated strictly against `request.time` on writes; `createdAt`, `senderId`, `clientId`, `ownerId`, and `participantIds` are immutable after create.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Identity Spoofing (DM)**: User A sends a DM with `senderId: "userB"`.
2. **Shadow Field Injection (Profile)**: User A writes `users/userA/public/profile` with extra ghost field `isVerified: true` or `role: "admin"`.
3. **Expired Edit (>5 min)**: User A attempts to edit their own DM 6 minutes after `createdAt`.
4. **Non-Sender Edit**: User B attempts to edit `content` on User A's DM inside the 5-minute window.
5. **Non-Sender Delete-for-Everyone**: User B attempts to set `deletedForEveryoneAt` on User A's DM.
6. **Cross-User Tombstone Read/Write**: User B attempts to create a `deletions` tombstone with `userId: "userA"`.
7. **Non-Member Group Message**: User C (not in `/groups/g1/members`) attempts to read or post to `/groups/g1/messages`.
8. **Removed Member Access**: User B (`status == "removed"`) attempts to read `/groups/g1/messages`.
9. **Self-Promotion in Group**: Regular member attempts to update their own `/groups/g1/members/{uid}` doc to `role: "owner"`.
10. **PII Leak Read**: User B attempts to `get` `/users/userA/private/info`.
11. **Draft Leak in Typing**: User A writes `/conversations/c1/typing/userA` with extra field `draft: "secret text"`.
12. **Call Hijack**: User C (neither `callerId` nor in `calleeIds`) attempts to read or update `/calls/call1`.
