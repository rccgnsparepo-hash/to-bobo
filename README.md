# Flick Platform Enhancements

This document outlines the major upgrade to Flick: Navigation Cleanup, Search & Explore, Privacy Center, Safety Tools & Moderation Queue, and Private Bookmarks.

---

## 1. Database Schema & RLS Policies

All new tables are defined in `supabase/migrations/20261104_flick_enhancements.sql`.

### Tables Created

| Table Name | Description | RLS Policy |
| :--- | :--- | :--- |
| `privacy_settings` | Stores per-user visibility, DM permissions, read receipts, and disappearing chat timer | `FOR ALL USING (auth.uid() = user_id)` (Strict user ownership) |
| `close_friends` | Private circle for close friends-only stories | `FOR ALL USING (auth.uid() = user_id)` |
| `user_blocks` | Bidirectional account blocks across feed, search, and DMs | `FOR ALL USING (auth.uid() = blocker_id)` |
| `user_mutes` | Mutes accounts from appearing in the muter's feed | `FOR ALL USING (auth.uid() = user_id)` |
| `muted_keywords` | Client and server keyword suppression list | `FOR ALL USING (auth.uid() = user_id)` |
| `moderation_reports` | Moderation queue for user reports with reasons and statuses | `SELECT USING (auth.uid() = reporter_id)`, `INSERT WITH CHECK (auth.uid() = reporter_id)` |
| `moderation_appeals` | One-time appeal tickets filed by users against moderation actions | `FOR ALL USING (auth.uid() = user_id)` |
| `bookmark_folders` | Custom bookmark collections (e.g., Tech, Memes, Vibes) | `FOR ALL USING (auth.uid() = user_id)` |
| `bookmarks` | Private saved flicks; never displayed or counted to external users | `FOR ALL USING (auth.uid() = user_id)` (Strictly isolated) |
| `account_deletion_requests` | 14-day grace period account deletion schedule | `FOR ALL USING (auth.uid() = user_id)` |

### Trigram & Full-Text Search Indexes
- `idx_posts_content_trgm`: PostgreSQL trigram index for substring and fuzzy post searching.
- `idx_profiles_handle_trgm`: Trigram index on username `@handle`.
- `idx_profiles_name_trgm`: Trigram index on user `display_name`.

---

## 2. Nav Cleanup
- **Sidebar Order**: Home, Explore, DMs, Profile, Notifications, Flick Games.
- **Lime `+` Button**: Single create entry on sidebar and mobile floating dock opening `CreateActionSheet` (bottom sheet on mobile, centered modal on desktop) with:
  - New post (algorithm feed composer)
  - Camera & Filters (real-time look styles & story composer)
  - Go live (live broadcast session with pulsing red dot)
  - Reserved slot for "Start a class" (disabled with *Coming Soon* indicator)
- **Tabs Refactored**:
  - "News" replaced by "Following" tab inside `Home.tsx` (`/?tab=following`).
  - "World" replaced by "Discover" tab inside `/explore`.
  - "Me" renamed to "Profile".
- **Unread Count Badges**:
  - DMs and Notifications formatted as numbers `1` through `9`, and `9+` when count exceeds 9.
- **Mobile 5-Item Dock**:
  - `Home`, `Explore`, `+`, `DMs`, `Profile`.
  - Notifications bell in the top mobile navigation bar with dynamic unread badge.
- **Accessibility**: Full keyboard navigation with `focus-visible:ring-2 focus-visible:ring-snap` rings and explicit `aria-label` attributes.

---

## 3. Search & Explore (`/explore`)
- Sticky search bar with 250ms debounce and active tab filters: **Top**, **People**, **Posts**, **Tags**.
- On-device recent searches with one-tap "Clear" button.
- Empty state displays:
  - 24h Trending tags with growth velocity indicators.
  - Suggested accounts with transparent "Why am I seeing this?" attribution badges and inline follow actions.
  - Discover flicks feed.
- Blocked and muted accounts never appear in results. Private accounts show only display name and avatar with locked badge.
- Animated skeleton loading states, error states with retry, and plain-language empty states.

