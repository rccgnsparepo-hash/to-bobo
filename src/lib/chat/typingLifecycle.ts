/**
 * Deprecated Push Typing Lifecycle Stub.
 *
 * Typing push notifications ("was typing but didn't send", "started typing")
 * have been permanently removed from Flick.
 * Real-time typing indicators run exclusively through `typingPresenceService`
 * over ephemeral in-app Supabase Realtime broadcast channels.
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

export interface TypingPushLifecycleOptions {
  idleStopMs?: number;
  startCooldownMs?: number;
  onDispatch?: (payload: TypingPushDispatchPayload) => void;
  isEnabled?: () => boolean;
}

export class TypingPushLifecycle {
  constructor(_opts?: TypingPushLifecycleOptions) {
    // Intentionally no-op: typing events must never generate push notifications.
  }

  public getState(_conversationId: string): TypingLifecycleState {
    return "IDLE";
  }

  public getSessionId(_conversationId: string): string | null {
    return null;
  }

  public onTypingActivity(
    _conversationId: string,
    _recipientIds: string[],
    _hasText: boolean,
    _now?: number,
  ): void {
    // Intentionally no-op.
  }

  public markMessageSent(_conversationId: string, _now?: number): void {
    // Intentionally no-op.
  }

  public cancel(_conversationId: string): void {
    // Intentionally no-op.
  }

  public triggerStoppedWithoutSending(_conversationId: string, _now?: number): void {
    // Intentionally no-op.
  }

  public dispose(): void {
    // Intentionally no-op.
  }
}
