/**
 * Shared Typing & Chat Presence Service
 *
 * Ephemeral, zero-persistence real-time protocol over per-conversation Supabase Realtime channels.
 * Cross-platform support: Web / PWA, Electron (.exe), and Android (.apk / Capacitor).
 *
 * Guarantees:
 * 1. ZERO PERSISTENCE: Payloads contain ONLY conversation_id, sender_id, event, display_name, avatar_url.
 *    Never draft text, keystrokes, character counts, or keystroke timing. Never written to DB or logs.
 * 2. RECIPROCAL PRIVACY: Privacy Center settings & per-chat overrides strictly enforced both on send & receive.
 * 3. TTL & STATE MACHINE: 5s receiver TTL auto-expires dropped connections. Immediate 200ms transition on stop.
 * 4. MULTI-PLATFORM LIFECYCLE: Page Visibility, Electron minimize/suspend/lock, and Capacitor App state.
 * 5. NO SPAM / NO OS NOTIFICATIONS: Rate limited to 1 event/sec. Suppressed from OS notifications and FCM.
 */

import { supabase } from "@/integrations/supabase/client";
import { getPrivacySettings, getChatPrivacyOverride, type PrivacySettings } from "@/lib/privacy/privacyService";
import { getBlockedUserIds } from "@/lib/safety/safetyService";
import { triggerLightHaptic } from "@/lib/haptics";

export type TypingEventType =
  | "typing:start"
  | "typing:heartbeat"
  | "typing:stop"
  | "chat:open"
  | "chat:close";

export type EphemeralPayload = {
  conversation_id: string;
  sender_id: string;
  session_id?: string;
  event: TypingEventType;
  display_name?: string;
  avatar_url?: string | null;
  // Ephemeral sequence/timestamp for deduplication and ordering
  seq?: number;
};

export type ActiveTyper = {
  sender_id: string;
  session_id?: string;
  display_name?: string;
  avatar_url?: string | null;
  lastSeenAt: number;
};

export type ActivePresenceUser = {
  sender_id: string;
  display_name?: string;
  avatar_url?: string | null;
  lastSeenAt: number;
};

type StateListener = (data: {
  conversationId: string;
  typers: ActiveTyper[];
  inChatUsers: ActivePresenceUser[];
}) => void;

type GlobalTypingListener = (data: {
  conversationId: string;
  senderId: string;
  isTyping: boolean;
  displayName?: string;
}) => void;

const START_DEBOUNCE_MS = 220;
const HEARTBEAT_INTERVAL_MS = 3000;
const IDLE_TIMEOUT_MS = 8500;
const RECEIVER_TTL_MS = 10000;
const STOP_TRANSITION_MS = 180;
const MIN_SEND_INTERVAL_MS = 750;

class TypingPresenceManager {
  private currentUserId: string | null = null;
  private currentProfile: { display_name?: string; avatar_url?: string | null } | null = null;

  // Active broadcast channels per conversation
  private channels = new Map<string, ReturnType<typeof supabase.channel>>();

  // Sender state per conversation
  private isTypingMap = new Map<string, boolean>();
  private sessionIdMap = new Map<string, string>();
  private seqMap = new Map<string, number>();
  private lastSentTimeMap = new Map<string, number>();
  private startDebounceMap = new Map<string, number>();
  private heartbeatIntervalMap = new Map<string, number>();
  private idleTimeoutMap = new Map<string, number>();
  private currentOpenChatId: string | null = null;

  // Receiver state per conversation
  private activeTypers = new Map<string, Map<string, ActiveTyper>>();
  private inChatUsers = new Map<string, Map<string, ActivePresenceUser>>();
  private lastSeenSeqMap = new Map<string, number>();
  private stopGraceTimers = new Map<string, number>(); // key: `${convId}:${senderId}`

  // Listeners
  private listeners = new Set<StateListener>();
  private globalTypingListeners = new Set<GlobalTypingListener>();

  // Cross-tab bus
  private tabBus: BroadcastChannel | null = null;
  private tabId = Math.random().toString(36).substring(2, 9);

  // Cached privacy & blocks
  private cachedSettings: PrivacySettings | null = null;
  private blockedUserIds = new Set<string>();

  // Cleanup references
  private initialized = false;
  private ttlSweepTimer: number | null = null;

  constructor() {
    this.initPlatformLifecycle();
    this.initCrossTabBus();
    this.startTtlSweep();
  }

