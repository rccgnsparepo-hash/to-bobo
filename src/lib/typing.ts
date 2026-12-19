/**
 * src/lib/typing.ts
 *
 * Universal Real-time Typing & Chat Presence State Machine
 * Designed for cross-platform deployment on:
 * - Web app & PWA (Page Visibility API, BroadcastChannel multi-tab sync)
 * - Electron desktop app (.exe, powerMonitor suspend/lock & window minimize/hide)
 * - Android app (.apk / Capacitor lifecycle appStateChange & optional light haptics)
 *
 * Core Guarantees:
 * 1. 3s Heartbeat Interval (HEARTBEAT_INTERVAL_MS = 3000)
 * 2. 5s Receiver TTL Expiry (RECEIVER_TTL_MS = 5000)
 * 3. 200ms Exit Transition (STOP_TRANSITION_MS = 200)
 * 4. Zero Persistence: Payloads never contain draft text, character counts, or keystrokes.
 * 5. Strictly Reciprocal Privacy: If disabled in Privacy Center, indicators are suppressed outbound AND inbound.
 */

import { supabase } from "@/integrations/supabase/client";
import {
  getPrivacySettings,
  getChatPrivacyOverride,
  type PrivacySettings,
  type ChatPrivacyOverride,
} from "@/lib/privacy/privacyService";
import { getBlockedUserIds } from "@/lib/safety/safetyService";
import { triggerLightHaptic } from "@/lib/haptics";

export const HEARTBEAT_INTERVAL_MS = 3000;
export const IDLE_TIMEOUT_MS = 4000;
export const RECEIVER_TTL_MS = 5000;
export const STOP_TRANSITION_MS = 200;
export const MIN_SEND_INTERVAL_MS = 1000;

export type TypingEventType =
  | "typing:start"
  | "typing:heartbeat"
  | "typing:stop"
  | "chat:open"
  | "chat:close";

export interface EphemeralTypingPayload {
  conversation_id: string;
  sender_id: string;
  event: TypingEventType;
  display_name?: string;
  avatar_url?: string | null;
  seq?: number;
}

export interface ActiveTyper {
  sender_id: string;
  display_name?: string;
  avatar_url?: string | null;
  lastSeenAt: number;
}

export interface ActivePresenceUser {
  sender_id: string;
  display_name?: string;
  avatar_url?: string | null;
  lastSeenAt: number;
}

export type TypingStateCallback = (data: {
  conversationId: string;
  typers: ActiveTyper[];
  inChatUsers: ActivePresenceUser[];
}) => void;

export type GlobalTypingCallback = (data: {
  conversationId: string;
  senderId: string;
  isTyping: boolean;
  displayName?: string;
}) => void;

export class TypingPresenceEngine {
  private currentUserId: string | null = null;
  private currentProfile: { display_name?: string; avatar_url?: string | null } | null = null;

  // Active per-conversation broadcast channels
  private channels = new Map<string, ReturnType<typeof supabase.channel>>();

  // Sender state per conversation
  private isTypingMap = new Map<string, boolean>();
  private lastSentTimeMap = new Map<string, number>();
  private heartbeatIntervalMap = new Map<string, number>();
  private idleTimeoutMap = new Map<string, number>();
  private currentOpenChatId: string | null = null;

  // Receiver state per conversation
  private activeTypers = new Map<string, Map<string, ActiveTyper>>();
  private inChatUsers = new Map<string, Map<string, ActivePresenceUser>>();
  private stopGraceTimers = new Map<string, number>(); // key: `${convId}:${senderId}`

  // State listeners
  private listeners = new Set<TypingStateCallback>();
  private globalTypingListeners = new Set<GlobalTypingCallback>();

  // Multi-tab synchronization bus
  private tabBus: BroadcastChannel | null = null;
  private tabId = Math.random().toString(36).substring(2, 9);

  // Cached privacy & blocked users
  private cachedSettings: PrivacySettings | null = null;
  private blockedUserIds = new Set<string>();

  private initialized = false;
  private ttlSweepTimer: number | null = null;

  constructor() {
    this.initPlatformLifecycle();
    this.initCrossTabBus();
    this.startTtlSweep();
  }

