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
import { getInboundChatKindLabel, getInboundChatSnippet } from "@/lib/chat/messageKind";
import { isPeerMuted, setMuteStoreUser, setPeerMutedLocal, syncMutedPeersFromCloud } from "@/lib/notifications/muteStore";
import { recordUserActivity } from "@/lib/presence";
import { isPushCategoryEnabled } from "@/lib/notifications/pushPolicy";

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
  const lastTypingBannerAt = new Map<string, number>();

  // Hydrate unified synchronous mute store immediately
  setMuteStoreUser(userId);
  void syncMutedPeersFromCloud(userId, true);

  const onLocalMuteUpdate = (e: Event) => {
    const detail = (e as CustomEvent<{ peerId?: string; muted?: boolean }>).detail;
    if (detail?.peerId && typeof detail.muted === "boolean") {
      setPeerMutedLocal(detail.peerId, detail.muted, false);
    } else {
      void syncMutedPeersFromCloud(userId, true);
    }
  };
  const onCloudMuteSync = () => void syncMutedPeersFromCloud(userId, true);
  window.addEventListener("flick:chat-mute-changed", onLocalMuteUpdate);
  window.addEventListener("flick:user-muted", onCloudMuteSync);
  window.addEventListener("flick:user-unmuted", onCloudMuteSync);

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
    media_url?: string | null;
    is_camera_flick?: boolean | null;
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

    // Always broadcast new incoming message so active DM threads update in 0ms without needing manual tap or reload
    recordUserActivity(senderId);
    window.dispatchEvent(new CustomEvent("flick:new-message-received", { detail: msg }));
    window.dispatchEvent(new CustomEvent("flick:dm-unread-updated", { detail: { increment: 1, senderId } }));

    // If active in foreground thread, skip notch banner since the thread displays it live
    if (isLookingAtThisThread) {
      return;
    }

    // Respect realtime muted chats & muted users (message still appears in thread/badge)
    if (isPeerMuted(senderId)) {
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

    const kindLabel = getInboundChatKindLabel(msg);
    const alertTitle = `${senderName} · ${kindLabel}`;
    const messagePreview = getInboundChatSnippet(msg);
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
      title: alertTitle,
      message: messagePreview,
      actor: {
        id: senderId,
        display_name: senderName,
        handle: senderHandle,
        avatar_url: senderAvatar,
      },
      url: threadUrl,
    });

    // 4. External OS Push Notification gated by central category policy
    if (!isAppVisible && isPushCategoryEnabled("message")) {
      void sendSmartNativeNotification({
        kind: "message",
        title: alertTitle,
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
   * SINGLE MULTIPLEXED NOTIFICATION & REALTIME CHANNEL
   * One socket channel per signed-in user handles DMs, typing, calls, duels,
   * read receipts, DB notifications, and mute sync with zero channel collisions.
   */
  const unifiedChannel = supabase
    .channel(`flick-user-stream-${userId}`, {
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
        avatarUrl?: string | null;
        isTyping?: boolean;
        at?: number;
      };
      if (!payload?.senderId || payload.senderId === userId) return;
      recordUserActivity(payload.senderId);
      window.dispatchEvent(new CustomEvent("flick:dm-typing-update", { detail: payload }));
      window.dispatchEvent(
        new CustomEvent("flick:peer-typing", {
          detail: { senderId: payload.senderId, isTyping: payload.isTyping !== false },
        }),
      );

      // Typing push banner: 30s cooldown, drop stale (>15s), strictly honor mute + category prefs
      if (payload.isTyping === false) return;
      if (typeof payload.at === "number" && Date.now() - payload.at > 15_000) return;
      if (isPeerMuted(payload.senderId) || !isNotificationCategoryEnabled("typing")) return;

      const currentPath = getCurrentPath ? getCurrentPath() : window.location.pathname;
      const isAppVisible = document.visibilityState === "visible" && document.hasFocus();
      if (isAppVisible && currentPath.startsWith(`/messages/${payload.senderId}`)) return;

      const now = Date.now();
      const prevAt = lastTypingBannerAt.get(payload.senderId) || 0;
      if (now - prevAt < 30_000) return;
      lastTypingBannerAt.set(payload.senderId, now);

      const senderName = payload.displayName || payload.handle || "Someone";
      const chatUrl = `/messages/${payload.senderId}`;
      if (isAppVisible) {
        triggerNotchNotification({
          kind: "typing",
          title: `${senderName} is typing…`,
          message: "Tap to jump back into the chat",
          url: chatUrl,
          actor: {
            id: payload.senderId,
            handle: payload.handle || "user",
            display_name: senderName,
            avatar_url: payload.avatarUrl,
          },
        });
      } else {
        void sendSmartNativeNotification({
          kind: "typing",
          title: `${senderName} is typing…`,
          body: "Tap to open chat",
          icon: payload.avatarUrl || "/icon-192.png",
          tag: `typing-${payload.senderId}`,
          groupKey: `typing-${payload.senderId}`,
          url: chatUrl,
          urgency: "normal",
          onClick: () => navigate(chatUrl),
        });
      }
    })
    .on("broadcast", { event: "duel-invite" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:duel-invite-received", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "duel-response" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:duel-response-received", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "incoming-call" }, (evt) => {
      if (evt.payload) {
        const callerId = String((evt.payload as Record<string, unknown>).callerId || "");
        if (callerId && isPeerMuted(callerId)) return;
        window.dispatchEvent(new CustomEvent("flick:incoming-call-signal", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "call-accepted" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:call-signal-accepted", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "call-answered" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:call-answered-elsewhere", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "call-declined" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:call-signal-declined", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "call-ended" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:call-signal-ended", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "messages-read" }, (evt) => {
      const payload = evt.payload as { readerId?: string; readAt?: string } | undefined;
      if (payload?.readerId) {
        window.dispatchEvent(new CustomEvent("flick:dm-messages-read", { detail: payload }));
      }
    })
    .on("broadcast", { event: "message-edited" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(new CustomEvent("flick:message-edited", { detail: evt.payload }));
      }
    })
    .on("broadcast", { event: "message-deleted-everyone" }, (evt) => {
      if (evt.payload) {
        window.dispatchEvent(
          new CustomEvent("flick:message-deleted-everyone", { detail: evt.payload }),
        );
      }
    })
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "muted_chats", filter: `owner_id=eq.${userId}` },
      () => {
        void syncMutedPeersFromCloud(userId, true);
        window.dispatchEvent(new CustomEvent("flick:chat-mute-changed"));
      },
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "user_mutes", filter: `user_id=eq.${userId}` },
      () => {
        void syncMutedPeersFromCloud(userId, true);
      },
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages", filter: `recipient_id=eq.${userId}` },
      (payload) => {
        const msg = payload.new as Record<string, unknown>;
        if (msg && msg.recipient_id === userId) {
          void handleInboundMessage(msg);
        }
      },
    )
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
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
        if (n.read_at) return;
        if (n.kind === "call" && meta?.direction === "outgoing") return;
        if (isDuplicate(`notif-${n.id}`)) return;

        // Check mute & category prefs immediately before any profile fetch or sound
        const effectiveActorId = (meta?.senderId || n.actor_id || "") as string;
        if (effectiveActorId && isPeerMuted(effectiveActorId)) return;
        if (!isNotificationCategoryEnabled(n.kind || "system")) return;

        let actorInfo: { id: string; display_name: string; handle: string; avatar_url: string | null } | undefined;
        if (n.actor_id) {
          try {
            const { data } = await supabase
              .from("profiles")
              .select("id, display_name, handle, avatar_url")
              .eq("id", n.actor_id)
              .maybeSingle();
            if (data) actorInfo = data;
          } catch {}
        }

        if (n.kind === "message") {
          const nd = (n.data as Record<string, unknown> | undefined) ?? {};
          const senderId = (nd.senderId || n.actor_id) as string | undefined;
          if (senderId && senderId !== userId) {
            void handleInboundMessage({
              id: (nd.dedupe_id || nd.message_id || `notif-${n.id}`) as string,
              sender_id: senderId,
              recipient_id: userId,
              content: n.body,
              media_type: typeof nd.media_type === "string" ? nd.media_type : null,
              media_url: typeof nd.media_url === "string" ? nd.media_url : null,
              is_camera_flick: nd.is_camera_flick === true,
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
            }),
          );
        } else {
          triggerNotchNotification({
            kind,
            title,
            message,
            actor: actorInfo,
            url,
          });
          window.dispatchEvent(new Event("flick:notifications-updated"));
        }

        const isForegroundVisible =
          typeof document !== "undefined" && document.visibilityState === "visible" && document.hasFocus();
        if (!isForegroundVisible && (soundEngine.isSoundEnabled() || notificationAudio.isVoiceEnabled())) {
          void notificationAudio.playNotificationAudio(kind, actorInfo);
        }

        const notifFp = `notif:${kind}:${n.actor_id || "sys"}:${message.slice(0, 60)}`;
        if (isDuplicate(`fp-${n.id}`, notifFp)) return;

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
            onClick: () => navigate(url),
          });
        }
      },
    )
    .subscribe();

  /**
   * Lightweight fail-safe poller on wake/reconnect (and 30s when visible)
   */
  const pollUnreadInbound = async () => {
    try {
      const now = new Date().toISOString();
      const { data } = await supabase
        .from("messages")
        .select("id, sender_id, recipient_id, content, media_type, media_url, created_at")
        .eq("recipient_id", userId)
        .is("read_at", null)
        .or(`expires_at.is.null,expires_at.gt.${now}`)
        .order("created_at", { ascending: false })
        .limit(6);

      if (data && data.length > 0) {
        for (const msg of data) {
          const age = Date.now() - new Date(msg.created_at).getTime();
          if (age < 120000 && !processedIds.has(msg.id)) {
            void handleInboundMessage(msg);
          }
        }
      }
    } catch {}
  };

  const pollInterval = window.setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    void pollUnreadInbound();
  }, 30000);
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
    window.removeEventListener("flick:user-muted", onCloudMuteSync);
    window.removeEventListener("flick:user-unmuted", onCloudMuteSync);
    supabase.removeChannel(unifiedChannel);
  };
}
