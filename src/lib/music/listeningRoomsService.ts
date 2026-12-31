/**
 * Real-time synchronized Listening Rooms for Flick Music.
 *
 * Architecture:
 * - Uses Flick's existing Supabase Realtime broadcast + presence channel (`music:room:{roomId}`).
 * - Each participant streams the authorized Audius track independently from Audius (or local Cache Mode).
 *   Actual music audio is NEVER routed through LiveKit or Flick's servers.
 * - Host publishes authoritative timestamps (`updatedAtMs`, `positionSec`) via both Broadcast
 *   and Supabase Presence state so listeners joining at any time sync immediately without race conditions.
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
  playbackState?: ListeningRoomPlaybackState | null;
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
const DISCOVERY_CHANNEL = "flick:music_rooms_discovery";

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
    ].slice(0, 16);
    localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(next));
    void broadcastActiveRoomDiscovery(summary);
  } catch {
    /* ignore */
  }
}

export async function broadcastActiveRoomDiscovery(summary: SavedRoomSummary): Promise<void> {
  try {
    const ch = supabase.channel(DISCOVERY_CHANNEL, {
      config: { broadcast: { self: false } },
    });
    if (ch.state !== "joined") {
      await new Promise<void>((resolve) => {
        ch.subscribe((status) => {
          if (status === "SUBSCRIBED") resolve();
        });
      });
    }
    await ch.send({
      type: "broadcast",
      event: "room:announce",
      payload: summary,
    });
  } catch {
    /* fallback */
  }
}

export function subscribeActiveRooms(onRooms: (rooms: SavedRoomSummary[]) => void): () => void {
  const activeMap = new Map<string, SavedRoomSummary>();
  
  // Seed from local recent rooms
  loadRecentListeningRooms().forEach((r) => {
    if (Date.now() - r.updatedAtMs < 6 * 3600 * 1000) {
      activeMap.set(r.roomId, r);
    }
  });
  onRooms(Array.from(activeMap.values()));

  const ch = supabase.channel(DISCOVERY_CHANNEL, {
    config: { broadcast: { self: true } },
  });

  ch.on("broadcast", { event: "room:announce" }, ({ payload }) => {
    if (payload && typeof payload === "object" && (payload as SavedRoomSummary).roomId) {
      const summary = payload as SavedRoomSummary;
      activeMap.set(summary.roomId, summary);
      onRooms(Array.from(activeMap.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs));
    }
  }).subscribe();

  return () => {
    void supabase.removeChannel(ch);
  };
}

export function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `FLK-${code}`;
}

/**
 * Normalizes raw user input (full invite URL, "FLK8A4M2P", "8A4M2P", or "FLK-8A4M2P")
 * into a canonical Listening Room channel code.
 */
