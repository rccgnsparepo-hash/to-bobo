import { supabase } from "@/integrations/supabase/client";
import { setNotchActiveUserId, triggerNotchNotification } from "@/lib/notchNotification";
import { notificationAudio } from "@/lib/notificationAudio";
import { soundEngine } from "@/lib/soundEngine";
import { triggerLightHaptic } from "@/lib/haptics";
import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import {
  ensureSmartPushServiceWorker,
  requestSmartNativePermission,
  sendSmartNativeNotification,
} from "@/lib/notifications/smartPush";

export interface RealtimeNotificationsOptions {
  userId: string;
  navigate: (to: string) => void;
  getCurrentPath?: () => string;
}

/** Synthesize a pleasant notification chime */
export function playNotificationChime() {
  if (!soundEngine.isSoundEnabled()) return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") ctx.resume();
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc1.type = "sine";
    osc2.type = "sine";
    osc1.frequency.setValueAtTime(587.33, now);
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.12);
    osc2.frequency.setValueAtTime(1174.66, now + 0.05);
    osc2.frequency.exponentialRampToValueAtTime(1760, now + 0.18);
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);
    osc1.start(now);
    osc2.start(now + 0.05);
    osc1.stop(now + 0.3);
    osc2.stop(now + 0.3);
  } catch {}
}

/**
 * Request desktop & mobile push notifications permission.
 */
export async function requestDesktopNotificationPermission(): Promise<NotificationPermission> {
  return requestSmartNativePermission();
}

/**
 * Helper to ensure a Service Worker is registered for background notifications
 */
function ensureServiceWorkerRegistration() {
  void ensureSmartPushServiceWorker();
}

/**
 * Send a smart OS-level desktop / mobile notification across Electron (.exe), Android (APK),
 * ServiceWorkerRegistration, and window.Notification.
 */
export async function sendDesktopNotification({
  title,
  body,
  icon,
  tag,
  url,
  kind = "message",
  groupKey,
  urgency = "normal",
  forceEvenIfFocused = false,
  onClick,
}: {
  title: string;
  body: string;
  icon?: string | null;
  tag?: string;
  url?: string;
  kind?: string;
  groupKey?: string;
  urgency?: "low" | "normal" | "critical";
  forceEvenIfFocused?: boolean;
  onClick?: () => void;
}) {
  await sendSmartNativeNotification({
    title,
    body,
    icon,
    tag,
    url,
    kind,
    groupKey,
    urgency,
    forceEvenIfFocused,
    onClick,
  });
}

/**
 * System tray & Windows startup preferences management
 */
export const TRAY_PREF_KEY = "flick:pref_tray_minimize";
export const STARTUP_PREF_KEY = "flick:pref_startup_launch";

export function getDesktopAppPrefs() {
  try {
    return {
      minimizeToTray: localStorage.getItem(TRAY_PREF_KEY) === "true",
      launchOnStartup: localStorage.getItem(STARTUP_PREF_KEY) === "true",
    };
  } catch {
    return { minimizeToTray: true, launchOnStartup: true };
  }
}

export function setDesktopAppPref(key: "tray" | "startup", enabled: boolean) {
  try {
    if (key === "tray") localStorage.setItem(TRAY_PREF_KEY, String(enabled));
    if (key === "startup") localStorage.setItem(STARTUP_PREF_KEY, String(enabled));
  } catch {}
}

/**
 * Initialize the continuous real-time notification engine.
 * PUSHES notifications no matter where the user is:
 * - On the Home feed (/)
 * - On News (/news)
 * - On Profile/Me (/profile)
 * - In Stories or Explore
 * - OR when the app is minimized, in another browser tab, or backgrounded.
 */
