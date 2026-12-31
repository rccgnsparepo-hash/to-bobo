import { supabase } from "@/integrations/supabase/client";
import { notify } from "@/lib/notify";
import { formatMusicSharePreview, stripMusicShareToken } from "@/lib/music/musicShare";
import {
  deleteLocalGroup,
  deleteLocalGroupMessage,
  getLocalGroup,
  listGroupOutboxEntries,
  listLocalGroupMessages,
  listLocalGroups,
  removeGroupOutboxEntry,
  saveGroupOutboxEntry,
  saveLocalGroup,
  saveLocalGroupMessage,
  type GroupMemberStatus,
  type GroupOutboxEntry,
  type GroupRole,
  type LocalGroupMessageRecord,
  type LocalGroupRecord,
} from "@/lib/localDb";

export type CloudSchemaStatus = "unknown" | "ready" | "migration_required";

export type GroupRecord = LocalGroupRecord & {
  source: "cloud" | "local";
  ownerId: string;
  allowMemberAdd: boolean;
  allowMemberEditInfo: boolean;
  allowMemberSend: boolean;
  allowNewMemberHistory: boolean;
  myRole: GroupRole;
};

export type GroupMessageRecord = LocalGroupMessageRecord;

export interface GroupMemberProfile {
  id: string;
  display_name: string;
  handle: string;
  avatar_url: string | null;
  role: GroupRole;
  status: GroupMemberStatus;
  joined_at?: string;
}

export interface GroupReactionSummary {
  [messageId: string]: {
    [emoji: string]: string[]; // emoji -> user_ids
  };
}

export interface GroupReceiptSummary {
  [messageId: string]: {
    deliveredBy: string[];
    readBy: string[];
  };
}

// Untyped handle for newly-added migration tables before generated types are refreshed
const sb = supabase as any;

let cloudStatus: CloudSchemaStatus = "unknown";
let flushingOutbox = false;

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function isMissingTableError(err: { code?: string; message?: string; status?: number } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205" || err.code === "42883" || err.code === "PGRST202") return true;
  if (err.status === 404) return true;
  const msg = (err.message || "").toLowerCase();
  return msg.includes("could not find the table") || msg.includes("could not find the function") || msg.includes("does not exist");
}

