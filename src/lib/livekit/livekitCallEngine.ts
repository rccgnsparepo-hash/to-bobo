import {
  ConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client";
import { apiUrl } from "@/lib/apiBase";

function normalizeWsUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, "wss://");
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, "ws://");
  return trimmed;
}

export type LiveKitCallLifecycle =
  | "idle"
  | "calling"
  | "ringing"
  | "accepting"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "ended"
  | "declined"
  | "missed"
  | "failed";

export interface LiveKitCallState {
  status: LiveKitCallLifecycle;
  roomName: string | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  facingMode: "user" | "environment";
  remoteParticipantCount: number;
  hasRemoteVideo: boolean;
  connectedAt: number | null;
  error: string | null;
}

type StateListener = (state: LiveKitCallState) => void;

/**
 * Probes whether the server-side LiveKit token endpoint is configured.
 * Never exposes secrets to the client bundle.
 */
export async function checkLiveKitConfigured(): Promise<boolean> {
  try {
    const res = await fetch(apiUrl("/api/livekit/token"), { method: "GET" });
    if (!res.ok) return false;
    const data = (await res.json()) as { configured?: boolean };
    return Boolean(data.configured);
  } catch {
    return false;
  }
}

export async function requestLiveKitToken(params: {
  roomName: string;
  participantIdentity: string;
  participantName?: string;
  accessToken: string;
}): Promise<{ token: string; serverUrl: string }> {
  const res = await fetch(apiUrl("/api/livekit/token"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.accessToken}`,
    },
    body: JSON.stringify({
      roomName: params.roomName,
      participantIdentity: params.participantIdentity,
      participantName: params.participantName,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    token?: string;
    serverUrl?: string;
    error?: string;
  };
  if (!res.ok || !payload.token || !payload.serverUrl) {
    throw new Error(payload.error || "Could not start call relay session.");
  }
  return { token: payload.token, serverUrl: payload.serverUrl };
}

/**
 * Production LiveKit call engine managing managed TURN/TLS connectivity,
 * automatic ICE restarts, reconnection, media tracks, and accurate call state.
 */
export class LiveKitCallEngine {
  private room: Room | null = null;
  private listeners = new Set<StateListener>();
  private attachedAudioEls = new Set<HTMLMediaElement>();
  private state: LiveKitCallState = {
    status: "idle",
    roomName: null,
    micEnabled: true,
    cameraEnabled: false,
    facingMode: "user",
    remoteParticipantCount: 0,
    hasRemoteVideo: false,
    connectedAt: null,
    error: null,
  };

  public getState(): LiveKitCallState {
    return { ...this.state };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patch(next: Partial<LiveKitCallState>): void {
    this.state = { ...this.state, ...next };
    const snap = this.getState();
    this.listeners.forEach((l) => l(snap));
  }

  public async connect(params: {
    roomName: string;
    participantIdentity: string;
    participantName?: string;
    authBearerToken: string;
    video: boolean;
  }): Promise<void> {
    await this.disconnect();
    this.patch({
      status: "connecting",
      roomName: params.roomName,
      cameraEnabled: params.video,
      micEnabled: true,
      error: null,
      connectedAt: null,
    });

    try {
      const { token, serverUrl } = await requestLiveKitToken({
        roomName: params.roomName,
        participantIdentity: params.participantIdentity,
        participantName: params.participantName,
        accessToken: params.authBearerToken,
      });

      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: {
          resolution: VideoPresets.h720.resolution,
          facingMode: this.state.facingMode,
        },
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        disconnectOnPageLeave: false, // preserve background calls on Android/web navigation
      });

      room.on(RoomEvent.ConnectionStateChanged, (connState) => {
        if (connState === ConnectionState.Connected) {
          this.patch({
            status: "connected",
            connectedAt: this.state.connectedAt ?? Date.now(),
            remoteParticipantCount: room.remoteParticipants.size,
            error: null,
          });
        } else if (connState === ConnectionState.Reconnecting) {
          this.patch({ status: "reconnecting" });
        } else if (connState === ConnectionState.Disconnected) {
          if (this.state.status !== "ended" && this.state.status !== "declined") {
            this.patch({ status: "ended" });
          }
        }
      });

      room.on(RoomEvent.ParticipantConnected, () => {
        this.patch({ remoteParticipantCount: room.remoteParticipants.size });
      });

      room.on(RoomEvent.ParticipantDisconnected, () => {
        this.patch({
          remoteParticipantCount: room.remoteParticipants.size,
          hasRemoteVideo: Array.from(room.remoteParticipants.values()).some((p) =>
            Array.from(p.videoTrackPublications.values()).some((pub) => pub.isSubscribed && !pub.isMuted),
          ),
        });
      });

      room.on(
        RoomEvent.TrackSubscribed,
        (track: RemoteTrack, _pub: RemoteTrackPublication, _participant: RemoteParticipant) => {
          if (track.kind === Track.Kind.Audio) {
            const el = track.attach();
            el.autoplay = true;
            el.style.display = "none";
            document.body.appendChild(el);
            this.attachedAudioEls.add(el);
          } else if (track.kind === Track.Kind.Video) {
            this.patch({ hasRemoteVideo: true });
          }
        },
      );

      room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) {
          const els = track.detach();
          els.forEach((el) => {
            el.remove();
            this.attachedAudioEls.delete(el);
          });
        } else if (track.kind === Track.Kind.Video) {
          this.patch({ hasRemoteVideo: false });
        }
      });

      this.room = room;
      await room.connect(serverUrl, token);
      await room.localParticipant.setMicrophoneEnabled(true);
      if (params.video) {
        await room.localParticipant.setCameraEnabled(true);
      }

      // Only mark connected after LiveKit confirms RoomEvent.ConnectionState === Connected
      if (room.state === ConnectionState.Connected) {
        this.patch({
          status: "connected",
          connectedAt: this.state.connectedAt ?? Date.now(),
          remoteParticipantCount: room.remoteParticipants.size,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not connect to call.";
      this.patch({ status: "failed", error: msg });
      await this.cleanupRoomOnly();
    }
  }

  public async setMicEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
    this.patch({ micEnabled: enabled });
  }

  public async setCameraEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    await this.room.localParticipant.setCameraEnabled(enabled);
    this.patch({ cameraEnabled: enabled });
  }

  public async switchCamera(): Promise<void> {
    if (!this.room) return;
    const nextFacing = this.state.facingMode === "user" ? "environment" : "user";
    const videoPub = Array.from(this.room.localParticipant.videoTrackPublications.values())[0] as
      | LocalTrackPublication
      | undefined;
    if (videoPub?.videoTrack && "restartTrack" in videoPub.videoTrack) {
      await (videoPub.videoTrack as unknown as { restartTrack: (opts: { facingMode: string }) => Promise<void> }).restartTrack({
        facingMode: nextFacing,
      });
    }
    this.patch({ facingMode: nextFacing });
  }

  private async cleanupRoomOnly(): Promise<void> {
    this.attachedAudioEls.forEach((el) => {
      try {
        el.remove();
      } catch {
        /* ignore */
      }
    });
    this.attachedAudioEls.clear();
    if (this.room) {
      try {
        await this.room.disconnect();
      } catch {
        /* ignore */
      }
      this.room = null;
    }
  }

  public async disconnect(terminalStatus: LiveKitCallLifecycle = "ended"): Promise<void> {
    await this.cleanupRoomOnly();
    if (this.state.status !== "idle") {
      this.patch({
        status: terminalStatus,
        remoteParticipantCount: 0,
        hasRemoteVideo: false,
      });
    }
  }
}

export const liveKitCallEngine = new LiveKitCallEngine();

export interface FetchLiveKitTokenParams {
  callId: string;
  peerId?: string;
  displayName?: string;
  callType: "audio" | "video";
}

export interface FetchLiveKitTokenResult {
  available: boolean;
  token?: string;
  url?: string;
  roomName?: string;
}

/**
 * Fetches a short-lived LiveKit token from `/api/livekit/token` using the active
 * user session token. Returns `{ available: false }` cleanly when server secrets
 * (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) are not yet configured.
 */
export async function fetchLiveKitToken(
  params: FetchLiveKitTokenParams,
): Promise<FetchLiveKitTokenResult> {
  try {
    const roomName = `flick_${params.callId.replace(/[^a-zA-Z0-9_\-:.]/g, "_")}`.slice(0, 120);
    const { supabase } = await import("@/integrations/supabase/client");
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData?.session?.access_token;
    const identity = sessionData?.session?.user?.id;
    if (!accessToken || !identity) {
      return { available: false };
    }

    const res = await fetch(apiUrl("/api/livekit/token"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        roomName,
        participantIdentity: identity,
        participantName: params.displayName || "Flick User",
      }),
    });

    if (!res.ok) {
      return { available: false };
    }

    const payload = (await res.json().catch(() => ({}))) as {
      token?: string;
      serverUrl?: string;
    };
    if (!payload.token || !payload.serverUrl) {
      return { available: false };
    }

    return {
      available: true,
      token: payload.token,
      url: normalizeWsUrl(payload.serverUrl),
      roomName,
    };
  } catch {
    return { available: false };
  }
}

export interface LiveKitControllerConnectOpts {
  callId: string;
  peerId?: string;
  roomName?: string;
  displayName: string;
  callType: "audio" | "video";
  facingMode: "user" | "environment";
  initialMicMuted?: boolean;
  initialVideoOff?: boolean;
  onConnected: () => void;
  onReconnecting: () => void;
  onReconnected: () => void;
  onDisconnected: (reason?: string) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onLocalStream: (stream: MediaStream) => void;
  onPeerMediaState: (state: { hasVideo: boolean; micMuted: boolean }) => void;
  onQualityChanged?: (level: "good" | "fair" | "poor") => void;
}

/**
 * Room adapter integrated with `CallSessionManager` for 1:1 audio/video calls over
 * LiveKit SFU + managed TURN/TLS.
 */
export class LiveKitCallController {
  private room: Room | null = null;
  private facingMode: "user" | "environment" = "user";
  private remoteStream = new MediaStream();
  private localStream = new MediaStream();
  private connectedOnce = false;
  private remoteJoinedOnce = false;

  private emitPeerMediaState(opts: LiveKitControllerConnectOpts): void {
    if (!this.room) return;
    let hasVideo = false;
    let micMuted = true;
    for (const participant of this.room.remoteParticipants.values()) {
      for (const pub of participant.videoTrackPublications.values()) {
        if (pub.isSubscribed && !pub.isMuted && pub.track) {
          hasVideo = true;
        }
      }
      for (const pub of participant.audioTrackPublications.values()) {
        if (pub.isSubscribed && !pub.isMuted && pub.track) {
          micMuted = false;
        }
      }
    }
    opts.onPeerMediaState({ hasVideo, micMuted });
  }

  private emitLocalStream(opts: LiveKitControllerConnectOpts): void {
    if (!this.room) return;
    const next = new MediaStream();
    for (const pub of this.room.localParticipant.trackPublications.values()) {
      if (pub.track?.mediaStreamTrack) {
        next.addTrack(pub.track.mediaStreamTrack);
      }
    }
    this.localStream = next;
    opts.onLocalStream(this.localStream);
  }

  public async connect(
    opts: LiveKitControllerConnectOpts,
    token: string,
    url: string,
  ): Promise<void> {
    await this.disconnect();
    this.facingMode = opts.facingMode || "user";
    this.remoteStream = new MediaStream();
    this.localStream = new MediaStream();
    this.connectedOnce = false;
    this.remoteJoinedOnce = false;

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: VideoPresets.h720.resolution,
        facingMode: this.facingMode,
      },
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      disconnectOnPageLeave: false,
    });

    room.on(RoomEvent.ConnectionStateChanged, (connState) => {
      if (connState === ConnectionState.Connected) {
        if (room.remoteParticipants.size > 0) {
          this.remoteJoinedOnce = true;
          if (this.connectedOnce) {
            opts.onReconnected();
          } else {
            this.connectedOnce = true;
            opts.onConnected();
          }
        }
        // If remoteParticipants.size === 0, stay in "connecting" until ParticipantConnected or TrackSubscribed!
      } else if (connState === ConnectionState.Reconnecting) {
        opts.onReconnecting();
      } else if (connState === ConnectionState.Disconnected) {
        opts.onDisconnected("Call ended.");
      }
    });

    room.on(RoomEvent.ParticipantConnected, () => {
      this.remoteJoinedOnce = true;
      if (!this.connectedOnce && room.state === ConnectionState.Connected) {
        this.connectedOnce = true;
        opts.onConnected();
      }
      this.emitPeerMediaState(opts);
    });

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
      this.remoteJoinedOnce = true;
      if (track.mediaStreamTrack) {
        const exists = this.remoteStream
          .getTracks()
          .some((t) => t.id === track.mediaStreamTrack!.id);
        if (!exists) {
          this.remoteStream.addTrack(track.mediaStreamTrack);
        }
        opts.onRemoteStream(this.remoteStream);
      }
      if (!this.connectedOnce && room.state === ConnectionState.Connected) {
        this.connectedOnce = true;
        opts.onConnected();
      }
      this.emitPeerMediaState(opts);
    });

    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
      if (track.mediaStreamTrack) {
        this.remoteStream.removeTrack(track.mediaStreamTrack);
        opts.onRemoteStream(this.remoteStream);
      }
      this.emitPeerMediaState(opts);
    });

    room.on(RoomEvent.LocalTrackPublished, () => this.emitLocalStream(opts));
    room.on(RoomEvent.LocalTrackUnpublished, () => this.emitLocalStream(opts));
    room.on(RoomEvent.TrackMuted, () => this.emitPeerMediaState(opts));
    room.on(RoomEvent.TrackUnmuted, () => this.emitPeerMediaState(opts));
    room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
      if (!opts.onQualityChanged || !participant.isLocal) return;
      if (quality === ConnectionQuality.Excellent || quality === ConnectionQuality.Good) {
        opts.onQualityChanged("good");
      } else if (quality === ConnectionQuality.Poor) {
        opts.onQualityChanged("fair");
      } else if (quality === ConnectionQuality.Lost) {
        opts.onQualityChanged("poor");
      }
    });

    room.on(RoomEvent.ParticipantDisconnected, () => {
      if (this.remoteJoinedOnce && room.remoteParticipants.size === 0 && this.connectedOnce) {
        opts.onDisconnected("Call ended by peer.");
      }
    });

    this.room = room;
    await room.connect(normalizeWsUrl(url), token);
    if (room.remoteParticipants.size > 0) {
      this.remoteJoinedOnce = true;
    }

    if (!opts.initialMicMuted) {
      try {
        await room.localParticipant.setMicrophoneEnabled(true);
      } catch (err) {
        console.warn("[LiveKit] Microphone enable warning:", err);
      }
    }
    if (opts.callType === "video" && !opts.initialVideoOff) {
      try {
        await room.localParticipant.setCameraEnabled(true);
      } catch (err) {
        console.warn("[LiveKit] Camera enable warning:", err);
      }
    }
    this.emitLocalStream(opts);

    if (
      room.state === ConnectionState.Connected &&
      room.remoteParticipants.size > 0 &&
      !this.connectedOnce
    ) {
      this.connectedOnce = true;
      opts.onConnected();
    }
  }

  public async setMicEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    await this.room.localParticipant.setMicrophoneEnabled(enabled);
  }

  public async setCameraEnabled(enabled: boolean): Promise<void> {
    if (!this.room) return;
    await this.room.localParticipant.setCameraEnabled(enabled);
  }

  public async switchCamera(): Promise<"user" | "environment"> {
    const nextFacing = this.facingMode === "user" ? "environment" : "user";
    if (this.room) {
      const videoPub = Array.from(this.room.localParticipant.videoTrackPublications.values())[0] as
        | LocalTrackPublication
        | undefined;
      if (videoPub?.videoTrack && "restartTrack" in videoPub.videoTrack) {
        await (
          videoPub.videoTrack as unknown as {
            restartTrack: (opts: { facingMode: string }) => Promise<void>;
          }
        ).restartTrack({ facingMode: nextFacing });
      }
    }
    this.facingMode = nextFacing;
    return nextFacing;
  }

  public async disconnect(): Promise<void> {
    if (this.room) {
      const r = this.room;
      this.room = null;
      try {
        await r.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.remoteStream = new MediaStream();
    this.localStream = new MediaStream();
  }
}
