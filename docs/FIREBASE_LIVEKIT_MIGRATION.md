# Flick Architecture Upgrade: Firebase Messaging & LiveKit Calling

## 1. Existing vs. Target Architecture

| Layer | Existing (Before) | Target (Implemented in Code) |
| --- | --- | --- |
| Direct Messages | Supabase Postgres (`public.messages`) with blocking DB trigger `Only message read and delivery status can be updated` | Cloud Firestore `/conversations/{convId}/messages/{messageId}` with persistent multi-tab IndexedDB offline cache (`src/lib/firebase/messagingRepo.ts`) |
| Groups & Membership | Partial Supabase RPC / missing manual SQL migration (`10 members saved`) | Cloud Firestore `/groups/{groupId}`, `/members/{uid}`, `/messages/{messageId}` with atomic `writeBatch` creation & RBAC rules (`src/lib/firebase/groupsRepo.ts`) |
| Edit / Delete | Blocked by Supabase trigger | Sender edit & delete-for-everyone inside 5-minute server-time window (`request.time <= createdAt + 5m`) + per-user `deletions/{uid}_{msgId}` tombstones |
| Media Attachments | Supabase Storage | Firebase Storage (`dm-media/`, `group-media/`, 25 MB limit, `storage.rules`) |
| Calling Media / TURN | STUN-only WebRTC (`RTCPeerConnection` fails across symmetric NAT / mobile carriers) | LiveKit SFU + managed TURN/TLS (`src/lib/livekit/livekitCallEngine.ts`) with server-side token minting (`src/server/livekitTokenHandler.ts`, `api/livekit/token.ts`, `functions/src/index.ts`) |
| Push Notifications | OneSignal + FCM | Preserved; Cloud Functions Firestore triggers dispatch **generic** push alerts with **zero private message bodies** |

**Firebase Project ID** (verified consistent in `src/lib/firebaseAuth.ts` and `android/app/google-services.json`): `gen-lang-client-0982710068` (`com.faratech.flick`).

---

## 2. Environment Variable Separation

| Variable | Scope | Where Used | Purpose |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | Frontend-public | Browser / APK | Legacy auth, posts, stories, feed, fallback DMs |
| `VITE_SUPABASE_ANON_KEY` | Frontend-public | Browser / APK | Legacy Supabase client (RLS enforced) |
| `VITE_FIREBASE_*` (project config) | Frontend-public | Browser / APK | Firebase Web SDK (security enforced by `firestore.rules`) |
| `LIVEKIT_URL` | **Server-only** | Vite middleware, Vercel API, Cloud Functions Secrets | `wss://<project>.livekit.cloud` or self-hosted LiveKit WSS |
| `LIVEKIT_API_KEY` | **Server-only** | Vite middleware, Vercel API, Cloud Functions Secrets | Token signing key (never sent to client) |
| `LIVEKIT_API_SECRET` | **Server-only** | Vite middleware, Vercel API, Cloud Functions Secrets | Token signing secret (never sent to client) |
| `ONESIGNAL_APP_ID` | Server / Secret | Cloud Functions Secrets | OneSignal app ID for generic push alerts |
| `ONESIGNAL_REST_API_KEY` | **Server-only** | Cloud Functions Secrets | OneSignal server push key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server / CLI only** | `scripts/migrate-supabase-to-firebase.ts` | Read-only export during staged migration |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | **Server / CLI only** | `scripts/migrate-supabase-to-firebase.ts` | Admin write access during staged migration |

---

## 3. Staged Migration & Rollback Strategy

No Supabase data is deleted by this upgrade. Follow these stages:

1. **Stage A — Provision & Deploy Rules (pending user confirmation in AI Studio Firebase UI)**:
   - Confirm the Firebase setup card so `ProvisionFirebase` can provision Firestore on `gen-lang-client-0982710068`.
   - Review `firestore.rules`, `storage.rules`, and `security_spec.md`.
   - Deploy rules: `firebase deploy --only firestore:rules,storage`.
2. **Stage B — Deploy Cloud Functions & Secrets**:
   - `cd functions && npm install && npm run build`
   - Set secrets:
     - `firebase functions:secrets:set LIVEKIT_URL`
     - `firebase functions:secrets:set LIVEKIT_API_KEY`
     - `firebase functions:secrets:set LIVEKIT_API_SECRET`
     - `firebase functions:secrets:set ONESIGNAL_APP_ID`
     - `firebase functions:secrets:set ONESIGNAL_REST_API_KEY`
   - Deploy: `firebase deploy --only functions`.
3. **Stage C — Dry-Run & Execute Data Migration**:
   - `npx tsx scripts/migrate-supabase-to-firebase.ts` (dry run — prints counts, writes nothing).
   - Verify counts match Supabase, then run `npx tsx scripts/migrate-supabase-to-firebase.ts --apply`.
   - Re-running is safe (idempotent `merge: true` preserving original IDs and timestamps).
4. **Stage D — Dual-Read / Feature Flag Cutover & Rollback**:
   - Verify DM send, offline retry, edit (<5m), delete-for-everyone, delete-for-me, and group creation on staging users.
   - **Rollback**: Because Supabase rows remain untouched, switching the client flag back to Supabase restores the prior messaging path immediately without data loss.

---

## 4. Remaining Supabase Dependencies

Until full auth/content migration is explicitly planned, these remain on Supabase:
- Primary user authentication & session tokens (`src/lib/supabase.ts` / `auth`).
- Feed posts, comments, likes, follows, and disappearing stories.
- News Wire metadata & existing user profiles.
- Legacy DM/call fallback while `LIVEKIT_*` secrets and Firestore provisioning are pending.

---

## 5. LiveKit Cloud vs. Self-Hosted TURN

- **Recommended (Managed TURN/TLS)**: Create a **LiveKit Cloud** project. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` in Vercel environment variables AND Firebase Cloud Functions Secrets. LiveKit Cloud automatically supplies global SFU + TURN/TLS relay on port 443.
- **Self-Hosted Alternative**: Deploy `livekit-server` with an embedded or external `coturn` instance configured with TLS certificates on port 443/5349 and point `LIVEKIT_URL` at it.

---

## 6. Physical Multi-Device Android Test Checklist

These tests **could not** be executed in the cloud build container and must be run on real Android devices before broad rollout:
- [ ] Cold-start APK with `google-services.json` intact — verify Firebase Auth/Firestore offline cache initializes without crashing.
- [ ] Send DM on Wi-Fi → toggle Airplane Mode → queue 2 messages → reconnect → verify no duplicates (`clientId` idempotency) and green Delivered/Opened ticks.
- [ ] Edit DM within 5 min → verify instant sync on peer device; attempt edit after 5 min → verify clean denial message.
- [ ] Delete-for-me hides only locally; delete-for-everyone scrubs text & media on both devices.
- [ ] Create group with 10 members → creator enters group chat immediately; non-member blocked from reading.
- [ ] Voice & video call across **Wi-Fi ↔ 4G/5G cellular NAT** using LiveKit Cloud TURN relay; verify audio route (earpiece/speaker/Bluetooth), mute, camera flip, backgrounding, and real `connecting` → `connected` transition.
- [ ] Killed-app OneSignal push tap deep-links directly into the thread or call screen with no private message body leaked in push payload.
