import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router-dom";
import { format, isToday, isYesterday } from "date-fns";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Camera,
  Check,
  CheckCheck,
  Clock,
  Crown,
  Download,
  ExternalLink,
  FileText,
  Info,
  LogOut,
  Pencil,
  RefreshCw,
  Reply,
  Search,
  Shield,
  ShieldOff,
  SmilePlus,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { FlickChatComposer } from "@/components/chat/FlickChatComposer";
import { MessageActionMenu } from "@/components/chat/MessageActionMenu";
import { ForwardMessageModal, type ForwardTargetMessage } from "@/components/chat/ForwardMessageModal";
import { MediaViewerModal } from "@/components/chat/MediaViewerModal";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { tokenizeMessageLinks } from "@/lib/linkify";
import type { ManageableMessageLike } from "@/lib/messageActions";
import {
  addMembersToGroup,
  deleteGroupById,
  deleteGroupMessageForEveryone,
  deleteGroupMessageForMyself,
  editGroupMessage,
  fetchGroupMemberProfiles,
  flushGroupOutbox,
  getGroupById,
  leaveGroupById,
  listGroupMessagesWithMeta,
  markGroupAsRead,
  removeMemberFromGroup,
  resolveGroupMediaUrl,
  sendGroupMessage,
  setGroupMemberRole,
  subscribeToGroupRealtime,
  toggleGroupMessageReaction,
  updateGroupMeta,
  type GroupMemberProfile,
  type GroupMessageRecord,
  type GroupReactionSummary,
  type GroupReceiptSummary,
  type GroupRecord,
} from "@/lib/groupsService";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"];
const GROUP_EMOJIS = ["🔥", "💬", "🎉", "⚡", "🌍", "🎧", "🏆", "📸"];
const COMPOSER_EMOJIS = ["🔥", "😂", "❤️", "👍", "🙌", "😍", "🎉", "💯", "✨", "👏", "😮", "🙏"];

function formatDateDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMMM d, yyyy");
}

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return format(d, "HH:mm");
}