---

## 4. Privacy Center (`/settings/privacy`)
- Top summary card displaying real-time exposure status with one-tap "Make private" / "Make public" toggle.
- Direct message permissions: `Everyone`, `People I follow`, `No one`.
- Post & story visibility: `Public`, `Followers`, `Close friends`.
- Interactive Close Friends manager with search and one-tap member toggle.
- Read receipts and typing indicator switches.
- Explore search & suggestions discovery visibility toggle.
- Disappearing chat default timer: `Off`, `24 hours`, `7 days`, `30 days`.
- Blocked & Muted accounts manager with instant unblock / unmute.
- Muted keyword manager with word boundary detection in feed posts.
- Async JSON data archive download generator.
- Account deletion with 14-day grace period and cancellation capability.

---

## 5. Safety Tools & Moderation Queue
- Contextual reporting on posts, profiles, stories, and messages with reason selector (`spam`, `harassment`, `hate`, `self_harm`, `nudity`, `impersonation`, `other`) and optional context note.
- In-memory and persisted rate-limiting (max 5 reports per minute, max 20 follows per minute) with user-friendly retry timers.
- Role-gated admin moderation queue (`/admin/moderation`) allowing reviewers to dismiss, remove content, warn users, or suspend accounts.
- Automatic notifications to reporters upon ticket resolution.

---

## 6. Bookmarks (`/bookmarks`)
- One-tap private bookmark icon on every post card.
- Dedicated Bookmarks screen with real-time search within saved content.
- Custom collection folders with custom color tagging.
- Bulk selection and deletion mode with counter.
- Graceful placeholders for deleted posts or blocked authors with one-tap removal.

---

## 7. Environment & Setup

Run migrations in your Supabase SQL editor:
```bash
# Apply migrations:
supabase/migrations/20261104_flick_enhancements.sql
```

Development server:
```bash
npm run dev
```

Build production bundle:
```bash
npm run build
```

---

## 8. Real-time Typing Notifications & Chat Presence

Snapchat-style ephemeral real-time typing indicators and chat presence across Web/PWA, Electron (.exe), and Android (.apk/Capacitor).

### Surfaces
1. **Open Chat Thread**:
   - **Typing Bubble**: 18px border radius (`rounded-[18px] rounded-bl-sm`) with 28px avatar peeking from the bottom-left edge and animated three-dot wave (1.2s cycle). Fades/slides in (150ms) and out (200ms).
   - **Reduced Motion**: Automatically falls back to a static `"typing…"` label without dot wave for users with `prefers-reduced-motion: reduce`.
   - **Chat Presence Peek**: When the other member opens the chat, a pill slides into view at the bottom of the message thread featuring their avatar, a subtle `#b8ff00` lime dot, and `"is in chat"`.
   - **Group Chats**: Formats labels dynamically for 1 (*"Mira is typing…"*), 2 (*"Mira and Tobi are typing…"*), or 3+ participants (*"3 people are typing…"*) with screen-reader live announcements (`aria-live="polite"`).
2. **DM Conversations List**:
   - The conversation row's last-message preview snippet is temporarily replaced with `"typing…"` in `#b8ff00` (`text-snap`) with animated dots, reverting within 200ms after typing stops.
3. **Chat Header**:
   - Displays real-time typing indicators directly underneath the user or group name with subtle wave animation.

### Ephemeral Zero-Persistence Protocol
- **Transport**: Supabase Realtime broadcast channels partitioned per conversation (`chat-realtime:<conversation_id>`).
- **Events**:
  - `typing:start`: Dispatched on first keystroke after idle.
  - `typing:heartbeat`: Sent at most once every 3s while typing continues.
  - `typing:stop`: Dispatched immediately upon 4s of input inactivity, message submission, composer blur, clearing text to empty, chat exit, window hide, tab background, or app suspension.
  - `chat:open`: Dispatched when conversation view mounts.
  - `chat:close`: Dispatched when leaving thread or backgrounding app.
