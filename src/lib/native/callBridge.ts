/**
 * Typed bridge to Flick's native Android incoming-call, active-call service,
 * Picture-in-Picture (PiP), permissions, preferences, and audio-routing layer.
 * No-ops gracefully on web and desktop.
 */

export type NativeAudioRoute = "earpiece" | "speaker" | "bluetooth" | "wired";

export interface NativeCallActionPayload {
  action: "answer" | "decline" | "end" | "silence" | "open_chat" | "open_profile";
  callId: string;
  callType?: "audio" | "video";
  callerId?: string;
  callerName?: string;
  callerHandle?: string;
  callerAvatar?: string;
  createdAt?: number;
}

export interface NativeCallPermissionsStatus {
  isNativeAndroid: boolean;
  sdkInt: number;
  microphoneGranted: boolean;
  cameraGranted: boolean;
  notificationsGranted: boolean;
  fullScreenIntentGranted: boolean;
  bluetoothConnectGranted: boolean;
  batteryOptimizationIgnored: boolean;
  pipSupported: boolean;
}

interface FlickCallAndroidBridge {
  canUseFullScreenIntent?: () => boolean;
  openFullScreenIntentSettings?: () => void;
  openNotificationSettings?: () => void;
  openBatteryOptimizationSettings?: () => void;
  openAppDetailsSettings?: () => void;
  openBluetoothSettings?: () => void;
  consumePendingCallAction?: () => string;
  dismissIncomingCall?: (callId: string) => void;
  silenceIncomingRinger?: (callId?: string) => void;
  saveCallPrefs?: (json: string) => void;
  getCallPrefs?: () => string;
  getCallPermissionsStatus?: () => string;
  isAppInForeground?: () => boolean;
  startActiveCallService?: (
    callerName: string,
    callType: string,
    callId: string,
    callerId: string,
    connectedAtMs?: number,
  ) => void;
  stopActiveCallService?: () => void;
  updateActiveCallService?: (
    callerName: string,
    callType: string,
    connectedAtMs: number,
  ) => void;
  setCallPipEligible?: (eligible: boolean, isVideo: boolean) => void;
  enterCallPipMode?: () => boolean;
  isPipSupported?: () => boolean;
  setCallAudioRoute?: (route: string) => boolean;
  getAvailableAudioRoutes?: () => string;
}

function getCallBridge(): FlickCallAndroidBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickCallAndroidBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

export function isNativeCallBridgeAvailable(): boolean {
  return Boolean(getCallBridge()?.dismissIncomingCall || getCallBridge()?.startActiveCallService);
}

export function isNativeAppInForeground(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.isAppInForeground) {
    return typeof document !== "undefined" ? !document.hidden : true;
  }
  try {
    return Boolean(bridge.isAppInForeground());
  } catch {
    return typeof document !== "undefined" ? !document.hidden : true;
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

export function openNativeFullScreenIntentSettings(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.openFullScreenIntentSettings) return false;
  try {
    bridge.openFullScreenIntentSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeAppDetailsSettings(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.openAppDetailsSettings) return false;
  try {
    bridge.openAppDetailsSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeBluetoothSettings(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.openBluetoothSettings) return false;
  try {
    bridge.openBluetoothSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeNotificationSettingsPage(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.openNotificationSettings) return false;
  try {
    bridge.openNotificationSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeBatterySettingsPage(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.openBatteryOptimizationSettings) return false;
  try {
    bridge.openBatteryOptimizationSettings();
    return true;
  } catch {
    return false;
  }
}

export function saveNativeCallPrefs(prefs: Record<string, unknown> | object): void {
  const bridge = getCallBridge();
  if (!bridge?.saveCallPrefs) return;
  try {
    bridge.saveCallPrefs(JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export function getNativeCallPermissionsStatus(): NativeCallPermissionsStatus | null {
  const bridge = getCallBridge();
  if (!bridge?.getCallPermissionsStatus) return null;
  try {
    const raw = bridge.getCallPermissionsStatus();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeCallPermissionsStatus>;
    return {
      isNativeAndroid: true,
      sdkInt: typeof parsed.sdkInt === "number" ? parsed.sdkInt : 0,
      microphoneGranted: Boolean(parsed.microphoneGranted),
      cameraGranted: Boolean(parsed.cameraGranted),
      notificationsGranted: Boolean(parsed.notificationsGranted),
      fullScreenIntentGranted: Boolean(parsed.fullScreenIntentGranted),
      bluetoothConnectGranted: Boolean(parsed.bluetoothConnectGranted),
      batteryOptimizationIgnored: Boolean(parsed.batteryOptimizationIgnored),
      pipSupported: Boolean(parsed.pipSupported),
    };
  } catch {
    return null;
  }
}

export function silenceNativeIncomingRinger(callId?: string): void {
  const bridge = getCallBridge();
  if (!bridge?.silenceIncomingRinger) return;
  try {
    bridge.silenceIncomingRinger(callId || "");
  } catch {
    /* ignore */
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
    const allowed: NativeCallActionPayload["action"][] = [
      "answer",
      "decline",
      "end",
      "silence",
      "open_chat",
      "open_profile",
    ];
    if (!allowed.includes(parsed.action)) return null;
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
  connectedAtMs?: number;
}): void {
  const bridge = getCallBridge();
  if (!bridge?.startActiveCallService) return;
  try {
    bridge.startActiveCallService(
      params.callerName || "Flick Call",
      params.callType || "audio",
      params.callId || "",
      params.callerId || "",
      params.connectedAtMs || 0,
    );
  } catch {
    /* ignore */
  }
}

export function updateNativeActiveCallService(params: {
  callerName: string;
  callType: "audio" | "video";
  connectedAtMs: number;
}): void {
  const bridge = getCallBridge();
  if (!bridge?.updateActiveCallService) return;
  try {
    bridge.updateActiveCallService(
      params.callerName || "Flick Call",
      params.callType || "audio",
      params.connectedAtMs || 0,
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

export function setNativeCallPipEligible(eligible: boolean, isVideo: boolean): void {
  const bridge = getCallBridge();
  if (!bridge?.setCallPipEligible) return;
  try {
    bridge.setCallPipEligible(eligible, isVideo);
  } catch {
    /* ignore */
  }
}

export function enterNativeCallPipMode(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.enterCallPipMode) return false;
  try {
    return Boolean(bridge.enterCallPipMode());
  } catch {
    return false;
  }
}

export function isNativePipSupported(): boolean {
  const bridge = getCallBridge();
  if (!bridge?.isPipSupported) return false;
  try {
    return Boolean(bridge.isPipSupported());
  } catch {
    return false;
  }
}

export function setNativeCallAudioRoute(route: NativeAudioRoute): boolean {
  const bridge = getCallBridge();
  if (!bridge?.setCallAudioRoute) return false;
  try {
    return Boolean(bridge.setCallAudioRoute(route));
  } catch {
    return false;
  }
}

export function getNativeAvailableAudioRoutes(): NativeAudioRoute[] {
  const bridge = getCallBridge();
  if (!bridge?.getAvailableAudioRoutes) return ["speaker", "earpiece"];
  try {
    const raw = bridge.getAvailableAudioRoutes();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (r): r is NativeAudioRoute =>
          r === "earpiece" || r === "speaker" || r === "bluetooth" || r === "wired",
      );
    }
  } catch {
    /* ignore */
  }
  return ["speaker", "earpiece"];
}