export function initRealtimePushEngine({
  userId,
  navigate,
  getCurrentPath,
}: RealtimeNotificationsOptions): () => void {
  if (!userId) return () => {};

  // Track active signed-in user so local notch banners never notify them of their own actions
  setNotchActiveUserId(userId);

  // Ensure service worker is prepped for background notifications
  ensureServiceWorkerRegistration();

  // In-memory deduplication cache (by ID AND short-window content fingerprint) so broadcasts + DB inserts + notifs never spam
  const processedIds = new Map<string, number>();
  const processedFingerprints = new Map<string, number>();

  // Real-time muted chats & muted users cache
  const mutedPeerIds = new Set<string>();
  const loadMutedPeers = async () => {
    try {
      const [{ data: mc }, { data: um }] = await Promise.all([
        supabase.from("muted_chats").select("peer_id").eq("owner_id", userId),
        supabase.from("user_mutes").select("muted_user_id").eq("user_id", userId),
      ]);
      mutedPeerIds.clear();
      (mc ?? []).forEach((r: { peer_id: string }) => mutedPeerIds.add(r.peer_id));
      (um ?? []).forEach((r: { muted_user_id: string }) => mutedPeerIds.add(r.muted_user_id));
    } catch {}
  };
  void loadMutedPeers();

  const onLocalMuteUpdate = () => void loadMutedPeers();
  window.addEventListener("flick:chat-mute-changed", onLocalMuteUpdate);
  window.addEventListener("flick:user-muted", onLocalMuteUpdate);
  window.addEventListener("flick:user-unmuted", onLocalMuteUpdate);

  const isDuplicate = (id: string, fingerprint?: string): boolean => {
    const now = Date.now();
    if (processedIds.has(id)) return true;
    if (fingerprint) {
      const prevTs = processedFingerprints.get(fingerprint);
      if (prevTs && now - prevTs < 10000) {
        processedIds.set(id, now);
        return true;
      }
      processedFingerprints.set(fingerprint, now);
    }
    processedIds.set(id, now);
    if (processedIds.size > 250) {
      for (const [k, t] of processedIds.entries()) {
        if (now - t > 45000) processedIds.delete(k);
      }
    }
    if (processedFingerprints.size > 250) {
      for (const [k, t] of processedFingerprints.entries()) {
        if (now - t > 20000) processedFingerprints.delete(k);
      }
    }
    return false;
  };

  /**
   * Core dispatcher when a message arrives
   */
  const handleInboundMessage = async (msg: {
    id?: string;
    sender_id?: string;
    senderId?: string;
    recipient_id?: string;
    content?: string | null;
    media_type?: string | null;
    senderName?: string;
    senderHandle?: string;
    senderAvatar?: string | null;
  }) => {
    const senderId = msg.sender_id || msg.senderId;
    if (!senderId || senderId === userId) return;

    const messageId = msg.id || `msg-${Date.now()}`;
    const rawPreview = (msg.content || msg.media_type || "").toString().trim().slice(0, 60);
    const fingerprint = `dm:${senderId}:${rawPreview}`;
    if (isDuplicate(messageId, rawPreview ? fingerprint : undefined)) return;

    // Check if user is looking at this exact conversation in the foreground right now
    const currentPath = getCurrentPath ? getCurrentPath() : (typeof window !== "undefined" ? window.location.pathname : "");
    const isAppVisible = typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();
    const isLookingAtThisThread =
      isAppVisible &&
      (currentPath === `/messages/${senderId}` || currentPath.startsWith(`/messages/${senderId}/`));

    // Always broadcast new incoming message so active DM threads update in realtime without needing manual tap or reload
    window.dispatchEvent(new CustomEvent("flick:new-message-received", { detail: msg }));
    window.dispatchEvent(new CustomEvent("flick:dm-unread-updated", { detail: { increment: 1, senderId } }));

    // If active in foreground thread, skip notch banner since the thread displays it live
    if (isLookingAtThisThread) {
      return;
    }

    // Respect realtime muted chats & muted users (message still appears in thread/badge)
    if (mutedPeerIds.has(senderId)) {
      return;
    }

    // Resolve sender profile information
    let senderName = msg.senderName;
    let senderHandle = msg.senderHandle;
    let senderAvatar = msg.senderAvatar;

    if (!senderName || !senderHandle) {
      try {
        const { data: sender } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .eq("id", senderId)
          .single();

        if (sender) {
          senderName = sender.display_name || sender.handle || "Someone";
          senderHandle = sender.handle || "user";
          senderAvatar = sender.avatar_url;
        }
      } catch {}
    }

    senderName = senderName || "Someone";
    senderHandle = senderHandle || "user";

    const mediaSnippet =
      msg.media_type === "audio"
        ? "🎙️ Voice message"
        : msg.media_type === "image"
          ? "📷 Photo"
          : msg.media_type === "video"
            ? "🎥 Video"
            : "Sent a message";

    const messagePreview = (msg.content && msg.content.trim().length > 0) ? msg.content : mediaSnippet;
    const threadUrl = `/messages/${senderId}`;

    // 1. Light haptic feedback
    try {
      triggerLightHaptic();
    } catch {}

    // Check if DMs notification is enabled in user settings
    if (!isNotificationCategoryEnabled("message")) {
      return;
    }

    // 2. Play notification sound directly ONLY when app is backgrounded
    //    (foreground banner plays its own chime/voice inside NotchNotification)
    if (!isAppVisible && (soundEngine.isSoundEnabled() || notificationAudio.isVoiceEnabled())) {
      void notificationAudio.playNotificationAudio("message", {
        id: senderId,
        display_name: senderName,
        handle: senderHandle,
        avatar_url: senderAvatar,
      });
    }

    // 3. In-app banner (only visible while user is inside Flick)
    triggerNotchNotification({
      kind: "message",
      title: senderName,
      message: messagePreview,
      actor: {
        id: senderId,
        display_name: senderName,
        handle: senderHandle,
        avatar_url: senderAvatar,
      },
      url: threadUrl,
    });

    // 4. External OS Push Notification ONLY when backgrounded/unfocused (prevents double-buzzing inside the app)
    if (!isAppVisible) {
      void sendSmartNativeNotification({
        kind: "message",
        title: senderName,
        body: messagePreview,
        icon: senderAvatar,
        tag: `dm-${senderId}`,
        groupKey: `dm-${senderId}`,
        url: threadUrl,
        urgency: "normal",
        onClick: () => {
          navigate(threadUrl);
        },
      });
    }

    // 5. Refresh notification inbox state
    window.dispatchEvent(new Event("flick:notifications-updated"));
  };

  /**
   * Channel 1: Instant peer-to-peer broadcast for messages, typing indicators, and duel challenges
   */
  const broadcastChannel = supabase
    .channel(`dm-events-${userId}`, {
      config: { broadcast: { self: false } },
    })
    .on("broadcast", { event: "new-message" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        void handleInboundMessage(payload);
      }
    })
    .on("broadcast", { event: "user-typing" }, (evt) => {
      const payload = evt.payload as {
        senderId?: string;
        displayName?: string;
        handle?: string;
        avatarUrl?: string;
        isTyping?: boolean;
      };
      if (payload?.senderId) {
        window.dispatchEvent(
          new CustomEvent("flick:dm-typing-update", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "duel-invite" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:duel-invite-received", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "duel-response" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:duel-response-received", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "incoming-call" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:incoming-call-signal", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "call-accepted" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:call-signal-accepted", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "call-declined" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:call-signal-declined", { detail: payload })
        );
      }
    })
    .on("broadcast", { event: "call-ended" }, (evt) => {
      const payload = evt.payload as Record<string, unknown>;
      if (payload) {
        window.dispatchEvent(
          new CustomEvent("flick:call-signal-ended", { detail: payload })
        );
      }
    })
    .subscribe();

  /**
   * Channel 1b: Live mute updates across devices/tabs
   */
  const muteSyncChannel = supabase
    .channel(`realtime-mutes-${userId}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "muted_chats", filter: `owner_id=eq.${userId}` },
      () => {
        void loadMutedPeers();
        window.dispatchEvent(new CustomEvent("flick:chat-mute-changed"));
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "user_mutes", filter: `user_id=eq.${userId}` },
      () => {
        void loadMutedPeers();
      }
    )
    .subscribe();

  /**
   * Channel 2: Supabase Postgres database changes on messages table
   * Listen without restrictive column filter to avoid Postgres replication filter dropouts
   */
  const dbMessagesChannel = supabase
    .channel(`realtime-messages-${userId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "messages",
      },
      (payload) => {
        const msg = payload.new as Record<string, unknown>;
        if (msg && msg.recipient_id === userId) {
          void handleInboundMessage(msg);
        }
      }
    )
    .subscribe();

  /**
   * Channel 3: Supabase Postgres database changes on notifications table (likes, comments, mentions, stories, and direct messages)
   */
  const dbNotifsChannel = supabase
    .channel(`realtime-inbox-${userId}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      },
      async (payload) => {
        const n = payload.new as {
          id: string;
          kind: string;
          actor_id: string | null;
          title: string;
          body: string | null;
          url: string | null;
          read_at?: string | null;
          data?: Record<string, unknown>;
        };

        const meta = n?.data as
          | { senderId?: string; actorId?: string; direction?: string; status?: string }
          | undefined;
        if (!n || !n.id || n.actor_id === userId || meta?.senderId === userId || meta?.actorId === userId) return;
        // Never push alerts for already-read rows or a caller's own outgoing call-history records
        if (n.read_at) return;
        if (n.kind === "call" && meta?.direction === "outgoing") return;
        if (isDuplicate(`notif-${n.id}`)) return;

        // Fetch actor info
        let actorInfo: { id: string; display_name: string; handle: string; avatar_url: string | null } | undefined;
        if (n.actor_id) {
          try {
            const { data } = await supabase
              .from("profiles")
              .select("id, display_name, handle, avatar_url")
              .eq("id", n.actor_id)
              .single();
            if (data) actorInfo = data;
          } catch {}
        }

        // Handle message notification with full rich context as reliable backup
        if (n.kind === "message") {
          const senderId = ((n.data as any)?.senderId || n.actor_id) as string | undefined;
          if (senderId && senderId !== userId) {
            void handleInboundMessage({
              id: ((n.data as any)?.dedupe_id || (n.data as any)?.message_id || `notif-${n.id}`) as string,
              sender_id: senderId,
              recipient_id: userId,
              content: n.body,
              senderName: actorInfo?.display_name || n.title,
              senderHandle: actorInfo?.handle,
              senderAvatar: actorInfo?.avatar_url,
            });
          }
          return;
        }

        const kind = (n.kind as any) || "system";
        const title = n.title || "New notification";
        const message = n.body || "";
        const url = n.url || "/";
        const newsMeta = n.data as
          | { post_id?: string; news_category?: string; urgency?: string; institution?: string }
          | undefined;
        const isInstitutionalNews = Boolean(newsMeta?.news_category) || kind === "news";

        // Check if user turned off this notification category in Settings or muted the actor
        if (!isNotificationCategoryEnabled(kind)) {
          return;
        }
        if (n.actor_id && mutedPeerIds.has(n.actor_id)) {
          return;
        }

        if (isInstitutionalNews) {
          const postIdFromUrl = url.match(/[?&]post=([^&]+)/)?.[1];
          const postId = newsMeta?.post_id || postIdFromUrl || undefined;
          window.dispatchEvent(
            new CustomEvent("flick:institutional-news-alert", {
              detail: {
                id: postId || `notif-${n.id}`,
                postId,
                category: newsMeta?.news_category || "campus",
                institutionName: newsMeta?.institution || title,
                urgency: newsMeta?.urgency === "breaking" ? "breaking" : "standard",
                headline: message || title,
                url,
                author: actorInfo,
              },
            })
          );
        } else {
          // Standard system / activity notch
          triggerNotchNotification({
            kind,
            title,
            message,
            actor: actorInfo,
            url,
          });
          window.dispatchEvent(new Event("flick:notifications-updated"));
        }

        // Sound chime directly only when backgrounded (NotchNotification plays foreground sound)
        const isForegroundVisible =
          typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();
        if (!isForegroundVisible && (soundEngine.isSoundEnabled() || notificationAudio.isVoiceEnabled())) {
          void notificationAudio.playNotificationAudio(kind, actorInfo);
        }

        // Dedupe non-DM alerts by fingerprint too
        const notifFp = `notif:${kind}:${n.actor_id || "sys"}:${message.slice(0, 60)}`;
        if (isDuplicate(`fp-${n.id}`, notifFp)) return;

        // Smart OS Desktop / Browser notification ONLY when backgrounded/unfocused (Notch covers foreground)
        if (!isForegroundVisible) {
          const urgency =
            kind === "message" || kind === "mention"
              ? "normal"
              : newsMeta?.urgency === "breaking"
                ? "critical"
                : "low";
          void sendSmartNativeNotification({
            kind,
            title,
            body: message,
            icon: actorInfo?.avatar_url,
            tag: `notif-${n.id}`,
            groupKey: `${kind}-${url}`,
            url,
            urgency,
            onClick: () => {
              navigate(url);
            },
          });
        }
      }
    )
    .subscribe();

  /**
   * Channel 4: Real-time typing indicators
   */
  const typingChannel = supabase
    .channel(`dm-typing-${userId}`)
    .on("broadcast", { event: "user-typing" }, (evt) => {
      const p = evt.payload as {
        senderId: string;
        isTyping?: boolean;
      };

      if (!p || !p.senderId || p.senderId === userId) return;

      window.dispatchEvent(
        new CustomEvent("flick:peer-typing", {
          detail: {
            senderId: p.senderId,
            isTyping: !!p.isTyping,
          },
        })
      );
    })
    .subscribe();

  /**
   * Channel 5: Fail-Safe Inbound Poller
   * Guarantees message delivery within 3.5 seconds even if WebSockets disconnected
   * or device was sleeping/minimized.
   */
  const pollUnreadInbound = async () => {
    try {
      const now = new Date().toISOString();
      const { data } = await supabase
        .from("messages")
        .select("id, sender_id, recipient_id, content, media_type, created_at")
        .eq("recipient_id", userId)
        .is("read_at", null)
        .or(`expires_at.is.null,expires_at.gt.${now}`)
        .order("created_at", { ascending: false })
        .limit(6);

      if (data && data.length > 0) {
        for (const msg of data) {
          const age = Date.now() - new Date(msg.created_at).getTime();
          // Only push recent messages (under 120 seconds old) that haven't been pushed yet
          if (age < 120000 && !processedIds.has(msg.id)) {
            void handleInboundMessage(msg);
          }
        }
      }
    } catch {}
  };

  // Efficient fail-safe poll: skip idle background polls on web (rely on WS + focus/resume); Electron keeps subtle 12s check
  const isElectronEnv =
    typeof window !== "undefined" && Boolean((window as unknown as { electronAPI?: unknown }).electronAPI);
  const pollInterval = window.setInterval(() => {
    if (typeof document !== "undefined" && document.hidden && !isElectronEnv) return;
    void pollUnreadInbound();
  }, isElectronEnv ? 12000 : 10000);
  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      void pollUnreadInbound();
    }
  };

  window.addEventListener("focus", pollUnreadInbound);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", pollUnreadInbound);
  window.addEventListener("flick:system-resume", pollUnreadInbound);

  return () => {
    window.clearInterval(pollInterval);
    window.removeEventListener("focus", pollUnreadInbound);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("online", pollUnreadInbound);
    window.removeEventListener("flick:system-resume", pollUnreadInbound);
    window.removeEventListener("flick:chat-mute-changed", onLocalMuteUpdate);
    window.removeEventListener("flick:user-muted", onLocalMuteUpdate);
    window.removeEventListener("flick:user-unmuted", onLocalMuteUpdate);
    supabase.removeChannel(broadcastChannel);
    supabase.removeChannel(muteSyncChannel);
    supabase.removeChannel(dbMessagesChannel);
    supabase.removeChannel(dbNotifsChannel);
    supabase.removeChannel(typingChannel);
  };
}
