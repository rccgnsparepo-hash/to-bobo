// WebRTC & Media Stream Engine for Flick Space (Live Broadcasts, Audio Rooms & Calls)
import { supabase } from "@/integrations/supabase/client";
import { getRtcConfiguration } from "@/lib/webrtcConfig";

export interface MediaDeviceState {
  hasCam: boolean;
  hasMic: boolean;
  camActive: boolean;
  micActive: boolean;
  facingMode: "user" | "environment";
  isScreenSharing: boolean;
}

export class WebRtcEngine {
  private peerConnection: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private channelName: string | null = null;
  private signalingChannel: ReturnType<typeof supabase.channel> | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private currentUserId: string = "";
  private onRemoteStreamCallback?: (stream: MediaStream) => void;
  private onConnectionStateChangeCallback?: (state: RTCPeerConnectionState) => void;

  constructor(
    currentUserId: string,
    onRemoteStream?: (stream: MediaStream) => void,
    onStateChange?: (state: RTCPeerConnectionState) => void
  ) {
    this.currentUserId = currentUserId;
    this.onRemoteStreamCallback = onRemoteStream;
    this.onConnectionStateChangeCallback = onStateChange;
  }

  public getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  public getScreenStream(): MediaStream | null {
    return this.screenStream;
  }

  /**
   * Acquire local camera & microphone media stream with widescreen HD defaults
   * and graceful fallbacks so classes and shows fill the stage cleanly.
   */
  public async startLocalMedia(
    video: boolean = true,
    audio: boolean = true,
    facingMode: "user" | "environment" = "user"
  ): Promise<MediaStream> {
    this.stopLocalMedia();

    const audioConstraints: boolean | MediaTrackConstraints = audio
      ? {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        }
      : false;

    const videoAttempts: Array<boolean | MediaTrackConstraints> = video
      ? [
          {
            facingMode,
            aspectRatio: { ideal: 16 / 9 },
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 360 },
            frameRate: { ideal: 30 },
          },
          {
            facingMode,
            aspectRatio: { ideal: 16 / 9 },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          { facingMode },
          true,
        ]
      : [false];

    let lastErr: unknown = null;
    for (const vConstraint of videoAttempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: vConstraint,
        });
        this.localStream = stream;
        return stream;
      } catch (err) {
        lastErr = err;
      }
    }

    if (video && audio) {
      const fallbackStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false,
      });
      this.localStream = fallbackStream;
      return fallbackStream;
    }

    throw lastErr || new Error("Could not access camera or microphone.");
  }

  /**
   * Replace the outgoing video track without dropping the active session.
   */
  public async replaceVideoTrack(track: MediaStreamTrack | null): Promise<void> {
    if (!this.peerConnection) return;
    const senders = this.peerConnection.getSenders();
    const videoSender = senders.find((s) => s.track?.kind === "video");
    if (videoSender) {
      await videoSender.replaceTrack(track);
    } else if (track && this.localStream) {
      this.peerConnection.addTrack(track, this.localStream);
    }
  }

  /**
   * Switch between front and rear cameras without disconnecting viewers.
   */
  public async switchCamera(facingMode: "user" | "environment"): Promise<MediaStream> {
    const existingAudio = this.localStream?.getAudioTracks() ?? [];
    const oldVideoTracks = this.localStream?.getVideoTracks() ?? [];

    let newVideoStream: MediaStream;
    try {
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode,
          aspectRatio: { ideal: 16 / 9 },
          width: { ideal: 1920, min: 640 },
          height: { ideal: 1080, min: 360 },
          frameRate: { ideal: 30 },
        },
      });
    } catch {
      newVideoStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode },
      });
    }

    const newVideoTrack = newVideoStream.getVideoTracks()[0];
    if (!this.screenStream && newVideoTrack) {
      await this.replaceVideoTrack(newVideoTrack);
    }

    oldVideoTracks.forEach((t) => t.stop());

    const combined = new MediaStream();
    if (newVideoTrack) combined.addTrack(newVideoTrack);
    existingAudio.forEach((t) => combined.addTrack(t));
    this.localStream = combined;
    return combined;
  }

  /**
   * Start widescreen screen sharing for classes, slides, and shows.
   */
  public async startScreenShare(onEnded?: () => void): Promise<MediaStream> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Screen sharing is not supported on this device.");
    }

    const screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
      audio: true,
    });

    this.screenStream = screenStream;
    const videoTrack = screenStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (onEnded) onEnded();
      };
      await this.replaceVideoTrack(videoTrack);
    }
    return screenStream;
  }

  /**
   * Stop screen sharing and smoothly return to the camera feed.
   */
  public async stopScreenShare(): Promise<MediaStream | null> {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      this.screenStream = null;
    }

    const camTrack = this.localStream?.getVideoTracks()[0] ?? null;
    await this.replaceVideoTrack(camTrack);
    return this.localStream;
  }

  /**
   * Initialize signaling channel.
   */
  public initSignaling(channelName: string, isInitiator: boolean): void {
    this.channelName = channelName;
    this.initPeerConnection();

    const existing = supabase.getChannels().find((c) => c.topic === `realtime:${channelName}`);
    if (existing) {
      supabase.removeChannel(existing);
    }

    this.signalingChannel = supabase.channel(channelName, {
      config: { broadcast: { self: false } },
    });

    this.signalingChannel
      .on("broadcast", { event: "webrtc:request_offer" }, async ({ payload }) => {
        if (isInitiator && payload?.viewerId) {
          await this.createAndSendOffer(payload.viewerId);
        }
      })
      .on("broadcast", { event: "webrtc:offer" }, async ({ payload }) => {
        if (isInitiator) return;
        if (payload?.targetUserId && payload.targetUserId !== this.currentUserId) return;
        await this.handleOffer(payload.sdp, payload.senderId);
      })
      .on("broadcast", { event: "webrtc:answer" }, async ({ payload }) => {
        if (!isInitiator) return;
        if (payload?.targetUserId && payload.targetUserId !== this.currentUserId) return;
        await this.handleAnswer(payload.sdp);
      })
      .on("broadcast", { event: "webrtc:candidate" }, async ({ payload }) => {
        if (payload?.targetUserId && payload.targetUserId !== this.currentUserId) return;
        if (payload?.candidate) {
          await this.handleCandidate(payload.candidate);
        }
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          if (isInitiator) {
            await this.createAndSendOffer();
          } else {
            await this.signalingChannel?.send({
              type: "broadcast",
              event: "webrtc:request_offer",
              payload: { viewerId: this.currentUserId },
            });
          }
        }
      });
  }

  private initPeerConnection(): void {
    if (this.peerConnection) {
      this.peerConnection.close();
    }

    this.peerConnection = new RTCPeerConnection(getRtcConfiguration());
    this.remoteStream = new MediaStream();
    this.pendingCandidates = [];

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => {
        this.peerConnection?.addTrack(track, this.localStream!);
      });
    }

    this.peerConnection.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        this.remoteStream?.addTrack(track);
      });
      if (this.onRemoteStreamCallback && this.remoteStream) {
        this.onRemoteStreamCallback(this.remoteStream);
      }
    };

    this.peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.signalingChannel) {
        void this.signalingChannel.send({
          type: "broadcast",
          event: "webrtc:candidate",
          payload: { candidate: event.candidate.toJSON(), senderId: this.currentUserId },
        });
      }
    };

    this.peerConnection.onconnectionstatechange = () => {
      if (this.peerConnection && this.onConnectionStateChangeCallback) {
        this.onConnectionStateChangeCallback(this.peerConnection.connectionState);
      }
    };
  }

  private async createAndSendOffer(targetUserId?: string): Promise<void> {
    if (!this.peerConnection || !this.signalingChannel) return;
    try {
      const offer = await this.peerConnection.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await this.peerConnection.setLocalDescription(offer);

      await this.signalingChannel.send({
        type: "broadcast",
        event: "webrtc:offer",
        payload: { sdp: offer, senderId: this.currentUserId, targetUserId },
      });
    } catch (err) {
      console.warn("createAndSendOffer notice:", err);
    }
  }

  private async flushCandidates(): Promise<void> {
    if (!this.peerConnection || !this.peerConnection.remoteDescription) return;
    const queued = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const c of queued) {
      try {
        await this.peerConnection.addIceCandidate(new RTCIceCandidate(c));
      } catch {}
    }
  }

  private async handleOffer(sdp: RTCSessionDescriptionInit, broadcasterId?: string): Promise<void> {
    if (!this.peerConnection || !this.signalingChannel) return;
    try {
      await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushCandidates();
      const answer = await this.peerConnection.createAnswer();
      await this.peerConnection.setLocalDescription(answer);

      await this.signalingChannel.send({
        type: "broadcast",
        event: "webrtc:answer",
        payload: { sdp: answer, senderId: this.currentUserId, targetUserId: broadcasterId },
      });
    } catch (err) {
      console.warn("handleOffer notice:", err);
    }
  }

  private async handleAnswer(sdp: RTCSessionDescriptionInit): Promise<void> {
    if (!this.peerConnection) return;
    await this.peerConnection.setRemoteDescription(new RTCSessionDescription(sdp));
    await this.flushCandidates();
  }

  private async handleCandidate(candidateInit: RTCIceCandidateInit): Promise<void> {
    if (!this.peerConnection) return;
    if (!this.peerConnection.remoteDescription) {
      this.pendingCandidates.push(candidateInit);
      return;
    }
    try {
      await this.peerConnection.addIceCandidate(new RTCIceCandidate(candidateInit));
    } catch (e) {
      console.warn("Failed to add ICE candidate:", e);
    }
  }

  public toggleMic(enabled: boolean): boolean {
    if (!this.localStream) return false;
    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = enabled;
    });
    return enabled;
  }

  public toggleCam(enabled: boolean): boolean {
    if (!this.localStream) return false;
    this.localStream.getVideoTracks().forEach((track) => {
      track.enabled = enabled;
    });
    return enabled;
  }

  public stopLocalMedia(): void {
    if (this.screenStream) {
      this.screenStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.screenStream = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
  }

  public close(): void {
    this.stopLocalMedia();
    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }
    if (this.signalingChannel) {
      supabase.removeChannel(this.signalingChannel);
      this.signalingChannel = null;
    }
  }
}