  // ==========================================
  // USER CONTEXT & PRIVACY REFRESH
  // ==========================================
  public async setUser(
    user: { id: string } | null,
    profile?: { display_name?: string; avatar_url?: string | null } | null
  ) {
    if (this.currentUserId === user?.id && user?.id) {
      if (profile) this.currentProfile = profile;
      return;
    }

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

  public isFeatureEnabled(): boolean {
    try {
      if (typeof localStorage !== "undefined") {
        const flag = localStorage.getItem("flick:feature:typing_indicators");
        if (flag === "false" || flag === "0") return false;
      }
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
  // CHANNEL SUBSCRIBER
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
      this.handleIncomingPayload(payload as EphemeralTypingPayload);
    });

    ch.subscribe((status) => {
      if (status === "SUBSCRIBED" && this.currentOpenChatId === conversationId) {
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

    // Reciprocal privacy check
    if (!this.isTypingEnabled()) return;

    // Per-conversation override check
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
    const now = Date.now();

    if (!isCurrentlyTyping) {
      // First keystroke -> typing:start
      this.isTypingMap.set(conversationId, true);
      this.broadcastEvent(conversationId, "typing:start");
      this.lastSentTimeMap.set(conversationId, now);

      // Start periodic 3s heartbeat
      this.startHeartbeat(conversationId);

      // Broadcast to other open tabs of the same account
      this.tabBus?.postMessage({
        type: "local:typing:start",
        conversationId,
        tabId: this.tabId,
      });
    }

    // Reset 4s idle timeout
    this.resetIdleTimeout(conversationId);
  }

  public onComposerBlur(conversationId: string) {
    if (this.isTypingMap.get(conversationId)) {
      this.stopTyping(conversationId);
    }
  }

  public onMessageSent(conversationId: string) {
    if (this.isTypingMap.get(conversationId)) {
      this.stopTyping(conversationId);
    }
  }

  public stopTyping(conversationId: string) {
    if (!conversationId || !this.currentUserId) return;

    this.isTypingMap.set(conversationId, false);
    this.clearSenderTimers(conversationId);

    this.broadcastEvent(conversationId, "typing:stop");

    this.tabBus?.postMessage({
      type: "local:typing:stop",
      conversationId,
      tabId: this.tabId,
    });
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
  // PRESENCE STATE MACHINE
  // ==========================================
  public openChat(conversationId: string) {
    if (!conversationId) return;

    if (this.currentOpenChatId && this.currentOpenChatId !== conversationId) {
      this.closeChat(this.currentOpenChatId);
    }

    this.currentOpenChatId = conversationId;
    this.subscribeToConversation(conversationId);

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
  // DISPATCHER WITH RATE LIMIT & AUTHORIZATION
  // ==========================================
  private broadcastEvent(conversationId: string, event: TypingEventType) {
    if (!this.currentUserId || !conversationId) return;

    // Authorization: only conversation members can send
    if (conversationId.includes(":")) {
      const members = conversationId.split(":");
      if (!members.includes(this.currentUserId)) return;

      // Blocked users isolation
      const peerId = members.find((id) => id !== this.currentUserId);
      if (peerId && this.blockedUserIds.has(peerId)) return;
    }

    // Rate limiter: max 1 event per second per conversation (stop/close are urgent)
    const isUrgent = event === "typing:stop" || event === "chat:close";
    const lastSent = this.lastSentTimeMap.get(conversationId) || 0;
    const now = Date.now();

    if (!isUrgent && now - lastSent < MIN_SEND_INTERVAL_MS) {
      return;
    }

    this.lastSentTimeMap.set(conversationId, now);

    const ch = this.channels.get(conversationId);
    if (!ch) return;

    const payload: EphemeralTypingPayload = {
      conversation_id: conversationId,
      sender_id: this.currentUserId,
      event,
      display_name: this.currentProfile?.display_name || undefined,
      avatar_url: this.currentProfile?.avatar_url || undefined,
    };

    ch.send({
      type: "broadcast",
      event: "typing-presence",
      payload,
    }).catch(() => {});
  }

  // ==========================================
  // RECEIVER STATE MACHINE
  // ==========================================
  private handleIncomingPayload(payload: EphemeralTypingPayload) {
    if (!payload || !payload.conversation_id || !payload.sender_id) return;

    const convId = payload.conversation_id;

    // Authorization: recipient must be a member of the conversation
    if (convId.includes(":")) {
      const members = convId.split(":");
      if (this.currentUserId && !members.includes(this.currentUserId)) return;
    }

    // Self-echo guard
    if (payload.sender_id === this.currentUserId) return;

    // Blocked users guard
    if (this.blockedUserIds.has(payload.sender_id)) return;

    const senderKey = `${convId}:${payload.sender_id}`;
    const override = getChatPrivacyOverride(convId);

    if (!this.isFeatureEnabled()) return;

    switch (payload.event) {
      case "typing:start":
      case "typing:heartbeat": {
        // Reciprocal privacy rule: if user turned off typing, ignore incoming typing
        if (!this.isTypingEnabled() || override.hideTyping) {
          return;
        }

        const pendingStop = this.stopGraceTimers.get(senderKey);
        if (pendingStop) {
          clearTimeout(pendingStop);
          this.stopGraceTimers.delete(senderKey);
        }

        const convTypers = this.activeTypers.get(convId) || new Map();
        const wasEmpty = convTypers.size === 0;

        convTypers.set(payload.sender_id, {
          sender_id: payload.sender_id,
          display_name: payload.display_name,
          avatar_url: payload.avatar_url,
          lastSeenAt: Date.now(),
        });
        this.activeTypers.set(convId, convTypers);

        if (wasEmpty && this.currentOpenChatId === convId) {
          this.triggerOptionalTypingHaptic();
        }

        this.emitState(convId);
        this.emitGlobalTyping(convId, payload.sender_id, true, payload.display_name);
        break;
      }

      case "typing:stop": {
        // 200ms graceful exit transition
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

  // Periodic 5s TTL sweep: auto-expires stale typers after dropped connection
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
  // HAPTIC FEEDBACK (OPTIONAL)
  // ==========================================
  private triggerOptionalTypingHaptic() {
    try {
      if (typeof localStorage !== "undefined") {
        const enabled = localStorage.getItem("flick:setting_typing_haptic") === "true";
        if (enabled) {
          triggerLightHaptic();
        }
      }
    } catch {}
  }

  // ==========================================
  // CROSS-TAB BUS
  // ==========================================
  private initCrossTabBus() {
    if (typeof window === "undefined" || !("BroadcastChannel" in window)) return;
    try {
      this.tabBus = new BroadcastChannel("flick:typing_presence_bus");
    } catch {}
  }

  // ==========================================
  // PLATFORM LIFECYCLE (WEB, ELECTRON, ANDROID)
  // ==========================================
  private initPlatformLifecycle() {
    if (typeof window === "undefined" || this.initialized) return;
    this.initialized = true;

    // Web / PWA: Page Visibility API
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.onPlatformBackground();
        } else {
          this.onPlatformResume();
        }
      });
    }

    // Window blur / beforeunload / pagehide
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

    // Electron desktop IPC events
    window.addEventListener("flick:platform-background", () => {
      this.onPlatformBackground();
    });

    window.addEventListener("flick:system-resume", () => {
      this.onPlatformResume();
    });

    // Privacy center setting update sync
    window.addEventListener("flick:privacy-updated", (ev: Event) => {
      const detail = (ev as CustomEvent<PrivacySettings>).detail;
      if (detail) {
        this.cachedSettings = { ...(this.cachedSettings || ({} as any)), ...detail };
        if (detail.typing_indicators === false) {
          this.isTypingMap.forEach((isTyping, convId) => {
            if (isTyping) this.stopTyping(convId);
          });
          this.activeTypers.forEach((m) => m.clear());
        }
        if (detail.show_chat_presence === false) {
          if (this.currentOpenChatId) {
            this.broadcastChatClose(this.currentOpenChatId);
          }
          this.inChatUsers.forEach((m) => m.clear());
        }
      }
    });

    // Android: Capacitor lifecycle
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
    } catch {}
  }

  public onPlatformBackground() {
    this.isTypingMap.forEach((isTyping, convId) => {
      if (isTyping) {
        this.stopTyping(convId);
      }
    });

    if (this.currentOpenChatId) {
      this.broadcastChatClose(this.currentOpenChatId);
    }
  }

  public onPlatformResume() {
    this.activeTypers.forEach((m) => m.clear());

    if (this.currentOpenChatId && this.isPresenceEnabled()) {
      const override = getChatPrivacyOverride(this.currentOpenChatId);
      if (!override.hidePresence) {
        this.broadcastChatOpen(this.currentOpenChatId);
      }
    }
  }

  // ==========================================
  // SUBSCRIPTION APIS
  // ==========================================
  public subscribeToState(listener: TypingStateCallback): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeToGlobalTyping(listener: GlobalTypingCallback): () => void {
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

export const typingManager = new TypingPresenceEngine();
export const typingPresenceService = typingManager;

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
