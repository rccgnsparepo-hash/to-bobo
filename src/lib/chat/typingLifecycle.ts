/**
 * Smart Real-Time Typing Push Notification Lifecycle State Machine
 *
 * Transitions per conversation:
 *   IDLE -> TYPING -> STOPPED_WITHOUT_SENDING
 *   IDLE -> TYPING -> MESSAGE_SENT
 *
 * Guarantees:
 * - Unique typing session ID per active typing burst.
 * - Never sends a push per keystroke (single typing_start per session + cooldown).
 * - Never includes draft text, characters, or message length.
 * - Sends typing_stop ONLY when a typing_start push was actually dispatched and
 *   the user stopped/cleared without sending a message.
 * - Never sends typing_stop after MESSAGE_SENT, cancel, or message deletion.
 */

export type TypingLifecycleState = "IDLE" | "TYPING" | "STOPPED_WITHOUT_SENDING" | "MESSAGE_SENT";

export type TypingPushEventKind = "typing_start" | "typing_stop" | "typing_sent";

export interface TypingPushDispatchPayload {
  kind: TypingPushEventKind;
  conversationId: string;
  sessionId: string;
  recipientIds: string[];
  timestamp: number;
}

interface SessionEntry {
  state: TypingLifecycleState;
  sessionId: string;
  pushSent: boolean;
  recipientIds: string[];
  startedAt: number;
  lastActivityAt: number;
  stopTimer: ReturnType<typeof setTimeout> | null;
}

export interface TypingPushLifecycleOptions {
  /** Idle duration after last keystroke before firing STOPPED_WITHOUT_SENDING. */
  idleStopMs?: number;
  /** Minimum cooldown between distinct typing_start pushes to the same conversation. */
  startCooldownMs?: number;
  /** Dispatcher wired to /api/notify (never receives draft content). */
  onDispatch: (payload: TypingPushDispatchPayload) => void;
  /** Optional privacy gate checked before dispatching any push. */
  isEnabled?: () => boolean;
}

const DEFAULT_IDLE_STOP_MS = 9000;
const DEFAULT_START_COOLDOWN_MS = 25000;

export class TypingPushLifecycle {
  private sessions = new Map<string, SessionEntry>();
  private lastStartPushAt = new Map<string, number>();
  private readonly idleStopMs: number;
  private readonly startCooldownMs: number;
  private readonly onDispatch: (payload: TypingPushDispatchPayload) => void;
  private readonly isEnabled: () => boolean;

  constructor(opts: TypingPushLifecycleOptions) {
    this.idleStopMs = opts.idleStopMs ?? DEFAULT_IDLE_STOP_MS;
    this.startCooldownMs = opts.startCooldownMs ?? DEFAULT_START_COOLDOWN_MS;
    this.onDispatch = opts.onDispatch;
    this.isEnabled = opts.isEnabled ?? (() => true);
  }

  public getState(conversationId: string): TypingLifecycleState {
    return this.sessions.get(conversationId)?.state ?? "IDLE";
  }

  public getSessionId(conversationId: string): string | null {
    return this.sessions.get(conversationId)?.sessionId ?? null;
  }

  /**
   * Call when the user changes composer input.
   * Only pass whether input has non-whitespace text — NEVER pass the draft string.
   */
  public onTypingActivity(
    conversationId: string,
    recipientIds: string[],
    hasText: boolean,
    now = Date.now(),
  ): void {
    if (!conversationId || recipientIds.length === 0) return;

    if (!hasText) {
      this.triggerStoppedWithoutSending(conversationId, now);
      return;
    }

    const current = this.sessions.get(conversationId);
    if (current && current.state === "TYPING") {
      current.lastActivityAt = now;
      current.recipientIds = recipientIds;
      this.scheduleStopTimer(conversationId);
      return;
    }

    // Start a fresh typing session
    const sessionId = `ts-${Math.random().toString(36).slice(2, 9)}-${now}`;
    const entry: SessionEntry = {
      state: "TYPING",
      sessionId,
      pushSent: false,
      recipientIds,
      startedAt: now,
      lastActivityAt: now,
      stopTimer: null,
    };

    const hasPrevPush = this.lastStartPushAt.has(conversationId);
    const lastPush = this.lastStartPushAt.get(conversationId) ?? 0;
    const allowed = this.isEnabled() && (!hasPrevPush || now - lastPush >= this.startCooldownMs);
    if (allowed) {
      entry.pushSent = true;
      this.lastStartPushAt.set(conversationId, now);
      this.onDispatch({
        kind: "typing_start",
        conversationId,
        sessionId,
        recipientIds,
        timestamp: now,
      });
    }

    this.sessions.set(conversationId, entry);
    this.scheduleStopTimer(conversationId);
  }

  /**
   * Call immediately when the user sends a message in this conversation.
   * Cancels any pending stop alert and replaces an active typing push in place.
   */
  public markMessageSent(conversationId: string, now = Date.now()): void {
    const entry = this.sessions.get(conversationId);
    if (!entry) return;
    if (entry.stopTimer) {
      clearTimeout(entry.stopTimer);
      entry.stopTimer = null;
    }
    const hadPush = entry.pushSent;
    const recipientIds = entry.recipientIds;
    const sessionId = entry.sessionId;
    entry.state = "MESSAGE_SENT";
    entry.pushSent = false;

    if (hadPush && this.isEnabled() && recipientIds.length > 0) {
      this.onDispatch({
        kind: "typing_sent",
        conversationId,
        sessionId,
        recipientIds,
        timestamp: now,
      });
    }
  }

  /**
   * Explicitly cancel the session (e.g. thread deleted or user intentionally closed composer).
   */
  public cancel(conversationId: string): void {
    const entry = this.sessions.get(conversationId);
    if (!entry) return;
    if (entry.stopTimer) {
      clearTimeout(entry.stopTimer);
      entry.stopTimer = null;
    }
    this.sessions.delete(conversationId);
  }

  /**
   * Trigger STOPPED_WITHOUT_SENDING for an active session (also invoked by idle timer).
   */
  public triggerStoppedWithoutSending(conversationId: string, now = Date.now()): void {
    const entry = this.sessions.get(conversationId);
    if (!entry || entry.state !== "TYPING") return;
    if (entry.stopTimer) {
      clearTimeout(entry.stopTimer);
      entry.stopTimer = null;
    }

    const hadPush = entry.pushSent;
    const recipientIds = entry.recipientIds;
    const sessionId = entry.sessionId;
    entry.state = "STOPPED_WITHOUT_SENDING";
    entry.pushSent = false;

    if (hadPush && this.isEnabled() && recipientIds.length > 0) {
      this.onDispatch({
        kind: "typing_stop",
        conversationId,
        sessionId,
        recipientIds,
        timestamp: now,
      });
    }
  }

  public dispose(): void {
    for (const entry of this.sessions.values()) {
      if (entry.stopTimer) {
        clearTimeout(entry.stopTimer);
      }
    }
    this.sessions.clear();
  }

  private scheduleStopTimer(conversationId: string): void {
    const entry = this.sessions.get(conversationId);
    if (!entry) return;
    if (entry.stopTimer) {
      clearTimeout(entry.stopTimer);
    }
    entry.stopTimer = setTimeout(() => {
      this.triggerStoppedWithoutSending(conversationId, Date.now());
    }, this.idleStopMs);
  }
}
