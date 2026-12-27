/**
 * Unified Device JSON Preferences & Strict Chat Settings Sync.
 *
 * Stores a single versioned JSON snapshot on the device (localStorage mirrored
 * into native Android SharedPreferences via the FlickAndroid bridge when running
 * inside the APK) so themes, app preferences, muted chats, wallpapers, font
 * styles, and disappearing timers reload instantaneously (0ms) without hammering
 * the network, while strictly syncing every change to Supabase.
 */
import { supabase } from "@/integrations/supabase/client";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";

export const DEVICE_PREFS_JSON_KEY = "flick:device-prefs-json:v1";
export const CHAT_SETTINGS_EVT = "flick:chat-settings-changed";

export type CachedChatSettings = {
  bg_url: string | null;
  font_scale: number;
  font_family: string;
  disappearing_seconds: number | null;
  updated_at: string;
};

export type DevicePrefsSnapshot = {
  version: 1;
  userId?: string | null;
  mutedPeerIds: string[];
  chatSettingsByPeer: Record<string, CachedChatSettings>;
  updatedAt: string;
};

type FlickAndroidPrefsBridge = {
  saveDevicePrefs?: (json: string) => void;
  getDevicePrefs?: () => string | null;
  startFaratechServices?: () => void;
  isFaratechServiceRunning?: () => boolean;
};

const DEFAULT_CHAT_SETTINGS: CachedChatSettings = {
  bg_url: null,
  font_scale: 1,
  font_family: "system",
  disappearing_seconds: null,
  updated_at: "",
};

function getAndroidPrefsBridge(): FlickAndroidPrefsBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickAndroidPrefsBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

function emptySnapshot(): DevicePrefsSnapshot {
  return {
    version: 1,
    userId: null,
    mutedPeerIds: [],
    chatSettingsByPeer: {},
    updatedAt: new Date(0).toISOString(),
  };
}

export function readDevicePrefsJson(): DevicePrefsSnapshot {
  if (typeof window === "undefined") return emptySnapshot();
  const bridge = getAndroidPrefsBridge();
  let raw: string | null = null;

  if (bridge?.getDevicePrefs) {
    try {
      raw = bridge.getDevicePrefs();
    } catch {
      raw = null;
    }
  }
  if (!raw) {
    raw = readPersistentAuthItem(DEVICE_PREFS_JSON_KEY);
  }
  if (!raw) return emptySnapshot();

  try {
    const parsed = JSON.parse(raw) as Partial<DevicePrefsSnapshot>;
    if (!parsed || typeof parsed !== "object") return emptySnapshot();
    return {
      version: 1,
      userId: typeof parsed.userId === "string" ? parsed.userId : null,
      mutedPeerIds: Array.isArray(parsed.mutedPeerIds)
        ? parsed.mutedPeerIds.filter((x): x is string => typeof x === "string" && x.length > 0)
        : [],
      chatSettingsByPeer:
        parsed.chatSettingsByPeer && typeof parsed.chatSettingsByPeer === "object"
          ? (parsed.chatSettingsByPeer as Record<string, CachedChatSettings>)
          : {},
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return emptySnapshot();
  }
}

export function writeDevicePrefsJson(snapshot: DevicePrefsSnapshot): void {
  if (typeof window === "undefined") return;
  const serialized = JSON.stringify({
    ...snapshot,
    version: 1,
    updatedAt: new Date().toISOString(),
  });
  writePersistentAuthItem(DEVICE_PREFS_JSON_KEY, serialized);
  const bridge = getAndroidPrefsBridge();
  if (bridge?.saveDevicePrefs) {
    try {
      bridge.saveDevicePrefs(serialized);
    } catch {
      /* ignore native bridge errors */
    }
  }
}

export function saveMutedPeersToDeviceJson(userId: string, peerIds: string[]): void {
  const current = readDevicePrefsJson();
  current.userId = userId;
  current.mutedPeerIds = Array.from(new Set(peerIds.filter(Boolean)));
  writeDevicePrefsJson(current);
}

export function getCachedChatSettings(peerId?: string | null): CachedChatSettings {
  if (!peerId) return { ...DEFAULT_CHAT_SETTINGS };
  const snap = readDevicePrefsJson();
  const saved = snap.chatSettingsByPeer[peerId];
  if (!saved) return { ...DEFAULT_CHAT_SETTINGS };
  return {
    bg_url: saved.bg_url ?? null,
    font_scale: typeof saved.font_scale === "number" && Number.isFinite(saved.font_scale) ? saved.font_scale : 1,
    font_family: typeof saved.font_family === "string" && saved.font_family ? saved.font_family : "system",
    disappearing_seconds:
      typeof saved.disappearing_seconds === "number" || saved.disappearing_seconds === null
        ? saved.disappearing_seconds
        : null,
    updated_at: saved.updated_at || "",
  };
}

export function saveChatSettingsLocal(
  peerId: string,
  patch: Partial<Omit<CachedChatSettings, "updated_at">> & { updated_at?: string },
  opts?: { userId?: string | null; emit?: boolean },
): CachedChatSettings {
  const snap = readDevicePrefsJson();
  if (opts?.userId) snap.userId = opts.userId;
  const prev = snap.chatSettingsByPeer[peerId] ?? { ...DEFAULT_CHAT_SETTINGS };
  const next: CachedChatSettings = {
    bg_url: patch.bg_url !== undefined ? patch.bg_url : prev.bg_url,
    font_scale:
      patch.font_scale !== undefined && Number.isFinite(patch.font_scale)
        ? patch.font_scale
        : prev.font_scale,
    font_family: patch.font_family !== undefined ? patch.font_family : prev.font_family,
    disappearing_seconds:
      patch.disappearing_seconds !== undefined ? patch.disappearing_seconds : prev.disappearing_seconds,
    updated_at: patch.updated_at ?? new Date().toISOString(),
  };
  snap.chatSettingsByPeer[peerId] = next;
  writeDevicePrefsJson(snap);

  if (opts?.emit !== false && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<{ peerId: string; settings: CachedChatSettings }>(CHAT_SETTINGS_EVT, {
        detail: { peerId, settings: next },
      }),
    );
  }
  return next;
}