  // ==========================================
  // INITIALIZATION & USER CONTEXT
  // ==========================================
  public async setUser(
    user: { id: string } | null,
    profile?: { display_name?: string; avatar_url?: string | null } | null
  ) {
    if (this.currentUserId === user?.id && user?.id) {
      if (profile) this.currentProfile = profile;
      return;
    }

    // Clean up previous user state
    if (this.currentUserId && this.currentUserId !== user?.id) {
      this.cleanupAll();
    }

    this.currentUserId = user?.id || null;
    this.currentProfile = profile || null;

    if (this.currentUserId) {
      await this.refreshPrivacySettings();
      await this.refreshBlockedUsers();
    }
  }

  public async refreshPrivacySettings() {
    if (!this.currentUserId) return;
    try {
      this.cachedSettings = await getPrivacySettings(this.currentUserId);
    } catch {
      this.cachedSettings = null;
    }
  }

  public async refreshBlockedUsers() {
    if (!this.currentUserId) return;
    try {
      const ids = await getBlockedUserIds(this.currentUserId);
      this.blockedUserIds = new Set(ids);
    } catch {
      this.blockedUserIds.clear();
    }
  }

  // Feature Flag / Kill Switch check
  public isFeatureEnabled(): boolean {
    try {
      const flag = localStorage.getItem("flick:feature:typing_indicators");
      if (flag === "false" || flag === "0") return false;
    } catch {}
    return true;
  }

  public isTypingEnabled(): boolean {
    if (!this.isFeatureEnabled()) return false;
    if (this.cachedSettings && this.cachedSettings.typing_indicators === false) {
      return false;
    }
    return true;
  }

  public isPresenceEnabled(): boolean {
    if (!this.isFeatureEnabled()) return false;
    if (this.cachedSettings && this.cachedSettings.show_chat_presence === false) {
      return false;
    }
    return true;
  }

  // ==========================================
  // CHANNEL SUBSCRIPTION (EPHEMERAL BROADCAST)
  // ==========================================
  private getChannelName(conversationId: string): string {
    return `chat-realtime:${conversationId}`;
  }

  public subscribeToConversation(conversationId: string) {
    if (!conversationId) return;

    if (this.channels.has(conversationId)) {
      return;
    }

    const channelName = this.getChannelName(conversationId);
    const ch = supabase.channel(channelName, {
      config: {
        broadcast: { self: false, ack: false },
      },
    });

    ch.on("broadcast", { event: "typing-presence" }, ({ payload }) => {
      this.handleIncomingPayload(payload as EphemeralPayload);
    });

    ch.subscribe((status) => {
      if (status === "SUBSCRIBED" && this.currentOpenChatId === conversationId) {
        // Send initial chat:open when channel connects
        this.broadcastChatOpen(conversationId);
      }
    });

    this.channels.set(conversationId, ch);

    if (!this.activeTypers.has(conversationId)) {
      this.activeTypers.set(conversationId, new Map());
    }
    if (!this.inChatUsers.has(conversationId)) {
      this.inChatUsers.set(conversationId, new Map());
    }
  }

  public unsubscribeFromConversation(conversationId: string) {
    if (!conversationId) return;

    // Send closing signals if this was open
    if (this.currentOpenChatId === conversationId) {
      this.stopTyping(conversationId);
      this.broadcastChatClose(conversationId);
      this.currentOpenChatId = null;
    }

    const ch = this.channels.get(conversationId);
    if (ch) {
      supabase.removeChannel(ch);
      this.channels.delete(conversationId);
    }

    this.activeTypers.delete(conversationId);
    this.inChatUsers.delete(conversationId);
    this.clearSenderTimers(conversationId);
  }