function extractFirstSafeUrl(text: string | null | undefined): { display: string; href: string; host: string } | null {
  if (!text) return null;
  const tokens = tokenizeMessageLinks(text);
  const first = tokens.find((t): t is { type: "link"; display: string; href: string } => t.type === "link");
  if (!first) return null;
  try {
    const u = new URL(first.href);
    return { display: first.display, href: first.href, host: u.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

function toManageable(msg: GroupMessageRecord): ManageableMessageLike {
  return {
    id: msg.id,
    sender_id: msg.senderId,
    recipient_id: msg.groupId,
    content: msg.content ?? null,
    media_url: msg.mediaUrl ?? null,
    media_type: msg.mediaType ?? null,
    created_at: msg.createdAt,
    edited_at: msg.editedAt ?? null,
    deleted_for_everyone_at: msg.deletedForEveryoneAt ?? null,
    deliveryState: msg.syncStatus === "queued" ? "queued" : undefined,
  };
}

function GroupMediaBubble({
  msg,
  source,
  senderName,
  onOpenViewer,
}: {
  msg: GroupMessageRecord;
  source: "cloud" | "local";
  senderName: string;
  onOpenViewer: (url: string, type: string, senderName: string, ts: string, msg: GroupMessageRecord) => void;
}) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    msg.mediaUrl && (msg.mediaUrl.startsWith("http") || msg.mediaUrl.startsWith("blob:")) ? msg.mediaUrl : null,
  );

  useEffect(() => {
    let active = true;
    if (!msg.mediaUrl) {
      setResolvedUrl(null);
      return;
    }
    if (msg.mediaUrl.startsWith("http") || msg.mediaUrl.startsWith("blob:")) {
      setResolvedUrl(msg.mediaUrl);
      return;
    }
    void resolveGroupMediaUrl(msg.mediaUrl, source).then((url) => {
      if (active) setResolvedUrl(url);
    });
    return () => {
      active = false;
    };
  }, [msg.mediaUrl, source]);

  if (!msg.mediaUrl) return null;

  if (!resolvedUrl) {
    return (
      <div className="mb-1.5 rounded-xl bg-black/20 px-3 py-4 text-xs text-muted-foreground animate-pulse">
        Loading attachment…
      </div>
    );
  }

  if (msg.mediaType === "image") {
    return (
      <button
        type="button"
        onClick={() => onOpenViewer(resolvedUrl, "image", senderName, msg.createdAt, msg)}
        className="block mb-1.5 rounded-xl overflow-hidden max-w-[260px] focus:outline-none"
      >
        <img src={resolvedUrl} alt={msg.fileName || "Photo"} className="w-full max-h-[300px] object-cover" />
      </button>
    );
  }

  if (msg.mediaType === "video") {
    return (
      <button
        type="button"
        onClick={() => onOpenViewer(resolvedUrl, "video", senderName, msg.createdAt, msg)}
        className="block mb-1.5 rounded-xl overflow-hidden max-w-[260px] relative group"
      >
        <video src={resolvedUrl} className="w-full max-h-[260px] object-cover" preload="metadata" />
        <span className="absolute inset-0 bg-black/25 grid place-items-center text-white text-xs font-semibold">
          ▶ Play video
        </span>
      </button>
    );
  }

  if (msg.mediaType === "audio") {
    return (
      <div className="mb-1.5 min-w-[200px] max-w-[260px]">
        <audio src={resolvedUrl} controls className="w-full h-9" preload="metadata" />
      </div>
    );
  }

  return (
    <a
      href={resolvedUrl}
      target="_blank"
      rel="noopener noreferrer"
      download={msg.fileName || "attachment"}
      className="mb-1.5 flex items-center gap-2.5 px-3 py-2 rounded-xl bg-black/20 hover:bg-black/30 transition border border-white/10"
    >
      <FileText className="w-5 h-5 shrink-0 opacity-85" />
      <span className="text-xs font-medium truncate flex-1">{msg.fileName || msg.content || "Document"}</span>
      <Download className="w-4 h-4 shrink-0 opacity-80" />
    </a>
  );
}

export default function GroupThread() {
  const { groupId = "" } = useParams<{ groupId: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const [group, setGroup] = useState<GroupRecord | null>(null);
  const [members, setMembers] = useState<GroupMemberProfile[]>([]);
  const [messages, setMessages] = useState<GroupMessageRecord[]>([]);
  const [reactions, setReactions] = useState<GroupReactionSummary>({});
  const [receipts, setReceipts] = useState<GroupReceiptSummary>({});
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [text, setText] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyTo, setReplyTo] = useState<GroupMessageRecord | null>(null);
  const [editingMsg, setEditingMsg] = useState<GroupMessageRecord | null>(null);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const [menuTarget, setMenuTarget] = useState<GroupMessageRecord | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ForwardTargetMessage | null>(null);
  const [viewerState, setViewerState] = useState<{
    url: string;
    type: string;
    senderName: string;
    ts: string;
    msg: GroupMessageRecord;
  } | null>(null);

  const [typingUsers, setTypingUsers] = useState<Map<string, { name: string; expiresAt: number }>>(new Map());
  const [onlineIds, setOnlineIds] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordActionRef = useRef<"send" | "cancel" | "draft">("send");

  // Group Info Drawer
  const [infoOpen, setInfoOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editEmoji, setEditEmoji] = useState("🔥");
  const [savingMeta, setSavingMeta] = useState(false);
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [candidateProfiles, setCandidateProfiles] = useState<GroupMemberProfile[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<Set<string>>(new Set());
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);

  const channelRef = useRef<ReturnType<typeof subscribeToGroupRealtime> | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const avatarFileRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef(0);

  const memberMap = useMemo(() => {
    const m = new Map<string, GroupMemberProfile>();
    for (const p of members) m.set(p.id, p);
    return m;
  }, [members]);

  const queuedCount = useMemo(
    () => messages.filter((m) => m.syncStatus === "queued").length,
    [messages],
  );

  const myRole = group?.myRole || "member";
  const isOwner = myRole === "owner" || (group && user ? group.ownerId === user.id : false);
  const isAdmin = isOwner || myRole === "admin";
  const canEditInfo = Boolean(group && (isAdmin || group.allowMemberEditInfo));
  const canAddMembers = Boolean(group && (isAdmin || group.allowMemberAdd));
  const canSend = Boolean(group && (isAdmin || group.allowMemberSend));

  const loadAll = useCallback(async () => {
    if (!groupId || !user) return;
    try {
      const grp = await getGroupById(groupId, user.id);
      if (!grp) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      setNotFound(false);
      setGroup(grp);
      setEditName(grp.name);
      setEditDesc(grp.description || "");
      setEditEmoji(grp.avatarEmoji || "🔥");

      const [mems, loaded] = await Promise.all([
        fetchGroupMemberProfiles(grp),
        listGroupMessagesWithMeta(grp, user.id),
      ]);
      setMembers(mems);
      setMessages(loaded.messages);
      setReactions(loaded.reactions);
      setReceipts(loaded.receipts);

      if (loaded.messages.length > 0) {
        void markGroupAsRead(
          grp,
          user.id,
          loaded.messages.filter((m) => m.senderId !== user.id).map((m) => m.id),
        );
      }
    } finally {
      setLoading(false);
    }
  }, [groupId, user]);

  useEffect(() => {
    setLoading(true);
    void loadAll();
  }, [loadAll]);

  // Realtime subscription (Postgres Changes + typing broadcast + presence)
  useEffect(() => {
    if (!group || !user) return;

    const ch = subscribeToGroupRealtime({
      group,
      currentUserId: user.id,
      onMessage: (msg) => {
        setMessages((prev) => {
          const idx = prev.findIndex(
            (m) => m.id === msg.id || (msg.clientId && m.clientId === msg.clientId),
          );
          if (idx >= 0) {
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...msg, syncStatus: msg.senderId === user.id ? "sent" : copy[idx].syncStatus };
            return copy;
          }
          return [...prev, msg];
        });
        if (msg.senderId !== user.id) {
          void markGroupAsRead(group, user.id, [msg.id]);
        }
      },
      onMessageUpdate: (patch) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === patch.id ? { ...m, ...patch } : m)),
        );
      },
      onDelete: (id) => {
        setMessages((prev) => prev.filter((m) => m.id !== id));
      },
      onReaction: ({ messageId, userId, emoji, remove }) => {
        setReactions((prev) => {
          const msgRx = { ...(prev[messageId] || {}) };
          const list = new Set(msgRx[emoji] || []);
          if (remove) list.delete(userId);
          else list.add(userId);
          if (list.size === 0) delete msgRx[emoji];
          else msgRx[emoji] = Array.from(list);
          return { ...prev, [messageId]: msgRx };
        });
      },
      onTyping: ({ userId, displayName, isTyping }) => {
        setTypingUsers((prev) => {
          const next = new Map(prev);
          if (isTyping) next.set(userId, { name: displayName, expiresAt: Date.now() + 4500 });
          else next.delete(userId);
          return next;
        });
      },
      onMembersChanged: () => {
        void loadAll();
      },
      onPresenceSync: (ids) => {
        setOnlineIds(new Set(ids));
      },
    });

    channelRef.current = ch;
    return () => {
      channelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [group?.id, group?.source, user?.id, loadAll]);

  // Prune expired typing indicators
  useEffect(() => {
    if (typingUsers.size === 0) return;
    const t = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [uid, v] of next.entries()) {
          if (v.expiresAt <= now) {
            next.delete(uid);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [typingUsers.size]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // Refresh when outbox flushes
  useEffect(() => {
    const onChanged = () => {
      void loadAll();
    };
    window.addEventListener("flick:groups-changed", onChanged);
    return () => window.removeEventListener("flick:groups-changed", onChanged);
  }, [loadAll]);

  // Emit typing status throttled
  const emitTyping = useCallback(
    (isTyping: boolean) => {
      const ch = channelRef.current;
      if (!ch || !user) return;
      const now = Date.now();
      if (isTyping && now - lastTypingEmitRef.current < 1800) return;
      lastTypingEmitRef.current = now;
      void ch.send({
        type: "broadcast",
        event: "group_typing",
        payload: {
          userId: user.id,
          displayName: profile?.display_name || "Someone",
          isTyping,
        },
      });
    },
    [user, profile?.display_name],
  );

  const handleTextChange = (val: string) => {
    setText(val);
    emitTyping(val.trim().length > 0);
  };

  const handleSubmit = async () => {
    if (!group || !user) return;
    const clean = text.trim();
    if (!clean) return;

    if (editingMsg) {
      try {
        const updated = await editGroupMessage(group, editingMsg.id, clean, channelRef.current);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === updated.id ? { ...m, content: updated.content, editedAt: updated.editedAt } : m,
          ),
        );
        setEditingMsg(null);
        setText("");
        toast.success("Message edited");
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not edit message");
      }
      return;
    }

    if (!canSend) {
      toast.error("Only admins can send messages in this group.");
      return;
    }

    const rTarget = replyTo;
    setText("");
    setReplyTo(null);
    setShowEmojiPicker(false);
    emitTyping(false);

    try {
      const saved = await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || "Member",
        senderHandle: profile?.handle || undefined,
        senderAvatarUrl: profile?.avatar_url || null,
        content: clean,
        replyToId: rTarget?.id ?? null,
        replySnippet: rTarget
          ? (rTarget.content?.trim() || rTarget.mediaType || "Attachment").slice(0, 120)
          : null,
        broadcastChannel: channelRef.current,
      });
      setMessages((prev) => {
        if (prev.some((m) => m.id === saved.id || (saved.clientId && m.clientId === saved.clientId))) {
          return prev.map((m) =>
            m.clientId && m.clientId === saved.clientId ? saved : m,
          );
        }
        return [...prev, saved];
      });
    } catch (err) {
      setText(clean);
      toast.error(err instanceof Error ? err.message : "Could not send message");
    }
  };

  const sendFiles = async (files: File[]) => {
    if (!group || !user || !files.length) return;
    if (!canSend) {
      toast.error("Only admins can send media in this group.");
      return;
    }
    const rTarget = replyTo;
    setReplyTo(null);

    for (const file of files) {
      try {
        const saved = await sendGroupMessage({
          group,
          senderId: user.id,
          senderName: profile?.display_name || "Member",
          senderHandle: profile?.handle || undefined,
          senderAvatarUrl: profile?.avatar_url || null,
          file,
          replyToId: rTarget?.id ?? null,
          replySnippet: rTarget ? (rTarget.content?.trim() || "Attachment").slice(0, 120) : null,
          broadcastChannel: channelRef.current,
        });
        setMessages((prev) => {
          if (prev.some((m) => m.id === saved.id)) return prev;
          return [...prev, saved];
        });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to upload ${file.name}`);
      }
    }
  };

  // Voice recording handlers
  const stopRecordingTimer = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
  };

  const startRecord = async () => {
    if (recording || !group || !user || !canSend) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recordActionRef.current = "send";
      mr.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        stopRecordingTimer();
        const action = recordActionRef.current;
        setRecording(false);
        setRecordSeconds(0);
        if (action === "send" && recordChunksRef.current.length > 0) {
          const mime = mr.mimeType || "audio/webm";
          const ext = mime.includes("ogg") ? "ogg" : mime.includes("mp4") ? "m4a" : "webm";
          const blob = new Blob(recordChunksRef.current, { type: mime });
          const voiceFile = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime });
          void sendFiles([voiceFile]);
        }
        recordChunksRef.current = [];
      };
      mr.start();
      mediaRecorderRef.current = mr;
      setRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      toast.error("Microphone permission denied.");
    }
  };

  const finishRecord = (action: "send" | "cancel" | "draft") => {
    recordActionRef.current = action === "draft" ? "cancel" : action;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    } else {
      stopRecordingTimer();
      setRecording(false);
      setRecordSeconds(0);
    }
    if (action === "draft") {
      toast.info("Voice note discarded.");
    }
  };

  const handleToggleReaction = async (msg: GroupMessageRecord, emoji: string) => {
    if (!group || !user || msg.id.startsWith("queued-")) return;
    setReactionTargetId(null);
    const current = reactions[msg.id]?.[emoji] || [];
    const already = current.includes(user.id);

    // Optimistic update
    setReactions((prev) => {
      const msgRx = { ...(prev[msg.id] || {}) };
      const list = new Set(msgRx[emoji] || []);
      if (already) list.delete(user.id);
      else list.add(user.id);
      if (list.size === 0) delete msgRx[emoji];
      else msgRx[emoji] = Array.from(list);
      return { ...prev, [msg.id]: msgRx };
    });

    try {
      await toggleGroupMessageReaction(group, msg.id, user.id, emoji, already, channelRef.current);
    } catch {
      void loadAll();
    }
  };

  const handleDeleteForEveryone = async (msg: ManageableMessageLike) => {
    if (!group) return;
    try {
      await deleteGroupMessageForEveryone(group, msg.id, channelRef.current);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id
            ? { ...m, content: null, mediaUrl: null, mediaType: null, deletedForEveryoneAt: new Date().toISOString() }
            : m,
        ),
      );
      toast.success("Deleted for everyone");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete message");
    }
  };

  const handleDeleteForMe = async (msg: ManageableMessageLike) => {
    if (!group || !user) return;
    await deleteGroupMessageForMyself(group, user.id, msg.id);
    setMessages((prev) => prev.filter((m) => m.id !== msg.id));
    toast.success("Deleted for you");
  };

  const handleScrollToMessage = (id: string) => {
    const el = document.getElementById(`gmsg-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedId(id);
      window.setTimeout(() => setHighlightedId(null), 1600);
    }
  };

  const handleManualSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const n = await flushGroupOutbox();
      await loadAll();
      if (n > 0) toast.success(`Synced ${n} queued message${n === 1 ? "" : "s"}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveMeta = async (avatarFile?: File | null) => {
    if (!group || !user || !canEditInfo) return;
    setSavingMeta(true);
    try {
      const updated = await updateGroupMeta(
        group,
        {
          name: editName.trim() || group.name,
          description: editDesc,
          avatarEmoji: editEmoji,
          avatarFile: avatarFile || undefined,
        },
        user.id,
      );
      setGroup(updated);
      toast.success("Group info updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update group");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleTogglePermission = async (
    key: "allowMemberAdd" | "allowMemberEditInfo" | "allowMemberSend" | "allowNewMemberHistory",
  ) => {
    if (!group || !user || !isOwner) return;
    try {
      const updated = await updateGroupMeta(group, { [key]: !group[key] }, user.id);
      setGroup(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Permission update failed");
    }
  };

  const openAddMembersPicker = async () => {
    setShowAddMembers(true);
    setSelectedToAdd(new Set());
    setAddSearch("");
    try {
      const { data } = await supabase
        .from("profiles")
        .select("id, display_name, handle, avatar_url")
        .limit(80);
      if (data && group) {
        const existing = new Set(group.memberIds);
        setCandidateProfiles(
          (data as { id: string; display_name: string; handle: string; avatar_url: string | null }[])
            .filter((p) => !existing.has(p.id))
            .map((p) => ({ ...p, role: "member", status: "active" })),
        );
      }
    } catch {
      /* ignore */
    }
  };

  const handleAddSelectedMembers = async () => {
    if (!group || selectedToAdd.size === 0) return;
    try {
      const updated = await addMembersToGroup(group, Array.from(selectedToAdd));
      setGroup(updated);
      setShowAddMembers(false);
      await loadAll();
      toast.success(`Added ${selectedToAdd.size} member${selectedToAdd.size === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add members");
    }
  };

  const handleRemoveMember = async (target: GroupMemberProfile) => {
    if (!group) return;
    try {
      const updated = await removeMemberFromGroup(group, target.id);
      setGroup(updated);
      setMembers((prev) => prev.filter((m) => m.id !== target.id));
      toast.success(`Removed ${target.display_name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove member");
    }
  };

  const handleToggleAdminRole = async (target: GroupMemberProfile) => {
    if (!group || !isOwner) return;
    const nextRole: "admin" | "member" = target.role === "admin" ? "member" : "admin";
    try {
      await setGroupMemberRole(group, target.id, nextRole);
      setMembers((prev) => prev.map((m) => (m.id === target.id ? { ...m, role: nextRole } : m)));
      toast.success(
        nextRole === "admin"
          ? `${target.display_name} is now an admin`
          : `${target.display_name} is now a member`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update role");
    }
  };

  const handleLeave = async () => {
    if (!group) return;
    try {
      await leaveGroupById(group);
      toast.success(`Left "${group.name}"`);
      navigate("/messages", { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not leave group");
    }
  };

  const handleDeleteGroup = async () => {
    if (!group || !isOwner) return;
    try {
      await deleteGroupById(group);
      toast.success(`Deleted "${group.name}"`);
      navigate("/messages", { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete group");
    }
  };

  const startLongPress = (msg: GroupMessageRecord, clientX: number, clientY: number) => {
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      setMenuTarget(msg);
      setMenuAnchor({ x: clientX, y: clientY });
    }, 450);
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const typingNames = Array.from(typingUsers.values()).map((t) => t.name);
  const typingText =
    typingNames.length === 1
      ? `${typingNames[0]} is typing…`
      : typingNames.length === 2
        ? `${typingNames[0]} and ${typingNames[1]} are typing…`
        : typingNames.length > 2
          ? `${typingNames[0]} and ${typingNames.length - 1} others are typing…`
          : "";

  const filteredCandidates = candidateProfiles.filter((p) => {
    const q = addSearch.trim().toLowerCase();
    if (!q) return true;
    return p.display_name.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q);
  });

  if (loading) {
    return (
      <div className="flex flex-col h-[100dvh] bg-background items-center justify-center gap-3 text-muted-foreground">
        <div className="w-7 h-7 rounded-full border-2 border-snap border-t-transparent animate-spin" />
        <span className="text-xs font-medium">Opening group chat…</span>
      </div>
    );
  }

  if (notFound || !group) {
    return (
      <div className="flex flex-col h-[100dvh] bg-background items-center justify-center p-6 text-center gap-4">
        <div className="w-14 h-14 rounded-2xl bg-secondary grid place-items-center text-muted-foreground">
          <Users className="w-7 h-7" />
        </div>
        <div>
          <h2 className="text-base font-bold text-foreground">Group unavailable</h2>
          <p className="text-xs text-muted-foreground mt-1 max-w-xs">
            This group may have been deleted or you are no longer an active member.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate("/messages", { replace: true })}
          className="px-4 py-2 rounded-full bg-snap text-black font-bold text-xs"
        >
          Back to Messages
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[100dvh] max-h-[100dvh] bg-background text-foreground overflow-hidden">
      {/* Header */}
      <header className="shrink-0 z-20 flex items-center gap-2.5 px-3 py-2.5 border-b border-border/70 bg-card/95 backdrop-blur-xl pt-[max(0.625rem,env(safe-area-inset-top))]">
        <button
          type="button"
          onClick={() => navigate("/messages")}
          className="p-1.5 rounded-full hover:bg-secondary transition"
          aria-label="Back to messages"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          className="flex items-center gap-2.5 flex-1 min-w-0 text-left rounded-xl p-1 -m-1 hover:bg-secondary/50 transition"
        >
          {group.avatarUrl ? (
            <img src={group.avatarUrl} alt={group.name} className="w-10 h-10 rounded-full object-cover shrink-0 border border-border/50" />
          ) : (
            <div className="w-10 h-10 rounded-full bg-snap/20 border border-snap/40 grid place-items-center text-lg shrink-0">
              {group.avatarEmoji || "🔥"}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold truncate">{group.name}</div>
            <div className="text-[11px] text-muted-foreground truncate flex items-center gap-1.5">
              {typingText ? (
                <span className="text-snap font-semibold">{typingText}</span>
              ) : (
                <>
                  <span>{group.memberIds.length} member{group.memberIds.length === 1 ? "" : "s"}</span>
                  {onlineIds.size > 0 && (
                    <span className="text-emerald-400 font-medium">• {onlineIds.size} online</span>
                  )}
                </>
              )}
            </div>
          </div>
        </button>

        {queuedCount > 0 && (
          <button
            type="button"
            onClick={() => void handleManualSync()}
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] font-semibold shrink-0"
            title="Sync queued offline messages"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} />
            <span>{queuedCount} queued</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          className="p-2 rounded-full hover:bg-secondary transition"
          aria-label="Group info"
        >
          <Info className="w-5 h-5 text-muted-foreground" />
        </button>
      </header>

      {/* Honest status banner if running locally before SQL migration */}
      {group.source !== "cloud" && (
        <div className="shrink-0 px-3 py-1.5 bg-amber-500/10 border-b border-amber-400/20 text-[11px] text-amber-200 flex items-center gap-2">
          <Info className="w-3.5 h-3.5 shrink-0 text-amber-300" />
          <span className="truncate">
            Local preview mode — run the Supabase groups migration to sync messages and media across devices.
          </span>
        </div>
      )}

      {/* Messages area */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-2">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-12 text-muted-foreground">
            <div className="text-4xl">{group.avatarEmoji || "🔥"}</div>
            <p className="text-sm font-semibold text-foreground">{group.name}</p>
            <p className="text-xs max-w-xs">Say hello to kick off the conversation.</p>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const prev = idx > 0 ? messages[idx - 1] : null;
            const dayLabel = formatDateDivider(msg.createdAt);
            const prevDayLabel = prev ? formatDateDivider(prev.createdAt) : "";
            const showDate = dayLabel && dayLabel !== prevDayLabel;
            const isMine = msg.senderId === user?.id;
            const sender = memberMap.get(msg.senderId);
            const senderName = isMine ? "You" : sender?.display_name || msg.senderName || "Member";
            const senderAvatar = sender?.avatar_url ?? msg.senderAvatarUrl ?? null;
            const isDeleted = Boolean(msg.deletedForEveryoneAt);
            const msgRx = reactions[msg.id] || {};
            const rxEntries = Object.entries(msgRx);
            const linkPreview = !isDeleted ? extractFirstSafeUrl(msg.content) : null;
            const rc = receipts[msg.id];
            const otherRead = rc ? rc.readBy.some((uid) => uid !== user?.id) : false;
            const otherDeliv = rc ? rc.deliveredBy.some((uid) => uid !== user?.id) : false;

            if (msg.isSystem) {
              return (
                <div key={msg.id} className="space-y-2">
                  {showDate && (
                    <div className="flex justify-center my-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-secondary/80 text-[10px] font-semibold text-muted-foreground">
                        {dayLabel}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-center">
                    <span className="px-3 py-1 rounded-full bg-secondary/60 text-[11px] text-muted-foreground">
                      <strong className="text-foreground/80">{senderName}</strong> {msg.content}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} id={`gmsg-${msg.id}`} className="space-y-1.5">
                {showDate && (
                  <div className="flex justify-center my-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-secondary/80 text-[10px] font-semibold text-muted-foreground">
                      {dayLabel}
                    </span>
                  </div>
                )}

                <div
                  className={`flex items-end gap-2 group/row ${isMine ? "justify-end" : "justify-start"}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenuTarget(msg);
                    setMenuAnchor({ x: e.clientX, y: e.clientY });
                  }}
                  onTouchStart={(e) => {
                    const t = e.touches[0];
                    if (t) startLongPress(msg, t.clientX, t.clientY);
                  }}
                  onTouchEnd={clearLongPress}
                  onTouchMove={clearLongPress}
                >
                  {!isMine && (
                    <Avatar url={senderAvatar} name={senderName} size={28} />
                  )}

                  <div className={`max-w-[82%] sm:max-w-[70%] flex flex-col ${isMine ? "items-end" : "items-start"}`}>
                    <div
                      className={`relative rounded-2xl px-3.5 py-2 shadow-sm transition ${
                        highlightedId === msg.id ? "ring-2 ring-snap" : ""
                      } ${
                        isMine
                          ? "bg-snap text-black rounded-br-sm"
                          : "bg-card border border-border/70 text-foreground rounded-bl-sm"
                      }`}
                    >
                      {!isMine && (
                        <div className="text-[11px] font-bold text-snap mb-0.5">{senderName}</div>
                      )}

                      {msg.replySnippet === "Forwarded" && !isDeleted && (
                        <div className={`text-[10px] italic mb-1 opacity-70`}>↪ Forwarded</div>
                      )}

                      {msg.replyToId && !isDeleted && (
                        <button
                          type="button"
                          onClick={() => handleScrollToMessage(msg.replyToId!)}
                          className={`mb-1.5 w-full text-left px-2.5 py-1 rounded-lg border-l-2 text-[11px] truncate ${
                            isMine
                              ? "bg-black/10 border-black/40 text-black/80"
                              : "bg-secondary/70 border-snap text-muted-foreground"
                          }`}
                        >
                          {msg.replySnippet || "Replied message"}
                        </button>
                      )}

                      {isDeleted ? (
                        <p className="text-xs italic opacity-65">This message was deleted</p>
                      ) : (
                        <>
                          <GroupMediaBubble
                            msg={msg}
                            source={group.source}
                            senderName={senderName}
                            onOpenViewer={(url, type, sName, ts, targetMsg) =>
                              setViewerState({ url, type, senderName: sName, ts, msg: targetMsg })
                            }
                          />

                          {msg.content && !(msg.mediaType === "file" && msg.content === msg.fileName) && (
                            <p className="text-[14px] leading-snug whitespace-pre-wrap break-words">
                              {tokenizeMessageLinks(msg.content).map((tok, i) =>
                                tok.type === "link" ? (
                                  <a
                                    key={i}
                                    href={tok.href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className={`underline font-medium break-all ${isMine ? "text-black" : "text-snap"}`}
                                  >
                                    {tok.display}
                                  </a>
                                ) : (
                                  <span key={i}>{tok.value}</span>
                                ),
                              )}
                            </p>
                          )}

                          {linkPreview && (
                            <a
                              href={linkPreview.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className={`mt-1.5 flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] border transition ${
                                isMine
                                  ? "bg-black/10 border-black/15 text-black/85 hover:bg-black/15"
                                  : "bg-secondary/70 border-border text-foreground/90 hover:bg-secondary"
                              }`}
                            >
                              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate font-medium">{linkPreview.host}</span>
                            </a>
                          )}
                        </>
                      )}

                      <div
                        className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                          isMine ? "text-black/65" : "text-muted-foreground"
                        }`}
                      >
                        {msg.editedAt && !isDeleted && <span>Edited</span>}
                        <span>{formatMsgTime(msg.createdAt)}</span>
                        {isMine && !isDeleted && (
                          msg.syncStatus === "queued" ? (
                            <span title="Queued offline" className="inline-flex">
                              <Clock className="w-3 h-3 text-amber-700" />
                            </span>
                          ) : otherRead ? (
                            <span title="Read" className="inline-flex">
                              <CheckCheck className="w-3.5 h-3.5 text-sky-700 stroke-[2.5]" />
                            </span>
                          ) : otherDeliv ? (
                            <span title="Delivered" className="inline-flex">
                              <CheckCheck className="w-3.5 h-3.5 opacity-60" />
                            </span>
                          ) : (
                            <span title="Sent" className="inline-flex">
                              <Check className="w-3.5 h-3.5 opacity-60" />
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {/* Reaction pills */}
                    {rxEntries.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1 px-1">
                        {rxEntries.map(([em, uids]) => {
                          const mine = Boolean(user && uids.includes(user.id));
                          return (
                            <button
                              key={em}
                              type="button"
                              onClick={() => void handleToggleReaction(msg, em)}
                              className={`px-2 py-0.5 rounded-full text-xs flex items-center gap-1 border transition ${
                                mine
                                  ? "bg-snap/20 border-snap text-foreground"
                                  : "bg-card border-border/70 text-foreground/85 hover:bg-secondary"
                              }`}
                            >
                              <span>{em}</span>
                              <span className="text-[10px] font-semibold">{uids.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Quick hover reaction trigger (desktop) */}
                  {!isDeleted && !msg.id.startsWith("queued-") && (
                    <div className="relative opacity-0 group-hover/row:opacity-100 transition hidden sm:flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setReactionTargetId(reactionTargetId === msg.id ? null : msg.id)}
                        className="p-1.5 rounded-full hover:bg-secondary text-muted-foreground"
                        title="React"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo(msg);
                          inputRef.current?.focus();
                        }}
                        className="p-1.5 rounded-full hover:bg-secondary text-muted-foreground"
                        title="Reply"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Quick emoji bar when active */}
                {reactionTargetId === msg.id && (
                  <div className={`flex ${isMine ? "justify-end" : "justify-start pl-9"}`}>
                    <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-card border border-border shadow-lg">
                      {QUICK_REACTIONS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => void handleToggleReaction(msg, em)}
                          className="w-7 h-7 rounded-full hover:bg-secondary text-base transition active:scale-90"
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </main>

      {/* Reply or Editing Banner */}
      {(replyTo || editingMsg) && (
        <div className="shrink-0 px-3 py-2 bg-card border-t border-border/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {editingMsg ? (
              <Pencil className="w-4 h-4 text-snap shrink-0" />
            ) : (
              <Reply className="w-4 h-4 text-snap shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-snap">
                {editingMsg
                  ? "Editing message"
                  : `Replying to ${memberMap.get(replyTo!.senderId)?.display_name || (replyTo!.senderId === user?.id ? "yourself" : "Member")}`}
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {(editingMsg || replyTo)?.content || "Attachment"}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setReplyTo(null);
              if (editingMsg) {
                setEditingMsg(null);
                setText("");
              }
            }}
            className="p-1 rounded-full hover:bg-secondary"
            aria-label="Cancel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Emoji quick strip */}
      {showEmojiPicker && (
        <div className="shrink-0 px-3 py-2 bg-card border-t border-border/60 flex items-center gap-1.5 overflow-x-auto">
          {COMPOSER_EMOJIS.map((em) => (
            <button
              key={em}
              type="button"
              onClick={() => setText((t) => t + em)}
              className="w-8 h-8 rounded-lg hover:bg-secondary text-lg shrink-0 transition active:scale-90"
            >
              {em}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      {canSend ? (
        <div className="pb-[env(safe-area-inset-bottom)] bg-card">
          <FlickChatComposer
            text={text}
            onTextChange={handleTextChange}
            onBlur={() => emitTyping(false)}
            onSubmit={() => void handleSubmit()}
            avatarUrl={profile?.avatar_url}
            avatarName={profile?.display_name}
            showEmojiPicker={showEmojiPicker}
            onToggleEmojiPicker={() => setShowEmojiPicker((v) => !v)}
            onAttachFile={(file) => void sendFiles([file])}
            onAttachFiles={(files) => void sendFiles(files)}
            onCapturePhoto={(file) => void sendFiles([file])}
            onPasteImages={(files) => void sendFiles(files)}
            recording={recording}
            recordSeconds={recordSeconds}
            onStartRecord={() => void startRecord()}
            onCancelRecord={() => finishRecord("cancel")}
            onDraftVoice={() => finishRecord("draft")}
            onSendVoice={() => finishRecord("send")}
            inputRef={inputRef}
          />
        </div>
      ) : (
        <div className="shrink-0 px-4 py-3 border-t border-border/70 bg-card text-center text-xs text-muted-foreground pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          Only admins can send messages in this group.
        </div>
      )}

      {/* Long-press / right-click Action Menu */}
      <MessageActionMenu
        message={menuTarget ? toManageable(menuTarget) : null}
        anchor={menuAnchor}
        currentUserId={user?.id}
        allowForceDeleteForEveryone={Boolean(isAdmin && menuTarget && !menuTarget.deletedForEveryoneAt && !menuTarget.id.startsWith("queued-"))}
        onClose={() => {
          setMenuTarget(null);
          setMenuAnchor(null);
        }}
        onReply={(m) => {
          const orig = messages.find((x) => x.id === m.id);
          if (orig) {
            setEditingMsg(null);
            setReplyTo(orig);
            inputRef.current?.focus();
          }
        }}
        onCopy={(m) => {
          if (m.content) {
            void navigator.clipboard?.writeText(m.content);
            toast.success("Copied");
          }
        }}
        onForward={(m) => {
          setForwardTarget({
            id: m.id,
            content: m.content,
            media_url: m.media_url,
            media_type: m.media_type,
          });
        }}
        onEdit={(m) => {
          const orig = messages.find((x) => x.id === m.id);
          if (orig) {
            setReplyTo(null);
            setEditingMsg(orig);
            setText(orig.content || "");
            inputRef.current?.focus();
          }
        }}
        onDeleteForEveryone={(m) => void handleDeleteForEveryone(m)}
        onDeleteForMe={(m) => void handleDeleteForMe(m)}
      />

      {/* Forward modal (DMs + Groups) */}
      <ForwardMessageModal
        message={forwardTarget}
        onClose={() => setForwardTarget(null)}
      />

      {/* Media Viewer Modal (pinch zoom, Edit & Resend, Forward, Download) */}
      <MediaViewerModal
        isOpen={Boolean(viewerState)}
        onClose={() => setViewerState(null)}
        mediaUrl={viewerState?.url ?? null}
        mediaType={viewerState?.type ?? "image"}
        senderName={viewerState?.senderName}
        timestamp={viewerState?.ts}
        onForward={
          viewerState
            ? () => {
                setForwardTarget({
                  id: viewerState.msg.id,
                  content: viewerState.msg.content,
                  media_url: viewerState.msg.mediaUrl,
                  media_type: viewerState.msg.mediaType,
                });
                setViewerState(null);
              }
            : undefined
        }
        onResendEdited={
          viewerState
            ? (file, caption) => {
                setViewerState(null);
                void (async () => {
                  try {
                    const saved = await sendGroupMessage({
                      group,
                      senderId: user!.id,
                      senderName: profile?.display_name || "Member",
                      senderHandle: profile?.handle || undefined,
                      senderAvatarUrl: profile?.avatar_url || null,
                      content: caption || null,
                      file,
                      broadcastChannel: channelRef.current,
                    });
                    setMessages((prev) => [...prev, saved]);
                  } catch {
                    toast.error("Failed to send edited photo");
                  }
                })();
              }
            : undefined
        }
      />

      {/* Group Info & Admin Drawer */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {infoOpen && (
              <div
                className="fixed inset-0 z-[10070] flex justify-end bg-black/65 backdrop-blur-sm"
                onClick={() => {
                  setInfoOpen(false);
                  setShowAddMembers(false);
                  setConfirmDeleteGroup(false);
                }}
              >
                <motion.aside
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ type: "spring", stiffness: 380, damping: 36 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-md h-full bg-[#111318] text-white border-l border-white/10 flex flex-col overflow-hidden"
                >
                  <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10 pt-[max(0.875rem,env(safe-area-inset-top))]">
                    <h2 className="text-sm font-bold flex items-center gap-2">
                      <Users className="w-4 h-4 text-snap" />
                      Group info
                    </h2>
                    <button
                      type="button"
                      onClick={() => setInfoOpen(false)}
                      className="p-1.5 rounded-full hover:bg-white/10"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-5">
                    {/* Group photo / emoji / name / description */}
                    <div className="flex flex-col items-center text-center gap-3">
                      <div className="relative">
                        {group.avatarUrl ? (
                          <img
                            src={group.avatarUrl}
                            alt={group.name}
                            className="w-20 h-20 rounded-full object-cover border-2 border-snap/40"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-full bg-snap/15 border-2 border-snap/40 grid place-items-center text-4xl">
                            {editEmoji || group.avatarEmoji}
                          </div>
                        )}
                        {canEditInfo && (
                          <button
                            type="button"
                            onClick={() => avatarFileRef.current?.click()}
                            className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-snap text-black grid place-items-center shadow"
                            title="Change group photo"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <input
                          ref={avatarFileRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f) void handleSaveMeta(f);
                          }}
                        />
                      </div>

                      {canEditInfo ? (
                        <div className="w-full space-y-2">
                          <div className="flex justify-center gap-1.5 flex-wrap">
                            {GROUP_EMOJIS.map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => setEditEmoji(em)}
                                className={`w-8 h-8 rounded-lg text-base grid place-items-center ${
                                  editEmoji === em ? "bg-snap/25 ring-2 ring-snap" : "bg-white/[0.06]"
                                }`}
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                          <input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={64}
                            className="w-full px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm text-center font-bold focus:outline-none focus:border-snap/60"
                          />
                          <textarea
                            value={editDesc}
                            onChange={(e) => setEditDesc(e.target.value)}
                            maxLength={280}
                            rows={2}
                            placeholder="Add a group description…"
                            className="w-full px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs focus:outline-none focus:border-snap/50 resize-none"
                          />
                          <button
                            type="button"
                            disabled={savingMeta}
                            onClick={() => void handleSaveMeta()}
                            className="px-4 py-1.5 rounded-full bg-snap text-black font-bold text-xs disabled:opacity-50"
                          >
                            {savingMeta ? "Saving…" : "Save changes"}
                          </button>
                        </div>
                      ) : (
                        <div>
                          <h3 className="text-base font-bold">{group.name}</h3>
                          {group.description && (
                            <p className="text-xs text-zinc-400 mt-1">{group.description}</p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Owner-only Permissions */}
                    {isOwner && (
                      <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 space-y-2.5">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                          Group permissions
                        </div>
                        {(
                          [
                            ["allowMemberSend", "Members can send messages"],
                            ["allowMemberAdd", "Members can add participants"],
                            ["allowMemberEditInfo", "Members can edit group info"],
                            ["allowNewMemberHistory", "New members see earlier history"],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => void handleTogglePermission(key)}
                            className="w-full flex items-center justify-between text-xs py-1"
                          >
                            <span className="text-zinc-200">{label}</span>
                            <span
                              className={`w-9 h-5 rounded-full p-0.5 transition ${
                                group[key] ? "bg-snap" : "bg-white/20"
                              }`}
                            >
                              <span
                                className={`block w-4 h-4 rounded-full bg-black transition-transform ${
                                  group[key] ? "translate-x-4" : "translate-x-0"
                                }`}
                              />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Members list */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                          Participants ({members.length})
                        </span>
                        {canAddMembers && (
                          <button
                            type="button"
                            onClick={() => void openAddMembersPicker()}
                            className="flex items-center gap-1 text-xs font-semibold text-snap hover:opacity-80"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            Add members
                          </button>
                        )}
                      </div>

                      {showAddMembers && (
                        <div className="rounded-2xl bg-white/[0.04] border border-snap/30 p-3 space-y-2">
                          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.06]">
                            <Search className="w-3.5 h-3.5 text-zinc-400" />
                            <input
                              value={addSearch}
                              onChange={(e) => setAddSearch(e.target.value)}
                              placeholder="Search users to add…"
                              className="flex-1 bg-transparent text-xs focus:outline-none"
                            />
                          </div>
                          <div className="max-h-40 overflow-y-auto space-y-1">
                            {filteredCandidates.map((c) => {
                              const checked = selectedToAdd.has(c.id);
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() =>
                                    setSelectedToAdd((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(c.id)) next.delete(c.id);
                                      else next.add(c.id);
                                      return next;
                                    })
                                  }
                                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-xs ${
                                    checked ? "bg-snap/20" : "hover:bg-white/[0.06]"
                                  }`}
                                >
                                  <Avatar url={c.avatar_url} name={c.display_name} size={28} />
                                  <span className="flex-1 truncate font-medium">{c.display_name}</span>
                                  {checked && <Check className="w-3.5 h-3.5 text-snap" />}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setShowAddMembers(false)}
                              className="flex-1 py-1.5 rounded-lg bg-white/10 text-xs font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={selectedToAdd.size === 0}
                              onClick={() => void handleAddSelectedMembers()}
                              className="flex-1 py-1.5 rounded-lg bg-snap text-black text-xs font-bold disabled:opacity-40"
                            >
                              Add ({selectedToAdd.size})
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1">
                        {members.map((m) => {
                          const isMe = m.id === user?.id;
                          const canRemove =
                            !isMe &&
                            m.role !== "owner" &&
                            (isOwner || (isAdmin && m.role === "member"));
                          return (
                            <div
                              key={m.id}
                              className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-white/[0.05] transition"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isMe) {
                                    setInfoOpen(false);
                                    navigate(`/messages/${m.id}`);
                                  }
                                }}
                                className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                              >
                                <Avatar url={m.avatar_url} name={m.display_name} size={36} />
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                                    <span>{isMe ? "You" : m.display_name}</span>
                                    {onlineIds.has(m.id) && (
                                      <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-[11px] text-zinc-400 truncate">@{m.handle}</div>
                                </div>
                              </button>

                              {m.role === "owner" && (
                                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold flex items-center gap-1">
                                  <Crown className="w-3 h-3" /> Owner
                                </span>
                              )}
                              {m.role === "admin" && (
                                <span className="px-2 py-0.5 rounded-full bg-snap/20 text-snap text-[10px] font-bold flex items-center gap-1">
                                  <Shield className="w-3 h-3" /> Admin
                                </span>
                              )}

                              {isOwner && !isMe && m.role !== "owner" && (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleAdminRole(m)}
                                  className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-300"
                                  title={m.role === "admin" ? "Demote to member" : "Make admin"}
                                >
                                  {m.role === "admin" ? (
                                    <ShieldOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Shield className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}

                              {canRemove && (
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveMember(m)}
                                  className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-400"
                                  title="Remove member"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Leave / Delete actions */}
                    <div className="pt-2 border-t border-white/10 space-y-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
                      <button
                        type="button"
                        onClick={() => void handleLeave()}
                        className="w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-rose-500/20 text-rose-300 text-xs font-bold flex items-center justify-center gap-2 transition"
                      >
                        <LogOut className="w-4 h-4" />
                        Leave group
                      </button>

                      {isOwner && (
                        confirmDeleteGroup ? (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroup(false)}
                              className="flex-1 py-2.5 rounded-xl bg-white/10 text-xs font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteGroup()}
                              className="flex-1 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
                            >
                              Confirm delete
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteGroup(true)}
                            className="w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 text-xs font-bold flex items-center justify-center gap-2 transition"
                          >
                            <Trash2 className="w-4 h-4" />
                            Delete group
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </motion.aside>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}
