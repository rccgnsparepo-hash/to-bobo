# Flick Cloud Migration Architecture & Rollback Guide

## 1. Current Provisioning Status (Honest Report)
- **`ProvisionFirebase` RPC attempted against existing project `gen-lang-client-0982710068`**:
  Returned: **`GraphQL errors: The caller does not have permission`**.
- **Why**: The AI Studio account (`rccgnsparepo@gmail.com`) does not currently have owner/provisioning access to `gen-lang-client-0982710068` (the project ID referenced in `src/lib/firebaseAuth.ts` and `android/app/google-services.json`).
- **Action needed from you**: Either:
  1. Grant owner/editor access on `gen-lang-client-0982710068` and retry Firebase setup, **OR**
  2. Tell me the exact Firebase project ID you own (or ask me to provision a new Firebase project under your current Google account).
- Existing `android/app/google-services.json` (1,912 bytes) and live Supabase chats/users were **NOT overwritten or deleted**.

## 2. LiveKit Calling Status
- Installed **`livekit-client`** (frontend) and **`livekit-server-sdk`** (server-only).
- Added secure server-side token generator at:
  - `src/server/livekitTokenHandler.ts` (Vite dev/preview middleware)
  - `api/livekit/token.ts` (Vercel serverless function)
- Wired `LiveKitCallController` (`src/lib/livekit/livekitCallEngine.ts`) into `src/lib/callSessionManager.ts` as the **primary transport** whenever server LiveKit env vars are configured.
- **Required server-only environment variables** (never prefix with `VITE_`):
  - `LIVEKIT_URL` (e.g., `wss://<your-project>.livekit.cloud`)
  - `LIVEKIT_API_KEY`
  - `LIVEKIT_API_SECRET`
- **No secrets are hardcoded in the APK, web bundle, or repo.** If these env vars are missing, `/api/livekit/token` cleanly returns `503` and Flick falls back to the existing WebRTC path with relay diagnostics.

## 3. Complete Audit of Remaining Supabase Dependencies
| Table / Bucket | Usage Count (`src/`) | Migration Target |
|---|---|---|
| `user_settings` | 52 | Firestore `/users/{uid}/private/settings` |
| `profiles` | 50 | Firestore `/users/{uid}` (public) |
| `posts`, `comments`, `likes`, `reshares`, `saved_posts`, `stories` | 91 | Phase 3 (keep on Supabase during chat migration) |
| `messages`, `dm-media` | 35 | **Phase 1 — Firestore `/conversations/{id}/messages` + Firebase Storage** |
| `groups`, `group_members`, `group_messages`, `group-media`, `group_message_*` | 24 | **Phase 1 — Firestore `/conversations/{id}` + `/members` + `/messages`** |
| `notifications`, `muted_chats`, `chat_settings`, `privacy_settings` | 30 | **Phase 2 — Firestore + OneSignal Cloud Functions** |

## 4. Staged Migration & Zero-Data-Loss Rollback Plan
1. **Stage 0 (Current)**: Fix immediate UI bugs, ship LiveKit code + server token endpoint, prepare `firebase-blueprint.json` + `DRAFT_firestore.rules` + `security_spec.md`. Supabase remains untouched so zero users lose data.
2. **Stage 1 (After Firebase project access is granted)**: Provision Firestore + deploy `firestore.rules` + Firebase Storage rules. Enable dual-write identity mapping (`supabaseUid` → `firebaseUid`) so existing users never have to create new accounts.
3. **Stage 2 (Backfill & Verify)**: Export Supabase `profiles`, `messages`, `groups`, `group_members`, `group_messages`, and media URLs via service-role script (requires your Supabase service role key + Firebase Admin service account run outside the browser). Verify counts, timestamps, and ownership checksums against source.
4. **Stage 3 (Cutover)**: Switch chat reads/writes to Firestore (`persistentLocalCache` + existing IndexedDB media blob queue) and deploy LiveKit Cloud env vars.
5. **Stage 4 (Rollback)**: Because Supabase data is kept read-only intact through Stage 3, reverting the feature flag immediately rolls back to Supabase without data loss.

## 5. Self-Hosted LiveKit Requirements (If Not Using LiveKit Cloud)
If you choose self-hosted LiveKit instead of LiveKit Cloud:
- Public Linux VM with domain + TLS certificate (`wss://livekit.yourdomain.com`)
- Open ports: `7880/tcp`, `7881/tcp`, `50000-60000/udp`, and embedded TURN/TLS (`443/tcp` or `5349/tcp`, `3478/udp`)
- Redis for multi-node clustering (optional for single node)
- Monitoring & health alerts on CPU, memory, and TURN relay bandwidth.