export function normalizeRoomCode(rawInput: string | null | undefined): string | null {
  if (!rawInput) return null;
  let candidate = rawInput.trim();
  if (!candidate) return null;

  // Support pasting full invite links (e.g. https://itzflick.vercel.app/music/rooms?room=FLK-ABC123)
  if (candidate.includes("room=")) {
    try {
      const normalizedUrl = candidate.startsWith("http")
        ? candidate
        : `https://itzflick.vercel.app/${candidate.replace(/^\/+/, "")}`;
      const parsed = new URL(normalizedUrl);
      const fromQuery = parsed.searchParams.get("room");
      if (fromQuery) candidate = fromQuery.trim();
    } catch {
      const m = candidate.match(/[?&]room=([^&#\s]+)/i);
      if (m?.[1]) candidate = decodeURIComponent(m[1]).trim();
    }
  }

  const upper = candidate.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!upper) return null;

  const compact = upper.replace(/-/g, "");
  if (/^FLK[A-Z0-9]{4,10}$/.test(compact)) {
    return `FLK-${compact.slice(3)}`;
  }
  if (/^[A-Z0-9]{6}$/.test(compact)) {
    return `FLK-${compact}`;
  }
  return upper.slice(0, 24);
}

export function computeExpectedPosition(
  state: ListeningRoomPlaybackState,
  nowMs = Date.now(),
): number {
  if (!state.isPlaying || !state.track) return Math.max(0, state.positionSec);
  const elapsed = Math.max(0, (nowMs - state.updatedAtMs) / 1000);
  const raw = state.positionSec + elapsed;
  return state.track.durationSec > 0 ? Math.min(state.track.durationSec, raw) : raw;
}

export interface ListeningRoomConnection {
  sendPlaybackState: (state: ListeningRoomPlaybackState) => void;
  updatePresencePlayback: (state: ListeningRoomPlaybackState | null) => void;
  sendChat: (msg: ListeningRoomChatMsg) => void;
  sendReaction: (reaction: ListeningRoomReaction) => void;
  requestSync: () => void;
  leave: () => void;
}

export function connectListeningRoom(params: {
  roomId: string;
  user: ListeningRoomParticipant;
  initialHostPlaybackState?: ListeningRoomPlaybackState | null;
  onPlaybackState: (state: ListeningRoomPlaybackState) => void;
  onParticipants: (list: ListeningRoomParticipant[]) => void;
  onChat: (msg: ListeningRoomChatMsg) => void;
  onReaction: (reaction: ListeningRoomReaction) => void;
  onSyncRequested: () => void;
  onPeerJoined?: () => void;
  onStatus?: (status: string) => void;
}): ListeningRoomConnection {
  const canonicalRoomId = normalizeRoomCode(params.roomId) || params.roomId.trim().toUpperCase();
  const topic = `music:room:${canonicalRoomId}`;

  // Remove any stale duplicate channel for the same room before subscribing
  const existing = supabase.getChannels().find((c) => c.topic === `realtime:${topic}`);
  if (existing) {
    void supabase.removeChannel(existing);
  }

  let latestPlaybackState: ListeningRoomPlaybackState | null =
    params.initialHostPlaybackState ?? null;
  let lastSeenHostUpdatedAt = 0;

  const channel = supabase.channel(topic, {
    config: {
      presence: { key: params.user.userId },
      broadcast: { self: false, ack: false },
    },
  });

  const deliverPlaybackIfNewer = (incoming: ListeningRoomPlaybackState | null | undefined) => {
    if (!incoming || typeof incoming !== "object") return;
    if (typeof incoming.updatedAtMs === "number" && incoming.updatedAtMs <= lastSeenHostUpdatedAt) {
      return;
    }
    lastSeenHostUpdatedAt = incoming.updatedAtMs || Date.now();
    params.onPlaybackState(incoming);
  };

  channel
    .on("presence", { event: "sync" }, () => {
      const presenceState = channel.presenceState<ListeningRoomParticipant>();
      const byUser = new Map<string, ListeningRoomParticipant>();
      for (const entries of Object.values(presenceState)) {
        for (const entry of entries) {
          if (!entry?.userId) continue;
          const prev = byUser.get(entry.userId);
          if (!prev || (entry.isHost && !prev.isHost) || entry.joinedAtMs >= prev.joinedAtMs) {
            byUser.set(entry.userId, entry);
          }
          if (!params.user.isHost && entry.isHost && entry.playbackState) {
            deliverPlaybackIfNewer(entry.playbackState);
          }
        }
      }
      const list = Array.from(byUser.values());
      list.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.joinedAtMs - b.joinedAtMs);
      params.onParticipants(list);
    })
    .on("presence", { event: "join" }, ({ newPresences }) => {
      const joinedSomeoneElse = (newPresences || []).some(
        (p) => (p as unknown as ListeningRoomParticipant)?.userId !== params.user.userId,
      );
      if (joinedSomeoneElse) {
        params.onPeerJoined?.();
      }
    })
    .on("broadcast", { event: "playback:state" }, ({ payload }) => {
      if (payload && typeof payload === "object") {
        deliverPlaybackIfNewer(payload as ListeningRoomPlaybackState);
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
        await channel.track({
          ...params.user,
          playbackState: params.user.isHost ? latestPlaybackState : undefined,
        });
        if (!params.user.isHost) {
          void channel.send({
            type: "broadcast",
            event: "room:sync-request",
            payload: { userId: params.user.userId },
          });
        } else if (latestPlaybackState) {
          void channel.send({
            type: "broadcast",
            event: "playback:state",
            payload: latestPlaybackState,
          });
        }
      }
    });

  return {
    sendPlaybackState(state) {
      latestPlaybackState = state;
      void channel.send({ type: "broadcast", event: "playback:state", payload: state });
      if (params.user.isHost) {
        void channel.track({
          ...params.user,
          playbackState: state,
        });
      }
    },
    updatePresencePlayback(state) {
      latestPlaybackState = state;
      if (params.user.isHost) {
        void channel.track({
          ...params.user,
          playbackState: state,
        });
      }
    },
    sendChat(msg) {
      void channel.send({ type: "broadcast", event: "room:chat", payload: msg });
    },
    sendReaction(reaction) {
      void channel.send({ type: "broadcast", event: "room:reaction", payload: reaction });
    },
    requestSync() {
      lastSeenHostUpdatedAt = 0;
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
