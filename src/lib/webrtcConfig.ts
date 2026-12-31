/**
 * Shared WebRTC Network Configuration (STUN / TURN / ICE / Audio constraints)
 * Used by both 1:1 DM calls (ActiveCallModal) and Flick Space live rooms (WebRtcEngine).
 *
 * TURN relays can be configured via Vite env vars in deployment:
 *   VITE_TURN_URLS=turn:turn.example.com:3478,turns:turn.example.com:5349
 *   VITE_TURN_USERNAME=your-turn-user
 *   VITE_TURN_CREDENTIAL=your-turn-password
 */

const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
  { urls: ["stun:stun2.l.google.com:19302", "stun:stun3.l.google.com:19302"] },
  { urls: "stun:stun.cloudflare.com:3478" },
];

export function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [...DEFAULT_STUN_SERVERS];

  const turnUrlsRaw = (import.meta.env.VITE_TURN_URLS as string | undefined)?.trim();
  const turnUsername = (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim();
  const turnCredential = (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim();

  if (turnUrlsRaw) {
    const urls = turnUrlsRaw
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      const turnEntry: RTCIceServer = { urls };
      if (turnUsername) turnEntry.username = turnUsername;
      if (turnCredential) turnEntry.credential = turnCredential;
      servers.push(turnEntry);
    }
  }

  return servers;
}

export function hasTurnRelayConfigured(): boolean {
  const turnUrlsRaw = (import.meta.env.VITE_TURN_URLS as string | undefined)?.trim();
  return Boolean(turnUrlsRaw && turnUrlsRaw.length > 0);
}

export function getRtcConfiguration(): RTCConfiguration {
  return {
    iceServers: getIceServers(),
    iceCandidatePoolSize: 4,
    iceTransportPolicy: "all",
    bundlePolicy: "max-bundle",
    rtcpMuxPolicy: "require",
  };
}

export const CALL_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

export const CALL_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 1280, min: 320 },
  height: { ideal: 720, min: 240 },
  frameRate: { ideal: 24, max: 30 },
  facingMode: "user",
};
