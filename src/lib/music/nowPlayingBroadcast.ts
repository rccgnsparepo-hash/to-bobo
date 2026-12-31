/**
 * Broadcasts user's active "Now Playing" music status across chats and profiles in real-time.
 */

import { supabase } from "@/integrations/supabase/client";
import { readAppPrefs } from "@/lib/appPrefs";
import type { MusicTrack } from "@/lib/music/types";

export interface NowPlayingBroadcastPayload {
  userId: string;
  userName: string;
  userAvatar?: string | null;
  track: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  activeLyricLine?: string | null;
  updatedAtMs: number;
}

let activeChannel: ReturnType<typeof supabase.channel> | null = null;
let lastBroadcastKey = "";

export async function broadcastNowPlaying(params: {
  userId: string;
  userName: string;
  userAvatar?: string | null;
  track: MusicTrack | null;
  isPlaying: boolean;
  currentTime: number;
  activeLyricLine?: string | null;
}): Promise<void> {
  const prefs = readAppPrefs();
  if (!prefs.shareNowPlaying) {
    stopNowPlayingBroadcast(params.userId);
    return;
  }

  const trackId = params.track?.id || "";
  const key = `${params.userId}:${trackId}:${params.isPlaying ? "1" : "0"}:${Math.floor(params.currentTime / 8)}`;
  if (key === lastBroadcastKey) return;
  lastBroadcastKey = key;

  const topic = `flick:user-stream:${params.userId}`;
  if (!activeChannel || activeChannel.topic !== `realtime:${topic}`) {
    if (activeChannel) {
      await supabase.removeChannel(activeChannel);
    }
    activeChannel = supabase.channel(topic, {
      config: { broadcast: { self: false }, presence: { key: params.userId } },
    });
    await activeChannel.subscribe();
  }

  const payload: NowPlayingBroadcastPayload = {
    userId: params.userId,
    userName: params.userName,
    userAvatar: params.userAvatar,
    track: params.track,
    isPlaying: params.isPlaying,
    currentTime: params.currentTime,
    activeLyricLine: prefs.showLyricsInChat ? params.activeLyricLine : null,
    updatedAtMs: Date.now(),
  };

  try {
    await activeChannel.send({
      type: "broadcast",
      event: "now_playing",
      payload,
    });
    await activeChannel.track(payload);
  } catch {
    /* ignore network failure */
  }
}

export function stopNowPlayingBroadcast(userId: string): void {
  lastBroadcastKey = "";
  if (activeChannel) {
    void activeChannel.untrack();
    void supabase.removeChannel(activeChannel);
    activeChannel = null;
  }
}

export function subscribeUserNowPlaying(
  targetUserId: string,
  onUpdate: (payload: NowPlayingBroadcastPayload | null) => void,
): () => void {
  if (!targetUserId) return () => {};
  const topic = `flick:user-stream:${targetUserId}`;
  const ch = supabase.channel(topic, {
    config: { broadcast: { self: true }, presence: { key: targetUserId } },
  });

  ch.on("broadcast", { event: "now_playing" }, ({ payload }) => {
    if (payload && typeof payload === "object") {
      onUpdate(payload as NowPlayingBroadcastPayload);
    }
  })
    .on("presence", { event: "sync" }, () => {
      const state = ch.presenceState<NowPlayingBroadcastPayload>();
      for (const entries of Object.values(state)) {
        for (const entry of entries) {
          if (entry && entry.userId === targetUserId) {
            onUpdate(entry);
            return;
          }
        }
      }
    })
    .subscribe();

  return () => {
    void supabase.removeChannel(ch);
  };
}
