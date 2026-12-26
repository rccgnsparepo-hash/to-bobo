/**
 * Unified, synchronous mute store for Flick.
 * Backed by localStorage for 0ms checks inside every notification gate
 * (notch banner, audio, smartPush, realtimeNotifications) and synced with
 * Supabase `muted_chats` & `user_mutes` across devices/tabs.
 */
import { supabase } from "@/integrations/supabase/client";

const MUTE_EVT = "flick:chat-mute-changed";

let activeUserId: string | null = null;
const mutedPeerIds = new Set<string>();
let hydratedForUser: string | null = null;

function storageKey(uid: string): string {
  return `flick:muted-peers:${uid}`;
}

function persistLocal() {
  if (!activeUserId) return;
  try {
    localStorage.setItem(storageKey(activeUserId), JSON.stringify(Array.from(mutedPeerIds)));
  } catch {
    /* ignore storage quota */
  }
}

export function setMuteStoreUser(userId: string | null) {
  if (activeUserId === userId) return;
  activeUserId = userId;
  mutedPeerIds.clear();
  hydratedForUser = null;
  if (!userId) return;
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          if (typeof id === "string" && id) mutedPeerIds.add(id);
        });
      }
    }
  } catch {
    /* ignore */
  }
}

export function isPeerMuted(peerId?: string | null): boolean {
  if (!peerId) return false;
  return mutedPeerIds.has(peerId);
}

export function getMutedPeerIds(): string[] {
  return Array.from(mutedPeerIds);
}

export function setPeerMutedLocal(peerId: string, muted: boolean, emit = false) {
  if (!peerId) return;
  if (muted) mutedPeerIds.add(peerId);
  else mutedPeerIds.delete(peerId);
  persistLocal();
  if (emit && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(MUTE_EVT, { detail: { peerId, muted } }));
  }
}

export async function syncMutedPeersFromCloud(userId: string, force = false): Promise<string[]> {
  if (!userId) return [];
  setMuteStoreUser(userId);
  if (!force && hydratedForUser === userId) {
    return Array.from(mutedPeerIds);
  }
  hydratedForUser = userId;
  try {
    const [{ data: mc }, { data: um }] = await Promise.all([
      supabase.from("muted_chats").select("peer_id").eq("owner_id", userId),
      supabase.from("user_mutes").select("muted_user_id").eq("user_id", userId),
    ]);
    mutedPeerIds.clear();
    (mc ?? []).forEach((r: { peer_id: string }) => {
      if (r?.peer_id) mutedPeerIds.add(r.peer_id);
    });
    (um ?? []).forEach((r: { muted_user_id: string }) => {
      if (r?.muted_user_id) mutedPeerIds.add(r.muted_user_id);
    });
    persistLocal();
  } catch {
    /* keep cached local set when offline */
  }
  return Array.from(mutedPeerIds);
}
