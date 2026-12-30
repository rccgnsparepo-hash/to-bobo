import { supabase } from "@/integrations/supabase/client";
import {
  deleteLocalGroup,
  deleteLocalGroupMessage,
  getLocalGroup,
  listLocalGroupMessages,
  listLocalGroups,
  saveLocalGroup,
  saveLocalGroupMessage,
  type LocalGroupMessageRecord,
  type LocalGroupRecord,
} from "@/lib/localDb";

export type GroupRecord = LocalGroupRecord & {
  source: "cloud" | "local";
};

export type GroupMessageRecord = LocalGroupMessageRecord;

export interface GroupMemberProfile {
  id: string;
  display_name: string;
  handle: string;
  avatar_url: string | null;
  role?: "admin" | "member";
}

// Untyped handle for newly-added migration tables before generated types are refreshed
const sb = supabase as any;

let cloudGroupsAvailableCache: boolean | null = null;

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const msg = (err.message || "").toLowerCase();
  return msg.includes("could not find the table") || msg.includes("does not exist");
}

function makeUuidLikeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `grp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isCloudGroupsAvailable(): boolean | null {
  return cloudGroupsAvailableCache;
}

export async function listUserGroups(userId?: string | null): Promise<GroupRecord[]> {
  const localItems = (await listLocalGroups()).map((g) => ({
    ...g,
    source: g.source === "cloud" ? ("cloud" as const) : ("local" as const),
  }));

  if (!userId) return localItems;

  try {
    const { data: memberships, error: memErr } = await sb
      .from("chat_group_members")
      .select("group_id")
      .eq("user_id", userId);

    if (memErr) {
      if (isMissingTableError(memErr)) {
        cloudGroupsAvailableCache = false;
      }
      return localItems;
    }

    cloudGroupsAvailableCache = true;
    const ids = Array.from(
      new Set(((memberships || []) as { group_id: string }[]).map((r) => r.group_id).filter(Boolean)),
    );

    if (ids.length === 0) {
      return localItems.filter((g) => g.source !== "cloud");
    }

    const { data: groupsRows, error: grpErr } = await sb
      .from("chat_groups")
      .select("id, name, avatar_emoji, description, created_by, created_at")
      .in("id", ids)
      .order("created_at", { ascending: false });

    if (grpErr || !groupsRows) return localItems;

    const { data: allMembers } = await sb
      .from("chat_group_members")
      .select("group_id, user_id")
      .in("group_id", ids);

    const membersByGroup = new Map<string, string[]>();
    for (const row of (allMembers || []) as { group_id: string; user_id: string }[]) {
      const list = membersByGroup.get(row.group_id) || [];
      list.push(row.user_id);
      membersByGroup.set(row.group_id, list);
    }

    const cloudGroups: GroupRecord[] = (groupsRows as Record<string, unknown>[]).map((g) => {
      const id = String(g.id);
      const record: GroupRecord = {
        id,
        name: String(g.name || "Group"),
        avatarEmoji: typeof g.avatar_emoji === "string" ? g.avatar_emoji : "🔥",
        description: typeof g.description === "string" ? g.description : undefined,
        createdBy: String(g.created_by || userId),
        createdAt: String(g.created_at || new Date().toISOString()),
        memberIds: membersByGroup.get(id) || [userId],
        source: "cloud",
      };
      void saveLocalGroup(record);
      return record;
    });

    const cloudIds = new Set(cloudGroups.map((g) => g.id));
    const localOnly = localItems.filter((g) => g.source !== "cloud" && !cloudIds.has(g.id));
    return [...cloudGroups, ...localOnly].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return localItems;
  }
}

export async function getGroupById(groupId: string, userId?: string | null): Promise<GroupRecord | null> {
  if (!groupId) return null;
  const cached = await getLocalGroup(groupId);

  if (userId && cloudGroupsAvailableCache !== false) {
    try {
      const { data: grp, error } = await sb
        .from("chat_groups")
        .select("id, name, avatar_emoji, description, created_by, created_at")
        .eq("id", groupId)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) cloudGroupsAvailableCache = false;
      } else if (grp) {
        cloudGroupsAvailableCache = true;
        const { data: mems } = await sb
          .from("chat_group_members")
          .select("user_id")
          .eq("group_id", groupId);
        const memberIds = Array.from(
          new Set(((mems || []) as { user_id: string }[]).map((m) => m.user_id).filter(Boolean)),
        );
        const record: GroupRecord = {
          id: String(grp.id),
          name: String(grp.name || "Group"),
          avatarEmoji: typeof grp.avatar_emoji === "string" ? grp.avatar_emoji : "🔥",
          description: typeof grp.description === "string" ? grp.description : undefined,
          createdBy: String(grp.created_by || userId),
          createdAt: String(grp.created_at || new Date().toISOString()),
          memberIds: memberIds.length > 0 ? memberIds : [userId],
          source: "cloud",
        };
        await saveLocalGroup(record);
        return record;
      }
    } catch {
      /* fallback to local */
    }
  }

  if (!cached) return null;
  return { ...cached, source: cached.source === "cloud" ? "cloud" : "local" };
}

export async function createGroup(params: {
  name: string;
  avatarEmoji: string;
  memberIds: string[];
  creatorId: string;
}): Promise<GroupRecord> {
  const cleanName = params.name.trim().slice(0, 48);
  const uniqueMembers = Array.from(new Set([params.creatorId, ...params.memberIds.filter(Boolean)]));

  // Try creating in Supabase cloud tables first if available
  if (cloudGroupsAvailableCache !== false) {
    try {
      const { data: inserted, error } = await sb
        .from("chat_groups")
        .insert({
          name: cleanName,
          avatar_emoji: params.avatarEmoji || "🔥",
          created_by: params.creatorId,
        })
        .select("id, name, avatar_emoji, description, created_by, created_at")
        .single();

      if (error) {
        if (isMissingTableError(error)) {
          cloudGroupsAvailableCache = false;
        }
      } else if (inserted) {
        cloudGroupsAvailableCache = true;
        const groupId = String(inserted.id);
        // Add creator first as admin, then selected members
        await sb.from("chat_group_members").insert(
          uniqueMembers.map((uid) => ({
            group_id: groupId,
            user_id: uid,
            role: uid === params.creatorId ? "admin" : "member",
          })),
        );
        const cloudRecord: GroupRecord = {
          id: groupId,
          name: String(inserted.name || cleanName),
          avatarEmoji: String(inserted.avatar_emoji || params.avatarEmoji || "🔥"),
          createdBy: params.creatorId,
          createdAt: String(inserted.created_at || new Date().toISOString()),
          memberIds: uniqueMembers,
          source: "cloud",
        };
        await saveLocalGroup(cloudRecord);
        return cloudRecord;
      }
    } catch {
      /* fall through to local-first + realtime group */
    }
  }

  const localRecord: GroupRecord = {
    id: `grp-${makeUuidLikeId().slice(0, 12)}`,
    name: cleanName,
    avatarEmoji: params.avatarEmoji || "🔥",
    memberIds: uniqueMembers,
    createdBy: params.creatorId,
    createdAt: new Date().toISOString(),
    source: "local",
  };
  await saveLocalGroup(localRecord);
  return localRecord;
}

export async function updateGroupMeta(
  group: GroupRecord,
  patch: { name?: string; avatarEmoji?: string },
): Promise<GroupRecord> {
  const next: GroupRecord = {
    ...group,
    name: patch.name !== undefined ? patch.name.trim().slice(0, 48) || group.name : group.name,
    avatarEmoji: patch.avatarEmoji !== undefined ? patch.avatarEmoji : group.avatarEmoji,
  };
  if (group.source === "cloud") {
    try {
      await sb
        .from("chat_groups")
        .update({
          name: next.name,
          avatar_emoji: next.avatarEmoji || "🔥",
          updated_at: new Date().toISOString(),
        })
        .eq("id", group.id);
    } catch {
      /* ignore */
    }
  }
  await saveLocalGroup(next);
  return next;
}

export async function addMembersToGroup(group: GroupRecord, userIds: string[]): Promise<GroupRecord> {
  const toAdd = userIds.filter((id) => id && !group.memberIds.includes(id));
  if (toAdd.length === 0) return group;

  if (group.source === "cloud") {
    try {
      await sb.from("chat_group_members").insert(
        toAdd.map((uid) => ({ group_id: group.id, user_id: uid, role: "member" })),
      );
    } catch {
      /* ignore */
    }
  }

  const next: GroupRecord = {
    ...group,
    memberIds: Array.from(new Set([...group.memberIds, ...toAdd])),
  };
  await saveLocalGroup(next);
  return next;
}

export async function removeMemberFromGroup(group: GroupRecord, memberId: string): Promise<GroupRecord> {
  if (group.source === "cloud") {
    try {
      await sb
        .from("chat_group_members")
        .delete()
        .eq("group_id", group.id)
        .eq("user_id", memberId);
    } catch {
      /* ignore */
    }
  }

  const next: GroupRecord = {
    ...group,
    memberIds: group.memberIds.filter((id) => id !== memberId),
  };
  await saveLocalGroup(next);
  return next;
}

export async function deleteGroupById(group: GroupRecord): Promise<void> {
  if (group.source === "cloud") {
    try {
      await sb.from("chat_groups").delete().eq("id", group.id);
    } catch {
      /* ignore */
    }
  }
  await deleteLocalGroup(group.id);
}

export async function fetchGroupMemberProfiles(memberIds: string[], createdBy?: string): Promise<GroupMemberProfile[]> {
  if (memberIds.length === 0) return [];
  try {
    const { data } = await supabase
      .from("profiles")
      .select("id, display_name, handle, avatar_url")
      .in("id", memberIds);

    const byId = new Map<string, GroupMemberProfile>();
    for (const row of (data || []) as GroupMemberProfile[]) {
      byId.set(row.id, {
        ...row,
        role: row.id === createdBy ? "admin" : "member",
      });
    }
    return memberIds.map((id) =>
      byId.get(id) || {
        id,
        display_name: "Flick member",
        handle: id.slice(0, 8),
        avatar_url: null,
        role: id === createdBy ? "admin" : "member",
      },
    );
  } catch {
    return memberIds.map((id) => ({
      id,
      display_name: "Flick member",
      handle: id.slice(0, 8),
      avatar_url: null,
      role: id === createdBy ? "admin" : "member",
    }));
  }
}

export async function listGroupMessages(group: GroupRecord): Promise<GroupMessageRecord[]> {
  const local = await listLocalGroupMessages(group.id);
  if (group.source !== "cloud") return local;

  try {
    const { data, error } = await sb
      .from("group_messages")
      .select("id, group_id, sender_id, content, created_at, edited_at")
      .eq("group_id", group.id)
      .order("created_at", { ascending: true })
      .limit(300);

    if (error || !data) return local;

    const rows: GroupMessageRecord[] = (data as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      groupId: String(r.group_id),
      senderId: String(r.sender_id),
      content: String(r.content || ""),
      createdAt: String(r.created_at || new Date().toISOString()),
      editedAt: typeof r.edited_at === "string" ? r.edited_at : null,
    }));

    for (const row of rows) {
      void saveLocalGroupMessage(row);
    }
    return rows;
  } catch {
    return local;
  }
}

export async function sendGroupMessage(params: {
  group: GroupRecord;
  senderId: string;
  senderName?: string;
  senderHandle?: string;
  senderAvatarUrl?: string | null;
  content: string;
  broadcastChannel?: any;
}): Promise<GroupMessageRecord> {
  const cleanContent = params.content.trim();
  if (!cleanContent) {
    throw new Error("Message cannot be empty");
  }

  let record: GroupMessageRecord = {
    id: makeUuidLikeId(),
    groupId: params.group.id,
    senderId: params.senderId,
    senderName: params.senderName,
    senderHandle: params.senderHandle,
    senderAvatarUrl: params.senderAvatarUrl ?? null,
    content: cleanContent,
    createdAt: new Date().toISOString(),
  };

  if (params.group.source === "cloud") {
    const { data, error } = await sb
      .from("group_messages")
      .insert({
        group_id: params.group.id,
        sender_id: params.senderId,
        content: cleanContent,
      })
      .select("id, group_id, sender_id, content, created_at, edited_at")
      .single();

    if (error) {
      throw error;
    }
    if (data) {
      record = {
        ...record,
        id: String(data.id),
        createdAt: String(data.created_at || record.createdAt),
      };
    }
  } else if (params.broadcastChannel) {
    try {
      await params.broadcastChannel.send({
        type: "broadcast",
        event: "group_message",
        payload: record,
      });
    } catch {
      /* keep local copy even offline */
    }
  }

  await saveLocalGroupMessage(record);
  return record;
}

export async function deleteGroupMessage(params: {
  group: GroupRecord;
  messageId: string;
  broadcastChannel?: any;
}): Promise<void> {
  if (params.group.source === "cloud") {
    try {
      await sb.from("group_messages").delete().eq("id", params.messageId);
    } catch {
      /* ignore */
    }
  } else if (params.broadcastChannel) {
    try {
      await params.broadcastChannel.send({
        type: "broadcast",
        event: "group_message_deleted",
        payload: { id: params.messageId },
      });
    } catch {
      /* ignore */
    }
  }
  await deleteLocalGroupMessage(params.messageId);
}

export function subscribeToGroupRealtime(params: {
  group: GroupRecord;
  onMessage: (msg: GroupMessageRecord) => void;
  onDelete: (messageId: string) => void;
}) {
  const channel = supabase.channel(`flick-group:${params.group.id}`, {
    config: { broadcast: { self: false } },
  });

  if (params.group.source === "cloud") {
    channel
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "group_messages",
          filter: `group_id=eq.${params.group.id}`,
        },
        (payload) => {
          const r = payload.new as Record<string, unknown>;
          if (!r || !r.id) return;
          const msg: GroupMessageRecord = {
            id: String(r.id),
            groupId: String(r.group_id || params.group.id),
            senderId: String(r.sender_id || ""),
            content: String(r.content || ""),
            createdAt: String(r.created_at || new Date().toISOString()),
            editedAt: typeof r.edited_at === "string" ? r.edited_at : null,
          };
          void saveLocalGroupMessage(msg);
          params.onMessage(msg);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "group_messages",
          filter: `group_id=eq.${params.group.id}`,
        },
        (payload) => {
          const r = payload.old as Record<string, unknown>;
          if (r?.id) {
            const id = String(r.id);
            void deleteLocalGroupMessage(id);
            params.onDelete(id);
          }
        },
      );
  } else {
    channel
      .on("broadcast", { event: "group_message" }, ({ payload }) => {
        if (!payload || typeof payload !== "object") return;
        const p = payload as Partial<GroupMessageRecord>;
        if (!p.id || !p.content || !p.senderId) return;
        const msg: GroupMessageRecord = {
          id: p.id,
          groupId: params.group.id,
          senderId: p.senderId,
          senderName: p.senderName,
          senderHandle: p.senderHandle,
          senderAvatarUrl: p.senderAvatarUrl ?? null,
          content: p.content,
          createdAt: p.createdAt || new Date().toISOString(),
        };
        void saveLocalGroupMessage(msg);
        params.onMessage(msg);
      })
      .on("broadcast", { event: "group_message_deleted" }, ({ payload }) => {
        const id = (payload as { id?: string } | undefined)?.id;
        if (id) {
          void deleteLocalGroupMessage(id);
          params.onDelete(id);
        }
      });
  }

  channel.subscribe();
  return channel;
}
