/**
 * Typed bridge to Flick's native Android incoming-call & active-call service layer.
 * No-ops gracefully on web and desktop.
 */

export interface NativeCallActionPayload {
  action: "answer" | "decline" | "end";
  callId: string;
  callType?: "audio" | "video";
  callerId?: string;
  callerName?: string;
  callerHandle?: string;
  callerAvatar?: string;
  createdAt?: number;
}

interface FlickCallAndroidBridge {
  canUseFullScreenIntent?: () => boolean;
  openFullScreenIntentSettings?: () => void;
  consumePendingCallAction?: () => string;
  dismissIncomingCall?: (callId: string) => void;
  startActiveCallService?: (
    callerName: string,
    callType: string,
    callId: string,
    callerId: string,
  ) => void;
  stopActiveCallService?: () => void;
}

function getCallBridge(): FlickCallAndroidBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickCallAndroidBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

export function canUseNativeFullScreenIntent(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.canUseFullScreenIntent) return true;
  try {
    return Boolean(bridge.canUseFullScreenIntent());
  } catch {
    return true;
  }
}

export function consumePendingNativeCallAction(): NativeCallActionPayload | null {
  const bridge = getCallBridge();
  if (!bridge?.consumePendingCallAction) return null;
  try {
    const raw = bridge.consumePendingCallAction();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeCallActionPayload>;
    if (!parsed || !parsed.action || !parsed.callId) return null;
    return {
      action: parsed.action,
      callId: String(parsed.callId),
      callType: parsed.callType === "video" ? "video" : "audio",
      callerId: typeof parsed.callerId === "string" ? parsed.callerId : "",
      callerName: typeof parsed.callerName === "string" ? parsed.callerName : "Flick User",
      callerHandle: typeof parsed.callerHandle === "string" ? parsed.callerHandle : "",
      callerAvatar: typeof parsed.callerAvatar === "string" ? parsed.callerAvatar : "",
      createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function dismissNativeIncomingCall(callId?: string): void {
  const bridge = getCallBridge();
  if (!bridge?.dismissIncomingCall) return;
  try {
    bridge.dismissIncomingCall(callId || "");
  } catch {
    /* ignore */
  }
}

export function startNativeActiveCallService(params: {
  callerName: string;
  callType: "audio" | "video";
  callId: string;
  callerId: string;
}): void {
  const bridge = getCallBridge();
  if (!bridge?.startActiveCallService) return;
  try {
    bridge.startActiveCallService(
      params.callerName || "Flick Call",
      params.callType || "audio",
      params.callId || "",
      params.callerId || "",
    );
  } catch {
    /* ignore */
  }
}

export function stopNativeActiveCallService(): void {
  const bridge = getCallBridge();
  if (!bridge?.stopActiveCallService) return;
  try {
    bridge.stopActiveCallService();
  } catch {
    /* ignore */
  }
}