function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || "").toLowerCase();
  return msg.includes("failed to fetch") || msg.includes("network") || msg.includes("timeout") || msg.includes("load failed");
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `grp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getCloudGroupsStatus(): CloudSchemaStatus {
  return cloudStatus;
}

export async function probeCloudGroupsSchema(force = false): Promise<CloudSchemaStatus> {
  if (!force && cloudStatus !== "unknown") return cloudStatus;
  try {
    const { error } = await sb.from("groups").select("id").limit(0);
    if (error && isMissingTableError(error)) {
      cloudStatus = "migration_required";
    } else if (!error) {
      cloudStatus = "ready";
    }
  } catch {
    /* leave unchanged on transient offline error */
  }
  return cloudStatus;
}

function normalizeGroup(raw: Partial<LocalGroupRecord> & { id: string; name: string }, fallbackUserId?: string): GroupRecord {
  const ownerId = raw.ownerId || raw.createdBy || fallbackUserId || "";
  return {
    ...raw,
    ownerId,
    createdBy: raw.createdBy || ownerId,
    createdAt: raw.createdAt || new Date().toISOString(),
    avatarEmoji: raw.avatarEmoji || "🔥",
    avatarUrl: raw.avatarUrl ?? null,
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds : [],
    allowMemberAdd: Boolean(raw.allowMemberAdd),
    allowMemberEditInfo: Boolean(raw.allowMemberEditInfo),
    allowMemberSend: raw.allowMemberSend !== false,
    allowNewMemberHistory: raw.allowNewMemberHistory !== false,
    myRole: raw.myRole || (ownerId && ownerId === fallbackUserId ? "owner" : "member"),
    source: raw.source === "cloud" ? "cloud" : "local",
  };
}

function formatMessagePreview(m: { content?: string | null; mediaType?: string | null; deletedForEveryoneAt?: string | null }): string {
  if (m.deletedForEveryoneAt) return "This message was deleted";
  if (m.content && m.content.trim()) {
    const musicLabel = formatMusicSharePreview(m.content);
    if (musicLabel) {
      const rest = stripMusicShareToken(m.content);
      return (rest ? `${musicLabel} · ${rest}` : musicLabel).slice(0, 80);
    }
    return m.content.trim().slice(0, 80);
  }
  if (m.mediaType === "image") return "📷 Photo";
  if (m.mediaType === "video") return "🎥 Video";
  if (m.mediaType === "audio") return "🎤 Voice note";
  if (m.mediaType === "file") return "📎 Document";
  return "";
}

function getHiddenKey(userId: string, groupId: string): string {
  return `flick:group_hidden:${userId}:${groupId}`;
}

export function readLocalHiddenMessageIds(userId: string, groupId: string): Set<string> {
  try {
    const raw = localStorage.getItem(getHiddenKey(userId, groupId));
    const arr = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveLocalHiddenMessageId(userId: string, groupId: string, msgId: string): void {
  const set = readLocalHiddenMessageIds(userId, groupId);
  set.add(msgId);
  try {
    localStorage.setItem(getHiddenKey(userId, groupId), JSON.stringify(Array.from(set).slice(-500)));
  } catch {
    /* ignore */
  }
}

function emitGroupsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("flick:groups-changed"));
  }
}

/**
 * List all groups the user belongs to, with latest message preview & unread count.
 * Authoritative source: Supabase `groups` + `group_members` + `group_messages`.
 * Offline / pre-migration fallback: IndexedDB cache.
 */
export async function listUserGroups(userId?: string | null): Promise<GroupRecord[]> {
  const localRaw = await listLocalGroups();
  const localItems = localRaw.map((g) => normalizeGroup(g, userId || undefined));

  if (!userId) return localItems;

  try {
    const { data: memberships, error: memErr } = await sb
      .from("group_members")
      .select("group_id, role, status, joined_at, last_read_at, muted")
      .eq("user_id", userId)
      .eq("status", "active");

    if (memErr) {
      if (isMissingTableError(memErr)) cloudStatus = "migration_required";
      return localItems;
    }

    cloudStatus = "ready";
    const memRows = (memberships || []) as {
      group_id: string;
      role: GroupRole;
      last_read_at: string;
    }[];
    const memByGroup = new Map(memRows.map((m) => [m.group_id, m]));
    const ids = memRows.map((m) => m.group_id).filter(Boolean);

    if (ids.length === 0) {
      // Remove stale cloud groups if user was removed from all of them
      for (const stale of localItems.filter((g) => g.source === "cloud")) {
        await deleteLocalGroup(stale.id);
      }
      return localItems.filter((g) => g.source !== "cloud");
    }

    const fetchRecentGroupMsgs = async () => {
      const full = await sb
        .from("group_messages")
        .select("id, group_id, sender_id, content, media_type, is_system, created_at, deleted_for_everyone_at")
        .in("group_id", ids)
        .order("created_at", { ascending: false })
        .limit(250);
      if (!full.error) return full;
      return await sb
        .from("group_messages")
        .select("id, group_id, sender_id, content, media_type, is_system, created_at")
        .in("group_id", ids)
        .order("created_at", { ascending: false })
        .limit(250);
    };

    const [{ data: groupRows }, { data: allMemberRows }, { data: recentMsgRows }] = await Promise.all([
      sb
        .from("groups")
        .select("id, name, avatar_emoji, avatar_url, description, owner_id, allow_member_add, allow_member_edit_info, allow_member_send, allow_new_member_history, created_at, updated_at")
        .in("id", ids)
        .order("updated_at", { ascending: false }),
      sb
        .from("group_members")
        .select("group_id, user_id")
        .in("group_id", ids)
        .eq("status", "active"),
      fetchRecentGroupMsgs(),
    ]);

    const memberIdsByGroup = new Map<string, string[]>();
    for (const row of (allMemberRows || []) as { group_id: string; user_id: string }[]) {
      const arr = memberIdsByGroup.get(row.group_id) || [];
      arr.push(row.user_id);
      memberIdsByGroup.set(row.group_id, arr);
    }

    const latestMsgByGroup = new Map<string, Record<string, unknown>>();
    const unreadByGroup = new Map<string, number>();
    for (const row of (recentMsgRows || []) as Record<string, unknown>[]) {
      const gid = String(row.group_id);
      if (!latestMsgByGroup.has(gid)) {
        latestMsgByGroup.set(gid, row);
      }
      const myMem = memByGroup.get(gid);
      if (
        myMem &&
        String(row.sender_id) !== userId &&
        !row.is_system &&
        String(row.created_at || "") > String(myMem.last_read_at || "")
      ) {
        unreadByGroup.set(gid, (unreadByGroup.get(gid) || 0) + 1);
      }
    }

    // Look up sender names for latest message previews
    const latestSenderIds = Array.from(
      new Set(
        Array.from(latestMsgByGroup.values())
          .map((m) => String(m.sender_id || ""))
          .filter((sid) => sid && sid !== userId),
      ),
    );
    const senderNameMap = new Map<string, string>();
    if (latestSenderIds.length > 0) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("id, display_name")
        .in("id", latestSenderIds);
      for (const p of (profs || []) as { id: string; display_name: string }[]) {
        senderNameMap.set(p.id, p.display_name);
      }
    }

    const cloudGroups: GroupRecord[] = ((groupRows || []) as Record<string, unknown>[]).map((g) => {
      const id = String(g.id);
      const myMem = memByGroup.get(id);
      const last = latestMsgByGroup.get(id);
      const lastSenderId = last ? String(last.sender_id || "") : "";
      const lastSender = lastSenderId === userId ? "You" : senderNameMap.get(lastSenderId) || "";

      const rec: GroupRecord = {
        id,
        name: String(g.name || "Group"),
        avatarEmoji: typeof g.avatar_emoji === "string" ? g.avatar_emoji : "🔥",
        avatarUrl: typeof g.avatar_url === "string" ? g.avatar_url : null,
        description: typeof g.description === "string" ? g.description : undefined,
        ownerId: String(g.owner_id || userId),
        createdBy: String(g.owner_id || userId),
        createdAt: String(g.created_at || new Date().toISOString()),
        updatedAt: String(g.updated_at || g.created_at || new Date().toISOString()),
        memberIds: memberIdsByGroup.get(id) || [userId],
        lastMessageText: last
          ? formatMessagePreview({
              content: typeof last.content === "string" ? last.content : null,
              mediaType: typeof last.media_type === "string" ? last.media_type : null,
              deletedForEveryoneAt: typeof last.deleted_for_everyone_at === "string" ? last.deleted_for_everyone_at : null,
            })
          : undefined,
        lastMessageSender: lastSender || undefined,
        lastMessageAt: last ? String(last.created_at) : undefined,
        unreadCount: unreadByGroup.get(id) || 0,
        allowMemberAdd: Boolean(g.allow_member_add),
        allowMemberEditInfo: Boolean(g.allow_member_edit_info),
        allowMemberSend: g.allow_member_send !== false,
        allowNewMemberHistory: g.allow_new_member_history !== false,
        myRole: myMem?.role || (String(g.owner_id) === userId ? "owner" : "member"),
        source: "cloud",
      };
      void saveLocalGroup(rec);
      return rec;
    });

    const cloudIds = new Set(cloudGroups.map((g) => g.id));
    for (const stale of localItems) {
      if (stale.source === "cloud" && !cloudIds.has(stale.id)) {
        await deleteLocalGroup(stale.id);
      }
    }

    const localOnly = localItems.filter((g) => g.source !== "cloud" && !cloudIds.has(g.id));
    return [...cloudGroups, ...localOnly].sort((a, b) =>
      String(b.lastMessageAt || b.updatedAt || b.createdAt).localeCompare(
        String(a.lastMessageAt || a.updatedAt || a.createdAt),
      ),
    );
  } catch {
    return localItems;
  }
}

export async function getGroupById(groupId: string, userId?: string | null): Promise<GroupRecord | null> {
  if (!groupId) return null;
  const cached = await getLocalGroup(groupId);

  if (userId && cloudStatus !== "migration_required") {
    try {
      const { data: grp, error } = await sb
        .from("groups")
        .select("id, name, avatar_emoji, avatar_url, description, owner_id, allow_member_add, allow_member_edit_info, allow_member_send, allow_new_member_history, created_at, updated_at")
        .eq("id", groupId)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) cloudStatus = "migration_required";
      } else if (grp) {
        cloudStatus = "ready";
        const { data: mems } = await sb
          .from("group_members")
          .select("user_id, role, status")
          .eq("group_id", groupId)
          .eq("status", "active");
        const activeRows = (mems || []) as { user_id: string; role: GroupRole }[];
        const myRow = activeRows.find((m) => m.user_id === userId);
        // Revoked / left user loses access cleanly
        if (!myRow) {
          await deleteLocalGroup(groupId);
          return null;
        }
        const rec: GroupRecord = {
          id: String(grp.id),
          name: String(grp.name || "Group"),
          avatarEmoji: typeof grp.avatar_emoji === "string" ? grp.avatar_emoji : "🔥",
          avatarUrl: typeof grp.avatar_url === "string" ? grp.avatar_url : null,
          description: typeof grp.description === "string" ? grp.description : undefined,
          ownerId: String(grp.owner_id),
          createdBy: String(grp.owner_id),
          createdAt: String(grp.created_at),
          updatedAt: String(grp.updated_at || grp.created_at),
          memberIds: activeRows.map((m) => m.user_id),
          allowMemberAdd: Boolean(grp.allow_member_add),
          allowMemberEditInfo: Boolean(grp.allow_member_edit_info),
          allowMemberSend: grp.allow_member_send !== false,
          allowNewMemberHistory: grp.allow_new_member_history !== false,
          myRole: myRow.role,
          source: "cloud",
        };
        await saveLocalGroup(rec);
        return rec;
      } else if (cached?.source === "cloud") {
        // Group deleted or user removed from it
        await deleteLocalGroup(groupId);
        return null;
      }
    } catch {
      /* offline — serve cached record */
    }
  }

  return cached ? normalizeGroup(cached, userId || undefined) : null;
}

export async function createGroup(params: {
  name: string;
  avatarEmoji: string;
  avatarFile?: File | null;
  description?: string;
  memberIds: string[];
  creatorId: string;
}): Promise<GroupRecord> {
  const cleanName = params.name.trim().slice(0, 64);
  const uniqueMembers = Array.from(new Set([params.creatorId, ...params.memberIds.filter(Boolean)]));

  // Upload optional group photo to existing public `media` bucket under `${creatorId}/group-avatars/...`
  let avatarUrl: string | null = null;
  if (params.avatarFile) {
    try {
      const ext = (params.avatarFile.name.split(".").pop() || "jpg").replace(/[^a-zA-Z0-9]/g, "");
      const path = `${params.creatorId}/group-avatars/${makeUuid()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from("media")
        .upload(path, params.avatarFile, { contentType: params.avatarFile.type || "image/jpeg", upsert: true });
      if (!upErr) {
        avatarUrl = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
      }
    } catch {
      /* continue without photo */
    }
  }

  // Atomic backend RPC creates group, owner, all selected participants & initial history in ONE transaction
  if (cloudStatus !== "migration_required") {
    try {
      const { data, error } = await sb.rpc("create_group_with_members", {
        p_name: cleanName,
        p_avatar_emoji: params.avatarEmoji || "🔥",
        p_avatar_url: avatarUrl,
        p_description: params.description?.trim() || null,
        p_member_ids: uniqueMembers.filter((id) => id !== params.creatorId),
      });

      if (error) {
        if (isMissingTableError(error)) {
          cloudStatus = "migration_required";
        } else if (!isNetworkError(error)) {
          throw error;
        }
      } else if (data && data.id) {
        cloudStatus = "ready";
        const rec: GroupRecord = {
          id: String(data.id),
          name: String(data.name || cleanName),
          avatarEmoji: String(data.avatar_emoji || params.avatarEmoji || "🔥"),
          avatarUrl: typeof data.avatar_url === "string" ? data.avatar_url : avatarUrl,
          description: typeof data.description === "string" ? data.description : undefined,
          ownerId: params.creatorId,
          createdBy: params.creatorId,
          createdAt: String(data.created_at || new Date().toISOString()),
          updatedAt: String(data.updated_at || data.created_at || new Date().toISOString()),
          memberIds: uniqueMembers,
          allowMemberAdd: Boolean(data.allow_member_add),
          allowMemberEditInfo: Boolean(data.allow_member_edit_info),
          allowMemberSend: data.allow_member_send !== false,
          allowNewMemberHistory: data.allow_new_member_history !== false,
          myRole: "owner",
          source: "cloud",
        };
        await saveLocalGroup(rec);
        emitGroupsChanged();
        return rec;
      }
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  // Pre-migration or offline fallback (still creates real UUID & navigates directly into chat!)
  const now = new Date().toISOString();
  const localRecord: GroupRecord = {
    id: makeUuid(),
    name: cleanName,
    avatarEmoji: params.avatarEmoji || "🔥",
    avatarUrl,
    description: params.description?.trim() || undefined,
    ownerId: params.creatorId,
    createdBy: params.creatorId,
    createdAt: now,
    updatedAt: now,
    memberIds: uniqueMembers,
    allowMemberAdd: false,
    allowMemberEditInfo: false,
    allowMemberSend: true,
    allowNewMemberHistory: true,
    myRole: "owner",
    source: "local",
  };
  await saveLocalGroup(localRecord);
  await saveLocalGroupMessage({
    id: makeUuid(),
    groupId: localRecord.id,
    senderId: params.creatorId,
    content: `created group "${cleanName}"`,
    isSystem: true,
    createdAt: now,
    syncStatus: "sent",
  });
  emitGroupsChanged();
  return localRecord;
}

export async function updateGroupMeta(
  group: GroupRecord,
  patch: {
    name?: string;
    description?: string;
    avatarEmoji?: string;
    avatarUrl?: string | null;
    avatarFile?: File | null;
    allowMemberAdd?: boolean;
    allowMemberEditInfo?: boolean;
    allowMemberSend?: boolean;
    allowNewMemberHistory?: boolean;
  },
  actorId: string,
): Promise<GroupRecord> {
  let nextAvatarUrl = patch.avatarUrl !== undefined ? patch.avatarUrl : group.avatarUrl ?? null;
  if (patch.avatarFile) {
    const ext = (patch.avatarFile.name.split(".").pop() || "jpg").replace(/[^a-zA-Z0-9]/g, "");
    const path = `${actorId}/group-avatars/${group.id}-${Date.now()}.${ext}`;
    const { error } = await supabase.storage
      .from("media")
      .upload(path, patch.avatarFile, { contentType: patch.avatarFile.type || "image/jpeg", upsert: true });
    if (error) throw error;
    nextAvatarUrl = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  const next: GroupRecord = {
    ...group,
    name: patch.name !== undefined ? patch.name.trim().slice(0, 64) || group.name : group.name,
    description: patch.description !== undefined ? patch.description.trim().slice(0, 280) : group.description,
    avatarEmoji: patch.avatarEmoji !== undefined ? patch.avatarEmoji : group.avatarEmoji,
    avatarUrl: nextAvatarUrl,
    allowMemberAdd: patch.allowMemberAdd !== undefined ? patch.allowMemberAdd : group.allowMemberAdd,
    allowMemberEditInfo: patch.allowMemberEditInfo !== undefined ? patch.allowMemberEditInfo : group.allowMemberEditInfo,
    allowMemberSend: patch.allowMemberSend !== undefined ? patch.allowMemberSend : group.allowMemberSend,
    allowNewMemberHistory: patch.allowNewMemberHistory !== undefined ? patch.allowNewMemberHistory : group.allowNewMemberHistory,
    updatedAt: new Date().toISOString(),
  };

  if (group.source === "cloud") {
    const { error } = await sb
      .from("groups")
      .update({
        name: next.name,
        description: next.description || null,
        avatar_emoji: next.avatarEmoji || "🔥",
        avatar_url: next.avatarUrl || null,
        allow_member_add: next.allowMemberAdd,
        allow_member_edit_info: next.allowMemberEditInfo,
        allow_member_send: next.allowMemberSend,
        allow_new_member_history: next.allowNewMemberHistory,
        updated_at: next.updatedAt,
      })
      .eq("id", group.id);
    if (error) throw error;
  }

  await saveLocalGroup(next);
  emitGroupsChanged();
  return next;
}

export async function addMembersToGroup(group: GroupRecord, userIds: string[]): Promise<GroupRecord> {
  const toAdd = Array.from(new Set(userIds.filter((id) => id && !group.memberIds.includes(id))));
  if (toAdd.length === 0) return group;

  if (group.source === "cloud") {
    const { error } = await sb.rpc("add_group_members", {
      p_group_id: group.id,
      p_user_ids: toAdd,
    });
    if (error) throw error;
  }

  const next: GroupRecord = {
    ...group,
    memberIds: Array.from(new Set([...group.memberIds, ...toAdd])),
  };
  await saveLocalGroup(next);
  emitGroupsChanged();
  return next;
}

export async function removeMemberFromGroup(group: GroupRecord, targetUserId: string): Promise<GroupRecord> {
  if (group.source === "cloud") {
    const { error } = await sb.rpc("remove_group_member", {
      p_group_id: group.id,
      p_target_user_id: targetUserId,
    });
    if (error) throw error;
  }

  const next: GroupRecord = {
    ...group,
    memberIds: group.memberIds.filter((id) => id !== targetUserId),
  };
  await saveLocalGroup(next);
  emitGroupsChanged();
  return next;
}

export async function setGroupMemberRole(
  group: GroupRecord,
  targetUserId: string,
  role: "admin" | "member",
): Promise<void> {
  if (group.source === "cloud") {
    const { error } = await sb.rpc("set_group_member_role", {
      p_group_id: group.id,
      p_target_user_id: targetUserId,
      p_role: role,
    });
    if (error) throw error;
  }
  emitGroupsChanged();
}

export async function leaveGroupById(group: GroupRecord): Promise<void> {
  if (group.source === "cloud") {
    const { error } = await sb.rpc("leave_group", { p_group_id: group.id });
    if (error) throw error;
  }
  await deleteLocalGroup(group.id);
  emitGroupsChanged();
}

export async function deleteGroupById(group: GroupRecord): Promise<void> {
  if (group.source === "cloud") {
    const { error } = await sb.from("groups").delete().eq("id", group.id);
    if (error) throw error;
  }
  await deleteLocalGroup(group.id);
  emitGroupsChanged();
}

export async function fetchGroupMemberProfiles(group: GroupRecord): Promise<GroupMemberProfile[]> {
  let roleMap = new Map<string, { role: GroupRole; status: GroupMemberStatus; joined_at?: string }>();
  let ids = [...group.memberIds];

  if (group.source === "cloud") {
    try {
      const { data: memRows } = await sb
        .from("group_members")
        .select("user_id, role, status, joined_at")
        .eq("group_id", group.id)
        .eq("status", "active");
      if (memRows && memRows.length > 0) {
        ids = (memRows as { user_id: string }[]).map((r) => r.user_id);
        for (const r of memRows as { user_id: string; role: GroupRole; status: GroupMemberStatus; joined_at?: string }[]) {
          roleMap.set(r.user_id, { role: r.role, status: r.status, joined_at: r.joined_at });
        }
      }
    } catch {
      /* fallback to cached memberIds */
    }
  }

  if (ids.length === 0) return [];
  const byId = new Map<string, GroupMemberProfile>();
  try {
    const { data } = await supabase
      .from("profiles")
      .select("id, display_name, handle, avatar_url")
      .in("id", ids);
    for (const row of (data || []) as { id: string; display_name: string; handle: string; avatar_url: string | null }[]) {
      const meta = roleMap.get(row.id);
      byId.set(row.id, {
        ...row,
        role: meta?.role || (row.id === group.ownerId ? "owner" : "member"),
        status: meta?.status || "active",
        joined_at: meta?.joined_at,
      });
    }
  } catch {
    /* offline fallback */
  }

  return ids
    .map(
      (id) =>
        byId.get(id) || {
          id,
          display_name: "Flick member",
          handle: id.slice(0, 8),
          avatar_url: null,
          role: roleMap.get(id)?.role || (id === group.ownerId ? "owner" : "member"),
          status: "active" as const,
        },
    )
    .sort((a, b) => {
      const order: Record<GroupRole, number> = { owner: 0, admin: 1, member: 2 };
      return order[a.role] - order[b.role];
    });
}

export async function resolveGroupMediaUrl(storagePath: string | null | undefined, source: "cloud" | "local"): Promise<string | null> {
  if (!storagePath) return null;
  if (storagePath.startsWith("http://") || storagePath.startsWith("https://") || storagePath.startsWith("blob:")) {
    return storagePath;
  }
  const cached = signedUrlCache.get(storagePath);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  if (source !== "cloud") return null;
  try {
    const { data, error } = await supabase.storage
      .from("group-media")
      .createSignedUrl(storagePath, 3600);
    if (!error && data?.signedUrl) {
      signedUrlCache.set(storagePath, { url: data.signedUrl, expiresAt: Date.now() + 50 * 60 * 1000 });
      return data.signedUrl;
    }
  } catch {
    /* offline */
  }
  return null;
}

export async function listGroupMessagesWithMeta(
  group: GroupRecord,
  userId: string,
): Promise<{
  messages: GroupMessageRecord[];
  reactions: GroupReactionSummary;
  receipts: GroupReceiptSummary;
}> {
  const hiddenSet = readLocalHiddenMessageIds(userId, group.id);
  const localMsgs = await listLocalGroupMessages(group.id);
  const outbox = await listGroupOutboxEntries(group.id);

  let messages: GroupMessageRecord[] = localMsgs.filter((m) => !hiddenSet.has(m.id));
  const reactions: GroupReactionSummary = {};
  const receipts: GroupReceiptSummary = {};

  if (group.source === "cloud") {
    try {
      const [{ data: msgRows, error }, { data: hiddenRows }] = await Promise.all([
        sb
          .from("group_messages")
          .select("id, group_id, sender_id, client_id, content, media_url, media_type, reply_to_id, reply_snippet, forwarded_from_id, is_system, created_at, edited_at, deleted_for_everyone_at")
          .eq("group_id", group.id)
          .order("created_at", { ascending: true })
          .limit(400),
        sb.from("group_message_hidden").select("message_id").eq("user_id", userId),
      ]);

      if (!error && msgRows) {
        for (const h of (hiddenRows || []) as { message_id: string }[]) {
          hiddenSet.add(h.message_id);
        }

        const parsed: GroupMessageRecord[] = (msgRows as Record<string, unknown>[])
          .map((r) => ({
            id: String(r.id),
            groupId: String(r.group_id),
            senderId: String(r.sender_id),
            clientId: typeof r.client_id === "string" ? r.client_id : null,
            content: typeof r.content === "string" ? r.content : null,
            mediaUrl: typeof r.media_url === "string" ? r.media_url : null,
            mediaType: typeof r.media_type === "string" ? (r.media_type as GroupMessageRecord["mediaType"]) : null,
            replyToId: typeof r.reply_to_id === "string" ? r.reply_to_id : null,
            replySnippet: typeof r.reply_snippet === "string" ? r.reply_snippet : null,
            forwardedFromId: typeof r.forwarded_from_id === "string" ? r.forwarded_from_id : null,
            isSystem: Boolean(r.is_system),
            createdAt: String(r.created_at),
            editedAt: typeof r.edited_at === "string" ? r.edited_at : null,
            deletedForEveryoneAt: typeof r.deleted_for_everyone_at === "string" ? r.deleted_for_everyone_at : null,
            syncStatus: "sent" as const,
          }))
          .filter((m) => !hiddenSet.has(m.id));

        const msgIds = parsed.map((m) => m.id);
        if (msgIds.length > 0) {
          const [{ data: rxRows }, { data: rcRows }] = await Promise.all([
            sb.from("group_message_reactions").select("message_id, user_id, emoji").in("message_id", msgIds),
            sb.from("group_message_receipts").select("message_id, user_id, delivered_at, read_at").in("message_id", msgIds),
          ]);
          for (const rx of (rxRows || []) as { message_id: string; user_id: string; emoji: string }[]) {
            if (!reactions[rx.message_id]) reactions[rx.message_id] = {};
            if (!reactions[rx.message_id][rx.emoji]) reactions[rx.message_id][rx.emoji] = [];
            if (!reactions[rx.message_id][rx.emoji].includes(rx.user_id)) {
              reactions[rx.message_id][rx.emoji].push(rx.user_id);
            }
          }
          for (const rc of (rcRows || []) as { message_id: string; user_id: string; delivered_at: string; read_at: string | null }[]) {
            if (!receipts[rc.message_id]) receipts[rc.message_id] = { deliveredBy: [], readBy: [] };
            if (!receipts[rc.message_id].deliveredBy.includes(rc.user_id)) {
              receipts[rc.message_id].deliveredBy.push(rc.user_id);
            }
            if (rc.read_at && !receipts[rc.message_id].readBy.includes(rc.user_id)) {
              receipts[rc.message_id].readBy.push(rc.user_id);
            }
          }
        }

        for (const m of parsed) {
          const rc = receipts[m.id];
          if (m.senderId === userId && rc) {
            const otherReads = rc.readBy.filter((uid) => uid !== userId);
            const otherDeliv = rc.deliveredBy.filter((uid) => uid !== userId);
            m.syncStatus = otherReads.length > 0 ? "read" : otherDeliv.length > 0 ? "delivered" : "sent";
          }
          void saveLocalGroupMessage(m);
        }
        messages = parsed;
      }
    } catch {
      /* offline — keep cached localMsgs */
    }
  }

  // Merge pending offline outbox messages honestly with syncStatus: "queued" (never faked as delivered!)
  const existingClientIds = new Set(messages.map((m) => m.clientId).filter(Boolean));
  for (const q of outbox) {
    if (existingClientIds.has(q.clientId)) continue;
    messages.push({
      id: `queued-${q.clientId}`,
      groupId: q.groupId,
      senderId: q.senderId,
      clientId: q.clientId,
      senderName: q.senderName,
      senderHandle: q.senderHandle,
      senderAvatarUrl: q.senderAvatarUrl ?? null,
      content: q.content,
      mediaUrl: q.blob ? URL.createObjectURL(q.blob) : null,
      mediaType: q.mediaType ?? null,
      fileName: q.fileName ?? null,
      replyToId: q.replyToId ?? null,
      replySnippet: q.replySnippet ?? null,
      forwardedFromId: q.forwardedFromId ?? null,
      createdAt: q.createdAt,
      syncStatus: "queued",
    });
  }

  messages.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { messages, reactions, receipts };
}

export async function markGroupAsRead(group: GroupRecord, userId: string, messageIds: string[]): Promise<void> {
  if (group.source !== "cloud") return;
  const now = new Date().toISOString();
  try {
    await sb
      .from("group_members")
      .update({ last_read_at: now })
      .eq("group_id", group.id)
      .eq("user_id", userId);

    const validIds = messageIds.filter((id) => !id.startsWith("queued-") && /^[0-9a-f-]{36}$/i.test(id)).slice(-30);
    if (validIds.length > 0) {
      await sb.from("group_message_receipts").upsert(
        validIds.map((mid) => ({ message_id: mid, user_id: userId, delivered_at: now, read_at: now })),
        { onConflict: "message_id,user_id" },
      );
    }
    emitGroupsChanged();
  } catch {
    /* non-fatal */
  }
}

async function dispatchPrivateGroupPush(group: GroupRecord, senderId: string, senderName?: string, senderHandle?: string) {
  const recipients = group.memberIds.filter((id) => id && id !== senderId);
  if (recipients.length === 0) return;
  try {
    // STRICT PRIVACY: Generic payload only — NEVER send message body, attachments, or snippets to OneSignal!
    await notify({
      kind: "group_message",
      title: "New group message",
      message: "You have a new group message on Flick.",
      url: `/messages/group/${group.id}`,
      actor: {
        id: senderId,
        display_name: senderName || "Member",
        handle: senderHandle || null,
      },
      data: {
        group_id: group.id,
        sender_handle: senderHandle || null,
      },
      recipients,
    });
  } catch {
    /* non-fatal */
  }
}

export async function sendGroupMessage(params: {
  group: GroupRecord;
  senderId: string;
  senderName?: string;
  senderHandle?: string;
  senderAvatarUrl?: string | null;
  content?: string | null;
  file?: File | null;
  mediaType?: "image" | "video" | "audio" | "file" | null;
  replyToId?: string | null;
  replySnippet?: string | null;
  forwardedFromId?: string | null;
  existingMediaUrl?: string | null;
  broadcastChannel?: any;
  clientId?: string;
}): Promise<GroupMessageRecord> {
  const clientId = params.clientId || makeUuid();
  const cleanContent = params.content?.trim() || null;
  const now = new Date().toISOString();

  const detectedMediaType: GroupMessageRecord["mediaType"] = params.mediaType
    ? params.mediaType
    : params.file
      ? params.file.type.startsWith("image/")
        ? "image"
        : params.file.type.startsWith("video/")
          ? "video"
          : params.file.type.startsWith("audio/")
            ? "audio"
            : "file"
      : null;

  const isOffline = typeof navigator !== "undefined" && !navigator.onLine;

  // Queue offline immediately when device has no connectivity
  if (params.group.source === "cloud" && isOffline) {
    const outboxEntry: GroupOutboxEntry = {
      clientId,
      groupId: params.group.id,
      senderId: params.senderId,
      senderName: params.senderName,
      senderHandle: params.senderHandle,
      senderAvatarUrl: params.senderAvatarUrl ?? null,
      content: cleanContent ?? (params.file ? params.file.name : null),
      mediaType: detectedMediaType,
      fileName: params.file?.name,
      mimeType: params.file?.type,
      blob: params.file || undefined,
      replyToId: params.replyToId ?? null,
      replySnippet: params.replySnippet ?? null,
      forwardedFromId: params.forwardedFromId ?? null,
      createdAt: now,
      attempts: 0,
    };
    await saveGroupOutboxEntry(outboxEntry);
    return {
      id: `queued-${clientId}`,
      groupId: params.group.id,
      senderId: params.senderId,
      clientId,
      senderName: params.senderName,
      senderHandle: params.senderHandle,
      senderAvatarUrl: params.senderAvatarUrl ?? null,
      content: outboxEntry.content,
      mediaUrl: params.file ? URL.createObjectURL(params.file) : params.existingMediaUrl ?? null,
      mediaType: detectedMediaType,
      fileName: params.file?.name ?? null,
      replyToId: params.replyToId ?? null,
      replySnippet: params.replySnippet ?? null,
      forwardedFromId: params.forwardedFromId ?? null,
      createdAt: now,
      syncStatus: "queued",
    };
  }

  let storagePath: string | null = params.existingMediaUrl ?? null;

  if (params.group.source === "cloud") {
    try {
      if (params.file) {
        if (params.file.size > 25 * 1024 * 1024) {
          throw new Error("File exceeds 25 MB limit.");
        }
        const safeName = (params.file.name || `upload-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${params.group.id}/${clientId}-${safeName}`;
        const { error: upErr } = await supabase.storage
          .from("group-media")
          .upload(path, params.file, { contentType: params.file.type || "application/octet-stream", upsert: true });
        if (upErr) throw upErr;
        storagePath = path;
      }

      const payload: Record<string, unknown> = {
        group_id: params.group.id,
        sender_id: params.senderId,
        client_id: clientId,
        content: cleanContent ?? (params.file && detectedMediaType === "file" ? params.file.name : null),
        media_url: storagePath,
        media_type: detectedMediaType,
        reply_to_id: params.replyToId && /^[0-9a-f-]{36}$/i.test(params.replyToId) ? params.replyToId : null,
        reply_snippet: params.replySnippet ? params.replySnippet.slice(0, 180) : null,
        forwarded_from_id: params.forwardedFromId && /^[0-9a-f-]{36}$/i.test(params.forwardedFromId) ? params.forwardedFromId : null,
      };

      const { data: inserted, error } = await sb
        .from("group_messages")
        .upsert(payload, { onConflict: "group_id,client_id" })
        .select("id, group_id, sender_id, client_id, content, media_url, media_type, reply_to_id, reply_snippet, forwarded_from_id, is_system, created_at, edited_at, deleted_for_everyone_at")
        .single();

      if (error) throw error;

      const msgId = String(inserted.id);

      // Persist structured attachment record for uploaded files
      if (params.file && storagePath) {
        await sb.from("group_message_attachments").insert({
          message_id: msgId,
          group_id: params.group.id,
          uploader_id: params.senderId,
          storage_path: storagePath,
          file_name: params.file.name || "attachment",
          mime_type: params.file.type || null,
          size_bytes: params.file.size,
          media_type: detectedMediaType || "file",
        });
      }

      const record: GroupMessageRecord = {
        id: msgId,
        groupId: String(inserted.group_id),
        senderId: String(inserted.sender_id),
        clientId,
        senderName: params.senderName,
        senderHandle: params.senderHandle,
        senderAvatarUrl: params.senderAvatarUrl ?? null,
        content: typeof inserted.content === "string" ? inserted.content : null,
        mediaUrl: typeof inserted.media_url === "string" ? inserted.media_url : null,
        mediaType: typeof inserted.media_type === "string" ? (inserted.media_type as GroupMessageRecord["mediaType"]) : null,
        fileName: params.file?.name ?? null,
        replyToId: typeof inserted.reply_to_id === "string" ? inserted.reply_to_id : null,
        replySnippet: typeof inserted.reply_snippet === "string" ? inserted.reply_snippet : null,
        forwardedFromId: typeof inserted.forwarded_from_id === "string" ? inserted.forwarded_from_id : null,
        createdAt: String(inserted.created_at || now),
        syncStatus: "sent",
      };

      await saveLocalGroupMessage(record);
      await removeGroupOutboxEntry(clientId);
      void dispatchPrivateGroupPush(params.group, params.senderId, params.senderName, params.senderHandle);
      emitGroupsChanged();
      return record;
    } catch (err) {
      if (isNetworkError(err)) {
        const outboxEntry: GroupOutboxEntry = {
          clientId,
          groupId: params.group.id,
          senderId: params.senderId,
          senderName: params.senderName,
          senderHandle: params.senderHandle,
          senderAvatarUrl: params.senderAvatarUrl ?? null,
          content: cleanContent ?? (params.file ? params.file.name : null),
          mediaType: detectedMediaType,
          fileName: params.file?.name,
          mimeType: params.file?.type,
          blob: params.file || undefined,
          replyToId: params.replyToId ?? null,
          replySnippet: params.replySnippet ?? null,
          forwardedFromId: params.forwardedFromId ?? null,
          createdAt: now,
          attempts: 1,
          lastError: err instanceof Error ? err.message : "Network error",
        };
        await saveGroupOutboxEntry(outboxEntry);
        return {
          id: `queued-${clientId}`,
          groupId: params.group.id,
          senderId: params.senderId,
          clientId,
          senderName: params.senderName,
          senderHandle: params.senderHandle,
          senderAvatarUrl: params.senderAvatarUrl ?? null,
          content: outboxEntry.content,
          mediaUrl: params.file ? URL.createObjectURL(params.file) : null,
          mediaType: detectedMediaType,
          fileName: params.file?.name ?? null,
          replyToId: params.replyToId ?? null,
          replySnippet: params.replySnippet ?? null,
          createdAt: now,
          syncStatus: "queued",
        };
      }
      throw err;
    }
  }

  // Local + Realtime fallback before SQL migration is run
  const localMsg: GroupMessageRecord = {
    id: clientId,
    groupId: params.group.id,
    senderId: params.senderId,
    clientId,
    senderName: params.senderName,
    senderHandle: params.senderHandle,
    senderAvatarUrl: params.senderAvatarUrl ?? null,
    content: cleanContent ?? (params.file ? params.file.name : null),
    mediaUrl: params.file ? URL.createObjectURL(params.file) : params.existingMediaUrl ?? null,
    mediaType: detectedMediaType,
    fileName: params.file?.name ?? null,
    replyToId: params.replyToId ?? null,
    replySnippet: params.replySnippet ?? null,
    forwardedFromId: params.forwardedFromId ?? null,
    createdAt: now,
    syncStatus: "sent",
  };
  await saveLocalGroupMessage(localMsg);

  // Broadcast text/metadata live (never send large raw blobs over broadcast)
  if (params.broadcastChannel && !params.file) {
    try {
      await params.broadcastChannel.send({
        type: "broadcast",
        event: "group_message",
        payload: localMsg,
      });
    } catch {
      /* ignore */
    }
  }
  emitGroupsChanged();
  return localMsg;
}

export async function flushGroupOutbox(): Promise<number> {
  if (flushingOutbox || (typeof navigator !== "undefined" && !navigator.onLine)) return 0;
  flushingOutbox = true;
  let flushed = 0;
  try {
    const entries = await listGroupOutboxEntries();
    for (const entry of entries) {
      const grp = await getGroupById(entry.groupId, entry.senderId);
      if (!grp || grp.source !== "cloud") continue;
      const file =
        entry.blob
          ? new File([entry.blob], entry.fileName || "attachment", { type: entry.mimeType || entry.blob.type || "application/octet-stream" })
          : null;
      try {
        const saved = await sendGroupMessage({
          group: grp,
          senderId: entry.senderId,
          senderName: entry.senderName,
          senderHandle: entry.senderHandle,
          senderAvatarUrl: entry.senderAvatarUrl ?? null,
          content: entry.content,
          file,
          mediaType: entry.mediaType ?? null,
          replyToId: entry.replyToId ?? null,
          replySnippet: entry.replySnippet ?? null,
          forwardedFromId: entry.forwardedFromId ?? null,
          clientId: entry.clientId,
        });
        if (saved.syncStatus !== "queued") {
          await removeGroupOutboxEntry(entry.clientId);
          flushed += 1;
        }
      } catch {
        /* leave queued for next reconnect */
      }
    }
    if (flushed > 0) emitGroupsChanged();
  } finally {
    flushingOutbox = false;
  }
  return flushed;
}

export async function editGroupMessage(
  group: GroupRecord,
  messageId: string,
  content: string,
  broadcastChannel?: any,
): Promise<GroupMessageRecord> {
  const clean = content.trim();
  if (!clean) throw new Error("Message cannot be empty.");

  if (group.source === "cloud") {
    const { data, error } = await sb.rpc("edit_group_message", {
      p_message_id: messageId,
      p_content: clean,
    });
    if (error) throw error;
    const updated: GroupMessageRecord = {
      id: String(data.id),
      groupId: String(data.group_id),
      senderId: String(data.sender_id),
      content: String(data.content),
      createdAt: String(data.created_at),
      editedAt: String(data.edited_at || new Date().toISOString()),
      syncStatus: "sent",
    };
    await saveLocalGroupMessage(updated);
    return updated;
  }

  const localMsgs = await listLocalGroupMessages(group.id);
  const existing = localMsgs.find((m) => m.id === messageId);
  if (!existing) throw new Error("Message not found.");
  const updated: GroupMessageRecord = { ...existing, content: clean, editedAt: new Date().toISOString() };
  await saveLocalGroupMessage(updated);
  if (broadcastChannel) {
    try {
      await broadcastChannel.send({ type: "broadcast", event: "group_message_updated", payload: updated });
    } catch {}
  }
  return updated;
}

export async function deleteGroupMessageForEveryone(
  group: GroupRecord,
  messageId: string,
  broadcastChannel?: any,
): Promise<void> {
  if (group.source === "cloud") {
    const { error } = await sb.rpc("delete_group_message_for_everyone", { p_message_id: messageId });
    if (error) throw error;
  } else if (broadcastChannel) {
    try {
      await broadcastChannel.send({
        type: "broadcast",
        event: "group_message_deleted",
        payload: { id: messageId },
      });
    } catch {}
  }
  const localMsgs = await listLocalGroupMessages(group.id);
  const existing = localMsgs.find((m) => m.id === messageId);
  if (existing) {
    await saveLocalGroupMessage({
      ...existing,
      content: null,
      mediaUrl: null,
      mediaType: null,
      deletedForEveryoneAt: new Date().toISOString(),
    });
  }
}

export async function deleteGroupMessageForMyself(group: GroupRecord, userId: string, messageId: string): Promise<void> {
  saveLocalHiddenMessageId(userId, group.id, messageId);
  if (messageId.startsWith("queued-")) {
    await removeGroupOutboxEntry(messageId.slice("queued-".length));
    return;
  }
  if (group.source === "cloud") {
    try {
      await sb.from("group_message_hidden").upsert(
        { user_id: userId, message_id: messageId },
        { onConflict: "user_id,message_id" },
      );
    } catch {}
  } else {
    await deleteLocalGroupMessage(messageId);
  }
}

export async function toggleGroupMessageReaction(
  group: GroupRecord,
  messageId: string,
  userId: string,
  emoji: string,
  alreadyReacted: boolean,
  broadcastChannel?: any,
): Promise<void> {
  if (group.source === "cloud") {
    if (alreadyReacted) {
      await sb
        .from("group_message_reactions")
        .delete()
        .eq("message_id", messageId)
        .eq("user_id", userId)
        .eq("emoji", emoji);
    } else {
      await sb
        .from("group_message_reactions")
        .upsert({ message_id: messageId, user_id: userId, emoji }, { onConflict: "message_id,user_id,emoji" });
    }
  } else if (broadcastChannel) {
    try {
      await broadcastChannel.send({
        type: "broadcast",
        event: "group_reaction",
        payload: { messageId, userId, emoji, remove: alreadyReacted },
      });
    } catch {}
  }
}

export function subscribeToGroupRealtime(params: {
  group: GroupRecord;
  currentUserId: string;
  onMessage: (msg: GroupMessageRecord) => void;
  onMessageUpdate: (msg: Partial<GroupMessageRecord> & { id: string }) => void;
  onDelete: (messageId: string) => void;
  onReaction: (evt: { messageId: string; userId: string; emoji: string; remove: boolean }) => void;
  onTyping: (evt: { userId: string; displayName: string; isTyping: boolean }) => void;
  onMembersChanged: () => void;
  onPresenceSync?: (onlineUserIds: string[]) => void;
  onPollVote?: (evt: { pollId: string; optionId: string; userId: string; voted: boolean }) => void;
  onPollClose?: (evt: { pollId: string; closedBy: string }) => void;
}) {
  const channel = supabase.channel(`flick-group:${params.group.id}`, {
    config: {
      broadcast: { self: false },
      presence: { key: params.currentUserId },
    },
  });

  // Always listen for ephemeral typing indicators, live poll events, and online presence
  channel
    .on("broadcast", { event: "group_typing" }, ({ payload }) => {
      if (!payload || typeof payload !== "object") return;
      const p = payload as { userId?: string; displayName?: string; isTyping?: boolean };
      if (!p.userId || p.userId === params.currentUserId) return;
      params.onTyping({
        userId: p.userId,
        displayName: p.displayName || "Someone",
        isTyping: Boolean(p.isTyping),
      });
    })
    .on("broadcast", { event: "group_poll_vote" }, ({ payload }) => {
      if (!params.onPollVote || !payload || typeof payload !== "object") return;
      const p = payload as { pollId?: string; optionId?: string; userId?: string; voted?: boolean };
      if (!p.pollId || !p.optionId || !p.userId || p.userId === params.currentUserId) return;
      params.onPollVote({
        pollId: p.pollId,
        optionId: p.optionId,
        userId: p.userId,
        voted: Boolean(p.voted),
      });
    })
    .on("broadcast", { event: "group_poll_close" }, ({ payload }) => {
      if (!params.onPollClose || !payload || typeof payload !== "object") return;
      const p = payload as { pollId?: string; closedBy?: string };
      if (!p.pollId || !p.closedBy) return;
      params.onPollClose({ pollId: p.pollId, closedBy: p.closedBy });
    })
    .on("presence", { event: "sync" }, () => {
      if (!params.onPresenceSync) return;
      const state = channel.presenceState();
      params.onPresenceSync(Object.keys(state || {}));
    });

  if (params.group.source === "cloud") {
    channel
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "group_messages", filter: `group_id=eq.${params.group.id}` },
        (payload) => {
          const r = payload.new as Record<string, unknown>;
          if (!r?.id) return;
          const msg: GroupMessageRecord = {
            id: String(r.id),
            groupId: String(r.group_id || params.group.id),
            senderId: String(r.sender_id || ""),
            clientId: typeof r.client_id === "string" ? r.client_id : null,
            content: typeof r.content === "string" ? r.content : null,
            mediaUrl: typeof r.media_url === "string" ? r.media_url : null,
            mediaType: typeof r.media_type === "string" ? (r.media_type as GroupMessageRecord["mediaType"]) : null,
            replyToId: typeof r.reply_to_id === "string" ? r.reply_to_id : null,
            replySnippet: typeof r.reply_snippet === "string" ? r.reply_snippet : null,
            forwardedFromId: typeof r.forwarded_from_id === "string" ? r.forwarded_from_id : null,
            isSystem: Boolean(r.is_system),
            createdAt: String(r.created_at || new Date().toISOString()),
            editedAt: typeof r.edited_at === "string" ? r.edited_at : null,
            deletedForEveryoneAt: typeof r.deleted_for_everyone_at === "string" ? r.deleted_for_everyone_at : null,
            syncStatus: "sent",
          };
          void saveLocalGroupMessage(msg);
          params.onMessage(msg);
          emitGroupsChanged();
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "group_messages", filter: `group_id=eq.${params.group.id}` },
        (payload) => {
          const r = payload.new as Record<string, unknown>;
          if (!r?.id) return;
          params.onMessageUpdate({
            id: String(r.id),
            content: typeof r.content === "string" ? r.content : null,
            mediaUrl: typeof r.media_url === "string" ? r.media_url : null,
            mediaType: typeof r.media_type === "string" ? (r.media_type as GroupMessageRecord["mediaType"]) : null,
            editedAt: typeof r.edited_at === "string" ? r.edited_at : null,
            deletedForEveryoneAt: typeof r.deleted_for_everyone_at === "string" ? r.deleted_for_everyone_at : null,
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_members", filter: `group_id=eq.${params.group.id}` },
        () => params.onMembersChanged(),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "group_message_reactions" },
        (payload) => {
          const r = payload.new as Record<string, unknown>;
          if (r?.message_id && r?.user_id && r?.emoji) {
            params.onReaction({
              messageId: String(r.message_id),
              userId: String(r.user_id),
              emoji: String(r.emoji),
              remove: false,
            });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "group_message_reactions" },
        (payload) => {
          const r = payload.old as Record<string, unknown>;
          if (r?.message_id && r?.user_id && r?.emoji) {
            params.onReaction({
              messageId: String(r.message_id),
              userId: String(r.user_id),
              emoji: String(r.emoji),
              remove: true,
            });
          }
        },
      );
  } else {
    channel
      .on("broadcast", { event: "group_message" }, ({ payload }) => {
        if (!payload || typeof payload !== "object") return;
        const p = payload as Partial<GroupMessageRecord>;
        if (!p.id || !p.senderId) return;
        const msg: GroupMessageRecord = {
          id: p.id,
          groupId: params.group.id,
          senderId: p.senderId,
          senderName: p.senderName,
          senderHandle: p.senderHandle,
          senderAvatarUrl: p.senderAvatarUrl ?? null,
          content: p.content ?? null,
          mediaType: p.mediaType ?? null,
          replyToId: p.replyToId ?? null,
          replySnippet: p.replySnippet ?? null,
          createdAt: p.createdAt || new Date().toISOString(),
          syncStatus: "sent",
        };
        void saveLocalGroupMessage(msg);
        params.onMessage(msg);
        emitGroupsChanged();
      })
      .on("broadcast", { event: "group_message_updated" }, ({ payload }) => {
        const p = payload as (Partial<GroupMessageRecord> & { id?: string }) | undefined;
        if (p?.id) params.onMessageUpdate({ ...p, id: p.id });
      })
      .on("broadcast", { event: "group_message_deleted" }, ({ payload }) => {
        const id = (payload as { id?: string } | undefined)?.id;
        if (id) params.onDelete(id);
      })
      .on("broadcast", { event: "group_reaction" }, ({ payload }) => {
        const p = payload as { messageId?: string; userId?: string; emoji?: string; remove?: boolean } | undefined;
        if (p?.messageId && p?.userId && p?.emoji) {
          params.onReaction({ messageId: p.messageId, userId: p.userId, emoji: p.emoji, remove: Boolean(p.remove) });
        }
      });
  }

  channel.subscribe(async (status) => {
    if (status === "SUBSCRIBED") {
      try {
        await channel.track({ online_at: new Date().toISOString() });
      } catch {}
    }
  });

  return channel;
}

// Automatically flush queued offline group messages on reconnect / resume
if (typeof window !== "undefined") {
  const onReady = () => void flushGroupOutbox();
  window.addEventListener("online", onReady);
  window.addEventListener("flick:connectivity-restored", onReady);
  window.addEventListener("flick:system-resume", onReady);
}