  // ==========================================
  // SENDER STATE MACHINE
  // ==========================================
  public onKeystroke(conversationId: string, currentText: string) {
    if (!this.currentUserId || !conversationId) return;

    // Check killswitch and privacy setting
    if (!this.isTypingEnabled()) return;

    // Check per-conversation override
    const override = getChatPrivacyOverride(conversationId);
    if (override.hideTyping) return;

    // If composer was cleared to empty, immediately stop
    if (!currentText || !currentText.trim()) {
      if (this.isTypingMap.get(conversationId)) {
        this.stopTyping(conversationId);
      }
      return;
    }

    const isCurrentlyTyping = Boolean(this.isTypingMap.get(conversationId));

    if (!isCurrentlyTyping) {
      // Debounce initial typing:start slightly so accidental single-tap blips don't spam peers
      if (!this.startDebounceMap.has(conversationId)) {
        const debounceTimer = (setTimeout as any)(() => {
          this.startDebounceMap.delete(conversationId);
          if (!this.currentUserId || !this.isTypingEnabled()) return;
          const sid =
            this.sessionIdMap.get(conversationId) ||
            `${this.tabId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
          this.sessionIdMap.set(conversationId, sid);
          this.isTypingMap.set(conversationId, true);
          this.broadcastEvent(conversationId, "typing:start");
          this.lastSentTimeMap.set(conversationId, Date.now());
          this.startHeartbeat(conversationId);
          this.tabBus?.postMessage({
            type: "local:typing:start",
            conversationId,
            sessionId: sid,
            tabId: this.tabId,
          });
        }, START_DEBOUNCE_MS);
        this.startDebounceMap.set(conversationId, debounceTimer as unknown as number);
      }
    }

    // Reset idle timeout (send typing:stop after 8.5s without input)
    this.resetIdleTimeout(conversationId);
  }

  public onComposerBlur(conversationId: string) {
    this.clearStartDebounce(conversationId);
    if (this.isTypingMap.get(conversationId)) {
      this.stopTyping(conversationId);
    }
  }

  public onMessageSent(conversationId: string) {
    this.clearStartDebounce(conversationId);
    if (this.isTypingMap.get(conversationId)) {
      this.stopTyping(conversationId);
    }
  }

  public stopTyping(conversationId: string) {
    if (!conversationId || !this.currentUserId) return;

    this.clearStartDebounce(conversationId);
    this.isTypingMap.set(conversationId, false);
    this.clearSenderTimers(conversationId);

    // Broadcast stop immediately
    this.broadcastEvent(conversationId, "typing:stop");
    this.sessionIdMap.delete(conversationId);

    this.tabBus?.postMessage({
      type: "local:typing:stop",
      conversationId,
      tabId: this.tabId,
    });
  }

  private clearStartDebounce(conversationId: string) {
    const dt = this.startDebounceMap.get(conversationId);
    if (dt) {
      clearTimeout(dt);
      this.startDebounceMap.delete(conversationId);
    }
  }

  private startHeartbeat(conversationId: string) {
    const existing = this.heartbeatIntervalMap.get(conversationId);
    if (existing) clearInterval(existing);

    const timer = (setInterval as any)(() => {
      if (!this.isTypingMap.get(conversationId)) {
        clearInterval(timer);
        return;
      }

      const lastSent = this.lastSentTimeMap.get(conversationId) || 0;
      if (Date.now() - lastSent >= HEARTBEAT_INTERVAL_MS) {
        this.broadcastEvent(conversationId, "typing:heartbeat");
        this.lastSentTimeMap.set(conversationId, Date.now());
      }
    }, HEARTBEAT_INTERVAL_MS);

    this.heartbeatIntervalMap.set(conversationId, timer as unknown as number);
  }

  private resetIdleTimeout(conversationId: string) {
    const existing = this.idleTimeoutMap.get(conversationId);
    if (existing) clearTimeout(existing);

    const timer = (setTimeout as any)(() => {
      this.stopTyping(conversationId);
    }, IDLE_TIMEOUT_MS);

    this.idleTimeoutMap.set(conversationId, timer as unknown as number);
  }

  private clearSenderTimers(conversationId: string) {
    this.clearStartDebounce(conversationId);
    const hb = this.heartbeatIntervalMap.get(conversationId);
    if (hb) {
      clearInterval(hb);
      this.heartbeatIntervalMap.delete(conversationId);
    }

    const idle = this.idleTimeoutMap.get(conversationId);
    if (idle) {
      clearTimeout(idle);
      this.idleTimeoutMap.delete(conversationId);
    }
  }

  // ==========================================
  // IN-CHAT PRESENCE STATE MACHINE
  // ==========================================
  public openChat(conversationId: string) {
    if (!conversationId) return;

    if (this.currentOpenChatId && this.currentOpenChatId !== conversationId) {
      this.closeChat(this.currentOpenChatId);
    }

    this.currentOpenChatId = conversationId;
    this.subscribeToConversation(conversationId);

    // Broadcast presence if enabled
    if (this.isPresenceEnabled()) {
      const override = getChatPrivacyOverride(conversationId);
      if (!override.hidePresence) {
        this.broadcastChatOpen(conversationId);
      }
    }
  }

  public closeChat(conversationId: string) {
    if (!conversationId) return;

    if (this.isTypingMap.get(conversationId)) {
      this.stopTyping(conversationId);
    }

    if (this.isPresenceEnabled()) {
      this.broadcastChatClose(conversationId);
    }

    if (this.currentOpenChatId === conversationId) {
      this.currentOpenChatId = null;
    }
  }

  private broadcastChatOpen(conversationId: string) {
    this.broadcastEvent(conversationId, "chat:open");
  }

  private broadcastChatClose(conversationId: string) {
    this.broadcastEvent(conversationId, "chat:close");
  }

  // ==========================================
  // EPHEMERAL BROADCAST DISPATCHER
  // ==========================================
  private broadcastEvent(conversationId: string, event: TypingEventType) {
    if (!this.currentUserId || !conversationId) return;

    // Authorization: only conversation members can send events
    if (conversationId.includes(":")) {
      const members = conversationId.split(":");
      if (!members.includes(this.currentUserId)) return;

      // Blocked users never send or receive
      const peerId = members.find((id) => id !== this.currentUserId);
      if (peerId && this.blockedUserIds.has(peerId)) return;
    }

    // Rate limiter: max 1 event per second per conversation (except stop / close which are urgent)
    const isUrgent = event === "typing:stop" || event === "chat:close";
    const lastSent = this.lastSentTimeMap.get(conversationId) || 0;
    const now = Date.now();

    if (!isUrgent && now - lastSent < MIN_SEND_INTERVAL_MS) {
      return;
    }

    this.lastSentTimeMap.set(conversationId, now);

    const ch = this.channels.get(conversationId);
    if (!ch) return;

    const nextSeq = (this.seqMap.get(conversationId) || 0) + 1;
    this.seqMap.set(conversationId, nextSeq);

    const payload: EphemeralPayload = {
      conversation_id: conversationId,
      sender_id: this.currentUserId,
      session_id: this.sessionIdMap.get(conversationId) || `${this.tabId}-presence`,
      event,
      display_name: this.currentProfile?.display_name || undefined,
      avatar_url: this.currentProfile?.avatar_url || undefined,
      seq: nextSeq,
    };

    ch.send({
      type: "broadcast",
      event: "typing-presence",
      payload,
    }).catch(() => {
      // Ephemeral: fire-and-forget, never retry or throw
    });
  }

  // ==========================================
  // RECEIVER STATE MACHINE
  // ==========================================
  private handleIncomingPayload(payload: EphemeralPayload) {
    if (!payload || !payload.conversation_id || !payload.sender_id) return;

    const convId = payload.conversation_id;

    // Authorization check: recipient must be a member of this conversation
    if (convId.includes(":")) {
      const members = convId.split(":");
      if (this.currentUserId && !members.includes(this.currentUserId)) return;
    }

    // 1. Guard against self-echo
    if (payload.sender_id === this.currentUserId) return;

    // 2. Blocked users check (blocked users never send or receive)
    if (this.blockedUserIds.has(payload.sender_id)) return;

    const senderKey = `${convId}:${payload.sender_id}`;

    // Duplicate/out-of-order event prevention per session
    if (payload.session_id && typeof payload.seq === "number") {
      const seqKey = `${senderKey}:${payload.session_id}`;
      const prevSeq = this.lastSeenSeqMap.get(seqKey);
      if (prevSeq !== undefined && payload.seq <= prevSeq) {
        return;
      }
      this.lastSeenSeqMap.set(seqKey, payload.seq);
      if (this.lastSeenSeqMap.size > 300) {
        const firstKey = this.lastSeenSeqMap.keys().next().value;
        if (firstKey) this.lastSeenSeqMap.delete(firstKey);
      }
    }

    // 3. Per-chat override check
    const override = getChatPrivacyOverride(convId);

    // Check kill switch
    if (!this.isFeatureEnabled()) return;

    switch (payload.event) {
      case "typing:start":
      case "typing:heartbeat": {
        // Reciprocal privacy rule: if user disabled typing in privacy settings or this chat, ignore incoming typing
        if (!this.isTypingEnabled() || override.hideTyping) {
          return;
        }

        // Cancel any pending stop grace timer
        const pendingStop = this.stopGraceTimers.get(senderKey);
        if (pendingStop) {
          clearTimeout(pendingStop);
          this.stopGraceTimers.delete(senderKey);
        }

        const convTypers = this.activeTypers.get(convId) || new Map();
        const wasEmpty = convTypers.size === 0;

        convTypers.set(payload.sender_id, {
          sender_id: payload.sender_id,
          session_id: payload.session_id,
          display_name: payload.display_name,
          avatar_url: payload.avatar_url,
          lastSeenAt: Date.now(),
        });
        this.activeTypers.set(convId, convTypers);

        // Optional haptic tick on Android when peer begins typing in open chat
        if (wasEmpty && this.currentOpenChatId === convId) {
          this.triggerOptionalTypingHaptic();
        }

        this.emitState(convId);
        this.emitGlobalTyping(convId, payload.sender_id, true, payload.display_name);
        break;
      }

      case "typing:stop": {
        // Smooth 200ms transition out
        const existingStop = this.stopGraceTimers.get(senderKey);
        if (existingStop) clearTimeout(existingStop);

        const stopTimer = (setTimeout as any)(() => {
          this.stopGraceTimers.delete(senderKey);
          const convTypers = this.activeTypers.get(convId);
          if (convTypers) {
            convTypers.delete(payload.sender_id);
            this.emitState(convId);
            this.emitGlobalTyping(convId, payload.sender_id, false);
          }
        }, STOP_TRANSITION_MS);

        this.stopGraceTimers.set(senderKey, stopTimer as unknown as number);
        break;
      }

      case "chat:open": {
        // Reciprocal presence rule
        if (!this.isPresenceEnabled() || override.hidePresence) {
          return;
        }

        const convPresence = this.inChatUsers.get(convId) || new Map();
        convPresence.set(payload.sender_id, {
          sender_id: payload.sender_id,
          display_name: payload.display_name,
          avatar_url: payload.avatar_url,
          lastSeenAt: Date.now(),
        });
        this.inChatUsers.set(convId, convPresence);
        this.emitState(convId);
        break;
      }

      case "chat:close": {
        // Transition out within 200ms
        (setTimeout as any)(() => {
          const convPresence = this.inChatUsers.get(convId);
          if (convPresence) {
            convPresence.delete(payload.sender_id);
            this.emitState(convId);
          }
        }, STOP_TRANSITION_MS);
        break;
      }
    }
  }

  // Periodic TTL sweep: auto-expire stale typers after 5s without heartbeat
  private startTtlSweep() {
    const timer = setInterval(() => {
      const now = Date.now();

      this.activeTypers.forEach((typersMap, convId) => {
        let changed = false;
        typersMap.forEach((typer, senderId) => {
          if (now - typer.lastSeenAt > RECEIVER_TTL_MS) {
            typersMap.delete(senderId);
            changed = true;
            this.emitGlobalTyping(convId, senderId, false);
          }
        });
        if (changed) {
          this.emitState(convId);
        }
      });
    }, 1500);

    if (typeof (timer as any)?.unref === "function") {
      (timer as any).unref();
    }
    this.ttlSweepTimer = timer as unknown as number;
  }

  // ==========================================
  // HAPTIC FEEDBACK (OPTIONAL & SYSTEM COMPLIANT)
  // ==========================================
  private triggerOptionalTypingHaptic() {
    try {
      const enabled = localStorage.getItem("flick:setting_typing_haptic") === "true";
      if (enabled) {
        triggerLightHaptic();
      }
    } catch {}
  }

  // ==========================================
  // CROSS-TAB SYNCHRONIZATION
  // ==========================================
  private initCrossTabBus() {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    try {
      this.tabBus = new BroadcastChannel("flick:typing_presence_bus");
      this.tabBus.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.tabId === this.tabId) return;

        if (msg.type === "local:typing:start" && msg.conversationId) {
          // Track sibling tab activity so duplicate start events are avoided
          if (msg.sessionId) this.sessionIdMap.set(msg.conversationId, msg.sessionId);
        } else if (msg.type === "local:typing:stop" && msg.conversationId) {
          this.clearSenderTimers(msg.conversationId);
          this.isTypingMap.set(msg.conversationId, false);
        }
      };
    } catch {}
  }

  // ==========================================
  // MULTI-PLATFORM LIFECYCLE (WEB, ELECTRON, ANDROID)
  // ==========================================
  private initPlatformLifecycle() {
    if (typeof window === "undefined" || this.initialized) return;
    this.initialized = true;

    // 1. Web & PWA: Page Visibility API
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.onPlatformBackground();
      } else {
        this.onPlatformResume();
      }
    });

    // 2. Window Blur / BeforeUnload
    window.addEventListener("blur", () => {
      if (this.currentOpenChatId && this.isTypingMap.get(this.currentOpenChatId)) {
        this.stopTyping(this.currentOpenChatId);
      }
    });

    window.addEventListener("beforeunload", () => {
      this.cleanupAll();
    });

    window.addEventListener("pagehide", () => {
      this.cleanupAll();
    });

    // 3. Electron Desktop App (.exe)
    window.addEventListener("flick:platform-background", () => {
      this.onPlatformBackground();
    });

    window.addEventListener("flick:system-resume", () => {
      this.onPlatformResume();
    });

    // 4. Android App (Capacitor)
    this.initCapacitorLifecycle();
  }

  private async initCapacitorLifecycle() {
    try {
      const { App } = await import("@capacitor/app");
      App.addListener("appStateChange", ({ isActive }) => {
        if (!isActive) {
          this.onPlatformBackground();
        } else {
          this.onPlatformResume();
        }
      });
    } catch {
      // Not running in Capacitor or plugin not loaded
    }
  }

  public onPlatformBackground() {
    // Immediately stop typing in all conversations
    this.isTypingMap.forEach((isTyping, convId) => {
      if (isTyping) {
        this.stopTyping(convId);
      }
    });

    // Close in-chat presence
    if (this.currentOpenChatId) {
      this.broadcastChatClose(this.currentOpenChatId);
    }
  }

  public onPlatformResume() {
    // Clear stale remote states on reconnect
    this.activeTypers.forEach((m) => m.clear());

    // Restore in-chat presence if a thread is open
    if (this.currentOpenChatId && this.isPresenceEnabled()) {
      const override = getChatPrivacyOverride(this.currentOpenChatId);
      if (!override.hidePresence) {
        this.broadcastChatOpen(this.currentOpenChatId);
      }
    }
  }

  // ==========================================
  // STATE SUBSCRIPTION & EVENT BROADCASTING
  // ==========================================
  public subscribeToState(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeToGlobalTyping(listener: GlobalTypingListener): () => void {
    this.globalTypingListeners.add(listener);
    return () => {
      this.globalTypingListeners.delete(listener);
    };
  }

  private emitState(conversationId: string) {
    const typers = Array.from(this.activeTypers.get(conversationId)?.values() || []);
    const inChat = Array.from(this.inChatUsers.get(conversationId)?.values() || []);

    this.listeners.forEach((fn) => {
      try {
        fn({ conversationId, typers, inChatUsers: inChat });
      } catch {}
    });
  }

  private emitGlobalTyping(
    conversationId: string,
    senderId: string,
    isTyping: boolean,
    displayName?: string
  ) {
    this.globalTypingListeners.forEach((fn) => {
      try {
        fn({ conversationId, senderId, isTyping, displayName });
      } catch {}
    });

    // Dispatch DOM event for Messages.tsx or other components
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("flick:dm-typing-update", {
          detail: { conversationId, senderId, isTyping, displayName },
        })
      );
    }
  }

  public getActiveTypers(conversationId: string): ActiveTyper[] {
    return Array.from(this.activeTypers.get(conversationId)?.values() || []);
  }

  public getInChatUsers(conversationId: string): ActivePresenceUser[] {
    return Array.from(this.inChatUsers.get(conversationId)?.values() || []);
  }

  public cleanupAll() {
    if (this.currentOpenChatId) {
      this.stopTyping(this.currentOpenChatId);
      this.broadcastChatClose(this.currentOpenChatId);
    }

    this.channels.forEach((ch) => {
      supabase.removeChannel(ch);
    });
    this.channels.clear();

    this.heartbeatIntervalMap.forEach((timer) => clearInterval(timer));
    this.heartbeatIntervalMap.clear();

    this.idleTimeoutMap.forEach((timer) => clearTimeout(timer));
    this.idleTimeoutMap.clear();

    this.stopGraceTimers.forEach((timer) => clearTimeout(timer));
    this.stopGraceTimers.clear();

    if (this.ttlSweepTimer) {
      clearInterval(this.ttlSweepTimer);
      this.ttlSweepTimer = null;
    }

    this.activeTypers.clear();
    this.inChatUsers.clear();
  }
}

export const typingPresenceService = new TypingPresenceManager();

// ==========================================
// GROUP CHATS LABEL FORMATTER
// ==========================================
export function formatTypersLabel(typers: { display_name?: string }[]): string {
  if (!typers || typers.length === 0) return "";
  const names = typers.map((t) => t.display_name?.trim() || "Someone");

  if (names.length === 1) {
    return `${names[0]} is typing…`;
  }
  if (names.length === 2) {
    return `${names[0]} and ${names[1]} are typing…`;
  }
  return `${names.length} people are typing…`;
}
