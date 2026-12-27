/**
 * Unified, synchronous mute store for Flick.
 * Backed by persistent native storage (localStorage mirrored to Android SharedPreferences
 * + unified device JSON snapshot) for 0ms checks inside every notification gate
 * (notch banner, audio, smartPush, realtimeNotifications) and strictly synced with
 * Supabase `muted_chats` & `user_mutes` across devices/tabs.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";
import { readDevicePrefsJson, saveMutedPeersToDeviceJson } from "@/lib/devicePrefsSync";

const MUTE_EVT = "flick:chat-mute-changed";

let activeUserId: string | null = null;
const mutedPeerIds = new Set<string>();
let hydratedForUser: string | null = null;

function storageKey(uid: string): string {
  return `flick:muted-peers:${uid}`;
}

function persistLocal() {
  if (!activeUserId) return;
  const list = Array.from(mutedPeerIds);
  try {
    writePersistentAuthItem(storageKey(activeUserId), JSON.stringify(list));
  } catch {
    /* ignore storage quota */
  }
  saveMutedPeersToDeviceJson(activeUserId, list);
}

export function setMuteStoreUser(userId: string | null) {
  if (activeUserId === userId) return;
  activeUserId = userId;
  mutedPeerIds.clear();
  hydratedForUser = null;
  if (!userId) return;
  try {
    const raw = readPersistentAuthItem(storageKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          if (typeof id === "string" && id) mutedPeerIds.add(id);
        });
      }
    }
    if (mutedPeerIds.size === 0) {
      const snap = readDevicePrefsJson();
      if (snap.userId === userId && Array.isArray(snap.mutedPeerIds)) {
        snap.mutedPeerIds.forEach((id) => {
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
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(MUTE_EVT, { detail: { synced: true } }));
    }
  } catch {
    /* keep cached local set when offline */
  }
  return Array.from(mutedPeerIds);
}
