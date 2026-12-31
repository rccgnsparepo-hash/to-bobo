/**
 * Real-time synchronized Listening Rooms for Flick Music.
 *
 * Architecture:
 * - Uses Flick's existing Supabase Realtime broadcast + presence channel (`music:room:{roomId}`).
 * - Each participant streams the authorized Audius track independently from Audius.
 *   Actual music audio is NEVER routed through LiveKit or Flick's servers.
 * - Host-controlled playback publishes authoritative timestamps (`updatedAtMs`, `positionSec`)
 *   so listeners stay drift-compensated within ~1.5–2 seconds.
 */

import { supabase } from "@/integrations/supabase/client";
import type { MusicTrack } from "@/lib/music/types";

export interface ListeningRoomParticipant {
  userId: string;
  name: string;
  handle: string;
  avatarUrl?: string | null;
  isHost: boolean;
  joinedAtMs: number;
}

export interface ListeningRoomChatMsg {
  id: string;
  userId: string;
  name: string;
  handle: string;
  text: string;
  sentAtMs: number;
}

export interface ListeningRoomReaction {
  id: string;
  userId: string;
  name: string;
  emoji: string;
  sentAtMs: number;
}

export interface ListeningRoomPlaybackState {
  track: MusicTrack | null;
  queue: MusicTrack[];
  isPlaying: boolean;
  positionSec: number;
  updatedAtMs: number;
  hostId: string;
  roomName: string;
}

export interface SavedRoomSummary {
  roomId: string;
  roomName: string;
  hostId: string;
  hostName: string;
  currentTrackTitle?: string;
  currentTrackArtwork?: string | null;
  updatedAtMs: number;
}

const RECENT_ROOMS_KEY = "flick:music:recent-rooms:v1";

export function loadRecentListeningRooms(): SavedRoomSummary[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_ROOMS_KEY);
    return raw ? (JSON.parse(raw) as SavedRoomSummary[]) : [];
  } catch {
    return [];
  }
}

export function rememberListeningRoom(summary: SavedRoomSummary): void {
  if (typeof localStorage === "undefined") return;
  try {
    const next = [
      summary,
      ...loadRecentListeningRooms().filter((r) => r.roomId !== summary.roomId),
    ].slice(0, 12);
    localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `FLK-${code}`;
}

export function computeExpectedPosition(state: ListeningRoomPlaybackState, nowMs = Date.now()): number {
  if (!state.isPlaying || !state.track) return Math.max(0, state.positionSec);
  const elapsed = Math.max(0, (nowMs - state.updatedAtMs) / 1000);
  const raw = state.positionSec + elapsed;
  return state.track.durationSec > 0 ? Math.min(state.track.durationSec, raw) : raw;
}

export interface ListeningRoomConnection {
  sendPlaybackState: (state: ListeningRoomPlaybackState) => void;
  sendChat: (msg: ListeningRoomChatMsg) => void;
  sendReaction: (reaction: ListeningRoomReaction) => void;
  requestSync: () => void;
  leave: () => void;
}

export function connectListeningRoom(params: {
  roomId: string;
  user: ListeningRoomParticipant;
  onPlaybackState: (state: ListeningRoomPlaybackState) => void;
  onParticipants: (list: ListeningRoomParticipant[]) => void;
  onChat: (msg: ListeningRoomChatMsg) => void;
  onReaction: (reaction: ListeningRoomReaction) => void;
  onSyncRequested: () => void;
  onStatus?: (status: string) => void;
}): ListeningRoomConnection {
  const channel = supabase.channel(`music:room:${params.roomId}`, {
    config: {
      presence: { key: params.user.userId },
      broadcast: { self: false, ack: false },
    },
  });

  channel
    .on("presence", { event: "sync" }, () => {
      const presenceState = channel.presenceState<ListeningRoomParticipant>();
      const list: ListeningRoomParticipant[] = [];
      for (const entries of Object.values(presenceState)) {
        if (entries[0]) list.push(entries[0]);
      }
      list.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.joinedAtMs - b.joinedAtMs);
      params.onParticipants(list);
    })
    .on("broadcast", { event: "playback:state" }, ({ payload }) => {
      if (payload && typeof payload === "object") {
        params.onPlaybackState(payload as ListeningRoomPlaybackState);
      }
    })
    .on("broadcast", { event: "room:chat" }, ({ payload }) => {
      if (payload && typeof payload === "object") {
        params.onChat(payload as ListeningRoomChatMsg);
      }
    })
    .on("broadcast", { event: "room:reaction" }, ({ payload }) => {
      if (payload && typeof payload === "object") {
        params.onReaction(payload as ListeningRoomReaction);
      }
    })
    .on("broadcast", { event: "room:sync-request" }, () => {
      params.onSyncRequested();
    })
    .subscribe(async (status) => {
      params.onStatus?.(status);
      if (status === "SUBSCRIBED") {
        await channel.track(params.user);
        void channel.send({
          type: "broadcast",
          event: "room:sync-request",
          payload: { userId: params.user.userId },
        });
      }
    });

  return {
    sendPlaybackState(state) {
      void channel.send({ type: "broadcast", event: "playback:state", payload: state });
    },
    sendChat(msg) {
      void channel.send({ type: "broadcast", event: "room:chat", payload: msg });
    },
    sendReaction(reaction) {
      void channel.send({ type: "broadcast", event: "room:reaction", payload: reaction });
    },
    requestSync() {
      void channel.send({
        type: "broadcast",
        event: "room:sync-request",
        payload: { userId: params.user.userId },
      });
    },
    leave() {
      void channel.untrack();
      void supabase.removeChannel(channel);
    },
  };
}