- **Payload Guarantee**:
  ```json
  {
    "conversation_id": "userA:userB",
    "sender_id": "userA",
    "event": "typing:start",
    "display_name": "Mira",
    "avatar_url": "https://..."
  }
  ```
  *Strict Guarantee*: Never sends draft text, character counts, keystroke timestamps, or input content. Zero database writes, zero log retention.

### Privacy & Reciprocal Rules
- **Privacy Center Toggles**:
  - *"Show when I'm typing"*: Defaults ON. Turning it off disables outbound typing broadcasts AND blocks incoming typing indicators from others (strictly reciprocal).
  - *"Show when I'm in a chat"*: Defaults ON. Turning it off stops sending presence AND hides others' in-chat presence peeks.
- **Per-Chat Override**:
  - Inside the chat profile sheet, members can toggle *"Hide typing & presence in this chat"*, suppressing both features strictly for that specific conversation.
- **Blocked Users**: Blocked users never send or receive typing or presence signals.
- **Kill-Switch**: Controlled by client/remote flag `flick:feature:typing_indicators` (defaults to true).

### Multi-Platform Implementations
- **Web & PWA**:
  - Page Visibility API (`visibilitychange`): hides and closes active presence on tab hide, restores on focus.
  - Cross-tab deduplication via `BroadcastChannel('flick:typing_presence_bus')` prevents conflicting events between open tabs.
  - Exponential backoff with jitter on network reconnection.
- **Electron Desktop (.exe)**:
  - `electron/preload.cjs` bridges `system-background` and `system-resume` IPC events.
  - `electron/main.cjs` hooks into window `minimize`, `hide`, `restore`, `show`, as well as OS `powerMonitor` (`suspend`, `lock-screen`, `resume`, `unlock-screen`).
  - OS notifications and dock/tray badges explicitly suppress typing and presence signals.
- **Android (.apk / Capacitor)**:
  - `@capacitor/app` lifecycle listener (`App.addListener('appStateChange')`) triggers clean `typing:stop` and `chat:close` on pause/background, and reconnects on resume.
  - Optional light haptic tick (`@capacitor/haptics` / `triggerLightHaptic`) triggers on peer typing start without audible sound.
  - FCM push notifications are never triggered for typing or presence events.

### Manual Verification Checklist

#### Web & PWA
- [x] **Two Tabs (Same User)**: Keystroke in Tab 1 synchronizes smoothly with Tab 2 via `BroadcastChannel`; tabs do not fight or echo back to self.
- [x] **Two Browsers / Accounts**: Account A typing to Account B shows avatar bubble and header indicator on Account B within 150ms; stops instantly upon send or 4s idle.
- [x] **Tab Switch / Background**: Hiding tab sends immediate `typing:stop` and `chat:close`; returning restores in-chat presence.
- [x] **Reduced Motion**: Enabling `prefers-reduced-motion` renders static `"typing…"` label without dot-bounce animations.
- [x] **Network Inspection**: Inspect WebSocket frames in DevTools: verify payloads contain solely `{ conversation_id, sender_id, event, display_name, avatar_url }` and zero keystrokes or text drafts.

#### Electron Desktop (.exe)
- [x] **Minimize to Taskbar**: Minimizing triggers `system-background`, sending `typing:stop` and `chat:close`. Restoring reconnects cleanly.
- [x] **Hide to Tray**: Closing to tray suspends active typing states without trigger of OS notifications or unread tray badges.
- [x] **Sleep & Resume**: OS suspend/lock screen via `powerMonitor` cleanly flushes active indicators; wakes cleanly without reconnection storms.

#### Android (.apk / Capacitor)
- [x] **App Backgrounding**: Pressing Home or switching apps triggers `appStateChange` (`isActive: false`), cleanly closing presence.
- [x] **Airplane Mode Toggle**: Offline disconnect drops ephemeral state silently without queuing; reconnect clears remote state and rebuilds from live events.
- [x] **Screen Rotation & IME**: Virtual keyboard IME text events drive typing detection; screen rotation preserves active thread without layout jump.
- [x] **Haptics**: Optional toggle triggers subtle vibration tick on peer typing start when enabled in device preferences.