export async function persistChatSettings(
  userId: string,
  peerId: string,
  patch: Partial<Omit<CachedChatSettings, "updated_at">>,
): Promise<{ settings: CachedChatSettings; error: Error | null }> {
  const updatedAt = new Date().toISOString();
  const next = saveChatSettingsLocal(peerId, { ...patch, updated_at: updatedAt }, { userId, emit: true });
  try {
    const payload: Record<string, unknown> = {
      owner_id: userId,
      peer_id: peerId,
      updated_at: updatedAt,
    };
    if (patch.bg_url !== undefined) payload.bg_url = patch.bg_url;
    if (patch.font_scale !== undefined) payload.font_scale = patch.font_scale;
    if (patch.font_family !== undefined) payload.font_family = patch.font_family;
    if (patch.disappearing_seconds !== undefined) payload.disappearing_seconds = patch.disappearing_seconds;

    const { error } = await supabase
      .from("chat_settings")
      .upsert(payload as never, { onConflict: "owner_id,peer_id" });

    if (error) {
      return { settings: next, error: new Error(error.message) };
    }
    return { settings: next, error: null };
  } catch (err) {
    return {
      settings: next,
      error: err instanceof Error ? err : new Error("Failed to sync chat settings"),
    };
  }
}

export async function syncDevicePrefsFromCloud(userId: string): Promise<DevicePrefsSnapshot> {
  const current = readDevicePrefsJson();
  current.userId = userId;
  try {
    const [{ data: csRows }, { data: mcRows }, { data: umRows }] = await Promise.all([
      supabase
        .from("chat_settings")
        .select("peer_id, bg_url, font_scale, font_family, disappearing_seconds, updated_at")
        .eq("owner_id", userId),
      supabase.from("muted_chats").select("peer_id").eq("owner_id", userId),
      supabase.from("user_mutes").select("muted_user_id").eq("user_id", userId),
    ]);

    const mutedSet = new Set<string>();
    (mcRows ?? []).forEach((r: { peer_id: string }) => {
      if (r?.peer_id) mutedSet.add(r.peer_id);
    });
    (umRows ?? []).forEach((r: { muted_user_id: string }) => {
      if (r?.muted_user_id) mutedSet.add(r.muted_user_id);
    });
    current.mutedPeerIds = Array.from(mutedSet);

    const nextByPeer: Record<string, CachedChatSettings> = { ...current.chatSettingsByPeer };
    (csRows ?? []).forEach(
      (r: {
        peer_id: string;
        bg_url: string | null;
        font_scale: number | null;
        font_family: string | null;
        disappearing_seconds: number | null;
        updated_at: string | null;
      }) => {
        if (!r?.peer_id) return;
        const remoteUpdated = r.updated_at ?? "";
        const localUpdated = nextByPeer[r.peer_id]?.updated_at ?? "";
        if (!localUpdated || !remoteUpdated || remoteUpdated >= localUpdated) {
          nextByPeer[r.peer_id] = {
            bg_url: r.bg_url ?? null,
            font_scale: typeof r.font_scale === "number" ? r.font_scale : 1,
            font_family: r.font_family ?? "system",
            disappearing_seconds: r.disappearing_seconds ?? null,
            updated_at: remoteUpdated || new Date().toISOString(),
          };
        }
      },
    );
    current.chatSettingsByPeer = nextByPeer;
    writeDevicePrefsJson(current);
  } catch {
    /* keep existing device JSON snapshot when offline */
  }
  return current;
}

export function clearDevicePrefsUser(): void {
  const current = readDevicePrefsJson();
  current.userId = null;
  current.mutedPeerIds = [];
  current.chatSettingsByPeer = {};
  writeDevicePrefsJson(current);
}

export function ensureNativeFaratechServices(): void {
  const bridge = getAndroidPrefsBridge();
  if (bridge?.startFaratechServices) {
    try {
      bridge.startFaratechServices();
    } catch {
      /* ignore on web or restricted devices */
    }
  }
}
