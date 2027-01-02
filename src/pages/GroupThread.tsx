import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { syncReadGroup } from "@/lib/native/notificationSync";
import { format, isToday, isYesterday } from "date-fns";
import {
  ArrowLeft,
  BarChart3,
  Check,
  CheckCheck,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Headphones,
  Info,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  SmilePlus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { VoiceMessage } from "@/components/VoiceMessage";
import { FlickChatComposer } from "@/components/chat/FlickChatComposer";
import { ChatBackground } from "@/components/chat/ChatBackground";
import { readChatBgMode, writeChatBgMode, type ChatBgMode } from "@/lib/chat/chatBackground";
import { FlickLivePresence } from "@/components/presence/FlickLivePresence";
import { MessageActionMenu } from "@/components/chat/MessageActionMenu";
import { ForwardMessageModal, type ForwardTargetMessage } from "@/components/chat/ForwardMessageModal";
import { MediaViewerModal } from "@/components/chat/MediaViewerModal";
import { GroupProfileSheet } from "@/components/chat/GroupProfileSheet";
import { GroupPollCard } from "@/components/chat/GroupPollCard";
import { MusicShareCard } from "@/components/music/MusicShareCard";
import { InlineChatMusicBar } from "@/components/music/InlineChatMusicBar";
import { parseMusicShareMessage, stripMusicShareToken, formatMusicSharePreview } from "@/lib/music/musicShare";
import { DiscoverChatPreviewCard } from "@/components/discover/DiscoverChatPreviewCard";
import { parseDiscoverShareMessage, stripDiscoverShareToken } from "@/lib/discover/discoverShare";
import {
  applyPollVote,
  encodeGroupPollMessage,
  getPollPreviewLabel,
  loadGroupPollStates,
  parseGroupPollMessage,
  saveGroupPollStates,
  type GroupPollPayload,
  type GroupPollStateMap,
} from "@/lib/groups/groupPolls";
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
  senderAvatar,
  isMine,
  onOpenViewer,
}: {
  msg: GroupMessageRecord;
  source: "cloud" | "local";
  senderName: string;
  senderAvatar?: string | null;
  isMine: boolean;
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
      <div className="mb-1 min-w-[215px] max-w-[280px]">
        <VoiceMessage
          src={resolvedUrl}
          mine={isMine}
          senderName={senderName}
          senderAvatar={senderAvatar}
        />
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

  useEffect(() => {
    if (!groupId) return;
    void syncReadGroup(groupId);
  }, [groupId]);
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");

  // Inline Poll state (local persistence + Realtime broadcast sync)
  const [pollStates, setPollStates] = useState<GroupPollStateMap>({});
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollMultiSelect, setPollMultiSelect] = useState(false);
  const [sendingPoll, setSendingPoll] = useState(false);

  // Reply Threading drawer state
  const [threadParentId, setThreadParentId] = useState<string | null>(null);
  const [threadReplyText, setThreadReplyText] = useState("");
  const [sendingThreadReply, setSendingThreadReply] = useState(false);

  const channelRef = useRef<ReturnType<typeof subscribeToGroupRealtime> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const lastTypingEmitRef = useRef(0);
  const messagesRef = useRef<GroupMessageRecord[]>([]);
  messagesRef.current = messages;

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
    setPollStates(loadGroupPollStates(groupId));
    setThreadParentId(null);
    void loadAll();
  }, [groupId, loadAll]);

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
      onPollVote: ({ pollId, optionId, userId, voted }) => {
        setPollStates((prev) => {
          const msgWithPoll = messagesRef.current.find(
            (m) => parseGroupPollMessage(m.content)?.id === pollId,
          );
          const poll = parseGroupPollMessage(msgWithPoll?.content);
          if (!poll) return prev;
          const next = {
            ...prev,
            [pollId]: applyPollVote(prev[pollId], poll, optionId, userId, voted),
          };
          saveGroupPollStates(group.id, next);
          return next;
        });
      },
      onPollClose: ({ pollId, closedBy }) => {
        setPollStates((prev) => {
          const next = {
            ...prev,
            [pollId]: {
              votes: prev[pollId]?.votes || {},
              closed: true,
              closedBy,
            },
          };
          saveGroupPollStates(group.id, next);
          return next;
        });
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
          ? (formatMusicSharePreview(rTarget.content) || rTarget.content?.trim() || rTarget.mediaType || "Attachment").slice(0, 120)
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
          replySnippet: rTarget
            ? (formatMusicSharePreview(rTarget.content) || rTarget.content?.trim() || "Attachment").slice(0, 120)
            : null,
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

  const handleSendPoll = async () => {
    if (!group || !user || !canSend) return;
    const cleanQ = pollQuestion.trim();
    const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean).slice(0, 6);
    if (!cleanQ) {
      toast.error("Enter a poll question.");
      return;
    }
    if (cleanOpts.length < 2) {
      toast.error("Add at least 2 poll options.");
      return;
    }
    setSendingPoll(true);
    try {
      const payload: GroupPollPayload = {
        id: `poll-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        question: cleanQ,
        options: cleanOpts.map((textOpt, i) => ({ id: `opt-${i}`, text: textOpt })),
        multiSelect: pollMultiSelect,
        createdBy: user.id,
        createdAt: new Date().toISOString(),
      };
      const saved = await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || "Member",
        senderHandle: profile?.handle || undefined,
        senderAvatarUrl: profile?.avatar_url || null,
        content: encodeGroupPollMessage(payload),
        broadcastChannel: channelRef.current,
      });
      setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      setPollModalOpen(false);
      setPollQuestion("");
      setPollOptions(["", ""]);
      setPollMultiSelect(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create poll");
    } finally {
      setSendingPoll(false);
    }
  };

  const handleVotePoll = (poll: GroupPollPayload, optionId: string) => {
    if (!group || !user) return;
    let voted = false;
    setPollStates((prev) => {
      if (prev[poll.id]?.closed) return prev;
      const updated = applyPollVote(prev[poll.id], poll, optionId, user.id);
      voted = Boolean(updated.votes[optionId]?.includes(user.id));
      const next = { ...prev, [poll.id]: updated };
      saveGroupPollStates(group.id, next);
      return next;
    });
    void channelRef.current?.send({
      type: "broadcast",
      event: "group_poll_vote",
      payload: { pollId: poll.id, optionId, userId: user.id, voted },
    });
  };

  const handleClosePoll = (poll: GroupPollPayload) => {
    if (!group || !user) return;
    setPollStates((prev) => {
      const next = {
        ...prev,
        [poll.id]: {
          votes: prev[poll.id]?.votes || {},
          closed: true,
          closedBy: user.id,
        },
      };
      saveGroupPollStates(group.id, next);
      return next;
    });
    void channelRef.current?.send({
      type: "broadcast",
      event: "group_poll_close",
      payload: { pollId: poll.id, closedBy: user.id },
    });
    toast.success("Poll closed");
  };

  const handleSendThreadReply = async () => {
    if (!group || !user || !threadParentId || !canSend) return;
    const clean = threadReplyText.trim();
    if (!clean) return;
    const parent = messages.find((m) => m.id === threadParentId);
    if (!parent) return;
    setSendingThreadReply(true);
    try {
      const snippet =
        getPollPreviewLabel(parent.content) ||
        (parent.content?.trim() || parent.mediaType || "Attachment").slice(0, 120);
      const saved = await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || "Member",
        senderHandle: profile?.handle || undefined,
        senderAvatarUrl: profile?.avatar_url || null,
        content: clean,
        replyToId: parent.id,
        replySnippet: snippet,
        broadcastChannel: channelRef.current,
      });
      setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      setThreadReplyText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send reply");
    } finally {
      setSendingThreadReply(false);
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

  const threadRepliesMap = useMemo(() => {
    const map = new Map<string, GroupMessageRecord[]>();
    for (const m of messages) {
      if (!m.replyToId || m.deletedForEveryoneAt) continue;
      const list = map.get(m.replyToId) || [];
      list.push(m);
      map.set(m.replyToId, list);
    }
    return map;
  }, [messages]);

  const activeThreadParent = useMemo(
    () => (threadParentId ? messages.find((m) => m.id === threadParentId) || null : null),
    [messages, threadParentId],
  );

  const activeThreadReplies = useMemo(
    () => (threadParentId ? threadRepliesMap.get(threadParentId) || [] : []),
    [threadRepliesMap, threadParentId],
  );

  const visibleMessages = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        !m.deletedForEveryoneAt &&
        ((m.content && m.content.toLowerCase().includes(q)) ||
          (m.fileName && m.fileName.toLowerCase().includes(q)) ||
          (m.senderName && m.senderName.toLowerCase().includes(q))),
    );
  }, [messages, chatSearchQuery]);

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
    <div className="relative flex flex-col h-[100dvh] max-h-[100dvh] bg-background text-foreground overflow-hidden">
      <ChatBackground mode={readChatBgMode(groupId ? `group:${groupId}` : null, null)} />
      {/* Header */}
      <header className="relative shrink-0 z-20 flex items-center gap-2.5 px-3 py-2.5 border-b border-border/70 bg-card/95 backdrop-blur-xl pt-[max(0.625rem,env(safe-area-inset-top))]">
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
              {typingNames.length > 0 ? (
                <FlickLivePresence
                  mode="typing"
                  name={typingNames[0]}
                  extraNames={typingNames.slice(1)}
                  compact
                />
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
          onClick={() => {
            if (!groupId) return;
            const key = `group:${groupId}`;
            const cur: ChatBgMode = readChatBgMode(key, null);
            const next: ChatBgMode = cur === "doodles" ? "plain" : "doodles";
            writeChatBgMode(key, next);
            toast.success(next === "doodles" ? "Flick Doodles active" : "Plain background active");
            setGroup((prev) => (prev ? { ...prev } : prev));
          }}
          className="px-2.5 py-1 rounded-full border border-border/70 bg-secondary/60 hover:bg-secondary text-[10px] font-semibold text-foreground transition shrink-0"
          title="Toggle Flick Doodles / Plain background"
        >
          {readChatBgMode(groupId ? `group:${groupId}` : null, null) === "doodles" ? "Doodles" : "Plain"}
        </button>

        <button
          type="button"
          onClick={() =>
            navigate(`/music/rooms?create=1&name=${encodeURIComponent(group.name)}`)
          }
          className="p-2 rounded-full hover:bg-secondary transition"
          aria-label="Start listening room"
          title="Listen together on Flick Music"
        >
          <Headphones className="w-5 h-5 text-snap" />
        </button>

        <button
          type="button"
          onClick={() => {
            setSearchOpen((v) => !v);
            if (searchOpen) setChatSearchQuery("");
          }}
          className={`p-2 rounded-full transition ${searchOpen ? "bg-secondary text-snap" : "hover:bg-secondary text-muted-foreground"}`}
          aria-label="Search messages"
          title="Search messages"
        >
          <Search className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setInfoOpen(true)}
          className="p-2 rounded-full hover:bg-secondary transition"
          aria-label="Group info"
        >
          <Info className="w-5 h-5 text-muted-foreground" />
        </button>
      </header>

      {/* Inline Flick Music Bar directly below group profile header (non-overlaying) */}
      <InlineChatMusicBar />

      {/* Collapsible in-chat message search bar */}
      {searchOpen && (
        <div className="shrink-0 px-3 py-2 bg-card border-b border-border/70 flex items-center gap-2">
          <Search className="w-4 h-4 text-muted-foreground shrink-0" />
          <input
            type="text"
            value={chatSearchQuery}
            onChange={(e) => setChatSearchQuery(e.target.value)}
            placeholder="Search messages, files, or sender…"
            autoFocus
            className="flex-1 bg-transparent text-sm focus:outline-none text-foreground placeholder:text-muted-foreground"
          />
          {chatSearchQuery && (
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {visibleMessages.length} found
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setChatSearchQuery("");
              setSearchOpen(false);
            }}
            className="p-1 rounded-full hover:bg-secondary"
            aria-label="Close search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Messages area */}
      <main className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-2">
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-12 text-muted-foreground">
            <div className="text-4xl">{group.avatarEmoji || "🔥"}</div>
            <p className="text-sm font-semibold text-foreground">
              {chatSearchQuery ? "No matching messages" : group.name}
            </p>
            <p className="text-xs max-w-xs">
              {chatSearchQuery
                ? `No messages matched “${chatSearchQuery}”.`
                : "Say hello to kick off the conversation."}
            </p>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const prev = idx > 0 ? visibleMessages[idx - 1] : null;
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
                          {formatMusicSharePreview(msg.replySnippet) || msg.replySnippet || "Replied message"}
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
                            senderAvatar={senderAvatar}
                            isMine={isMine}
                            onOpenViewer={(url, type, sName, ts, targetMsg) =>
                              setViewerState({ url, type, senderName: sName, ts, msg: targetMsg })
                            }
                          />

                          {(() => {
                            const pollPayload = parseGroupPollMessage(msg.content);
                            if (pollPayload) {
                              return (
                                <GroupPollCard
                                  poll={pollPayload}
                                  state={pollStates[pollPayload.id]}
                                  currentUserId={user?.id || ""}
                                  isMine={isMine}
                                  isAdmin={isAdmin}
                                  onVote={(optId) => handleVotePoll(pollPayload, optId)}
                                  onClose={() => handleClosePoll(pollPayload)}
                                />
                              );
                            }
                            const discoverPayload = parseDiscoverShareMessage(msg.content);
                            if (discoverPayload) {
                              const cleanedDiscover = stripDiscoverShareToken(msg.content);
                              return (
                                <div className="space-y-1.5 my-1">
                                  <DiscoverChatPreviewCard payload={discoverPayload} isSender={isMine} />
                                  {cleanedDiscover && (
                                    <p className="text-[14px] leading-snug whitespace-pre-wrap break-words">
                                      {cleanedDiscover}
                                    </p>
                                  )}
                                </div>
                              );
                            }

                            const musicPayload = parseMusicShareMessage(msg.content);
                            const cleaned = musicPayload ? stripMusicShareToken(msg.content) : msg.content;
                            return (
                              <>
                                {musicPayload && (
                                  <div className="my-1">
                                    <MusicShareCard payload={musicPayload} compact />
                                  </div>
                                )}
                                {cleaned && !(msg.mediaType === "file" && cleaned === msg.fileName) && (
                                  <p className="text-[14px] leading-snug whitespace-pre-wrap break-words">
                                    {tokenizeMessageLinks(cleaned).map((tok, i) =>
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
                              </>
                            );
                          })()}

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

                    {/* Reply-threading summary button */}
                    {!isDeleted && (threadRepliesMap.get(msg.id)?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() => setThreadParentId(msg.id)}
                        className="mt-1 px-2.5 py-1 rounded-full bg-secondary/70 hover:bg-secondary border border-border/70 text-[11px] font-medium text-snap flex items-center gap-1.5 transition"
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span className="tabular-nums">
                          {threadRepliesMap.get(msg.id)!.length}{" "}
                          {threadRepliesMap.get(msg.id)!.length === 1 ? "reply" : "replies"} · View thread
                        </span>
                      </button>
                    )}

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

                  {/* Quick reaction & reply triggers (always visible for voice notes on touch + hover-revealed on desktop for others) */}
                  {!isDeleted && !msg.id.startsWith("queued-") && (
                    <div
                      className={`relative flex items-center gap-0.5 transition ${
                        msg.mediaType === "audio"
                          ? "opacity-100"
                          : "opacity-0 group-hover/row:opacity-100 hidden sm:flex"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setReactionTargetId(reactionTargetId === msg.id ? null : msg.id)}
                        className="p-1.5 rounded-full hover:bg-secondary text-muted-foreground hover:text-snap"
                        title={msg.mediaType === "audio" ? "React to voice note" : "React"}
                        aria-label={msg.mediaType === "audio" ? "React to voice note" : "React"}
                      >
                        <SmilePlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyTo(msg);
                          inputRef.current?.focus();
                        }}
                        className="hidden sm:inline-flex p-1.5 rounded-full hover:bg-secondary text-muted-foreground"
                        title="Reply"
                        aria-label="Reply"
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
            extraAction={
              <button
                type="button"
                onClick={() => setPollModalOpen(true)}
                className="p-2 text-muted-foreground hover:text-snap rounded-full transition shrink-0 cursor-pointer mb-0.5"
                title="Create poll"
                aria-label="Create poll"
              >
                <BarChart3 className="w-5 h-5" />
              </button>
            }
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

      {/* Redesigned Group Profile Sheet (Sprouts + FunFlix inspired) */}
      <GroupProfileSheet
        open={infoOpen}
        onClose={() => setInfoOpen(false)}
        group={group}
        members={members}
        messages={messages}
        onlineIds={onlineIds}
        currentUserId={user?.id || ""}
        isOwner={isOwner}
        isAdmin={isAdmin}
        canEditInfo={canEditInfo}
        canAddMembers={canAddMembers}
        editName={editName}
        setEditName={setEditName}
        editDesc={editDesc}
        setEditDesc={setEditDesc}
        editEmoji={editEmoji}
        setEditEmoji={setEditEmoji}
        savingMeta={savingMeta}
        onSaveMeta={handleSaveMeta}
        onTogglePermission={handleTogglePermission}
        showAddMembers={showAddMembers}
        setShowAddMembers={setShowAddMembers}
        addSearch={addSearch}
        setAddSearch={setAddSearch}
        filteredCandidates={filteredCandidates}
        selectedToAdd={selectedToAdd}
        setSelectedToAdd={setSelectedToAdd}
        onOpenAddMembersPicker={openAddMembersPicker}
        onAddSelectedMembers={handleAddSelectedMembers}
        onRemoveMember={handleRemoveMember}
        onToggleAdminRole={handleToggleAdminRole}
        onLeave={handleLeave}
        onDeleteGroup={handleDeleteGroup}
        onOpenDm={(memberId) => {
          setInfoOpen(false);
          navigate(`/messages/${memberId}`);
        }}
        onStartListeningRoom={() => {
          setInfoOpen(false);
          navigate(`/music/rooms?create=1&name=${encodeURIComponent(group.name)}`);
        }}
        onJumpToMessage={handleScrollToMessage}
      />

      {/* Inline Poll Creator Modal */}
      {pollModalOpen && (
        <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setPollModalOpen(false)}
          />
          <div className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-card border border-border p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-snap" />
                <h3 className="text-base font-bold text-foreground">Create poll</h3>
              </div>
              <button
                type="button"
                onClick={() => setPollModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-secondary"
                aria-label="Close poll creator"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-muted-foreground">Question</label>
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                maxLength={220}
                placeholder="Ask the group something…"
                className="w-full px-3.5 py-2.5 rounded-xl bg-secondary border border-border text-sm text-foreground focus:outline-none focus:border-snap"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-muted-foreground">
                Options ({pollOptions.length}/6)
              </label>
              <div className="space-y-2 max-h-52 overflow-y-auto pr-0.5">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => {
                        const next = [...pollOptions];
                        next[idx] = e.target.value;
                        setPollOptions(next);
                      }}
                      maxLength={120}
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 px-3 py-2 rounded-xl bg-secondary border border-border text-sm text-foreground focus:outline-none focus:border-snap"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions(pollOptions.filter((_, i) => i !== idx))}
                        className="p-2 rounded-lg text-muted-foreground hover:text-rose-400 hover:bg-secondary"
                        aria-label={`Remove option ${idx + 1}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {pollOptions.length < 6 && (
                <button
                  type="button"
                  onClick={() => setPollOptions([...pollOptions, ""])}
                  className="text-xs font-semibold text-snap flex items-center gap-1 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add option</span>
                </button>
              )}
            </div>

            <label className="flex items-center justify-between text-xs text-foreground cursor-pointer py-1">
              <span>Allow multiple answers</span>
              <input
                type="checkbox"
                checked={pollMultiSelect}
                onChange={(e) => setPollMultiSelect(e.target.checked)}
                className="accent-[#C5E863] w-4 h-4"
              />
            </label>

            <button
              type="button"
              disabled={sendingPoll}
              onClick={() => void handleSendPoll()}
              className="w-full py-2.5 rounded-xl bg-snap text-black font-bold text-sm hover:opacity-90 disabled:opacity-50 transition"
            >
              {sendingPoll ? "Posting poll…" : "Post poll"}
            </button>
          </div>
        </div>
      )}

      {/* Reply Thread View Slide-Over Drawer */}
      {activeThreadParent && (
        <div className="fixed inset-0 z-[85] flex justify-end">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setThreadParentId(null)}
          />
          <aside className="relative w-full max-w-md h-full bg-card border-l border-border flex flex-col shadow-2xl">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between pt-[max(0.75rem,env(safe-area-inset-top))]">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-foreground">Thread</h3>
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  {activeThreadReplies.length}{" "}
                  {activeThreadReplies.length === 1 ? "reply" : "replies"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setThreadParentId(null)}
                className="p-2 rounded-full hover:bg-secondary"
                aria-label="Close thread"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Parent message */}
              <div className="rounded-2xl bg-secondary/60 border border-border/80 p-3 space-y-1.5">
                <div className="flex items-center gap-2">
                  <Avatar
                    url={
                      memberMap.get(activeThreadParent.senderId)?.avatar_url ??
                      activeThreadParent.senderAvatarUrl ??
                      null
                    }
                    name={
                      activeThreadParent.senderId === user?.id
                        ? "You"
                        : memberMap.get(activeThreadParent.senderId)?.display_name ||
                          activeThreadParent.senderName ||
                          "Member"
                    }
                    size={24}
                  />
                  <span className="text-xs font-bold text-foreground">
                    {activeThreadParent.senderId === user?.id
                      ? "You"
                      : memberMap.get(activeThreadParent.senderId)?.display_name ||
                        activeThreadParent.senderName ||
                        "Member"}
                  </span>
                  <span className="text-[10px] text-muted-foreground ml-auto">
                    {formatMsgTime(activeThreadParent.createdAt)}
                  </span>
                </div>
                <p className="text-sm text-foreground/95 whitespace-pre-wrap break-words">
                  {getPollPreviewLabel(activeThreadParent.content) ||
                    activeThreadParent.content ||
                    activeThreadParent.mediaType ||
                    "Attachment"}
                </p>
              </div>

              <div className="h-px bg-border/70" />

              {/* Chronological thread replies */}
              <div className="space-y-3">
                {activeThreadReplies.map((reply) => {
                  const rSender = memberMap.get(reply.senderId);
                  const rName =
                    reply.senderId === user?.id
                      ? "You"
                      : rSender?.display_name || reply.senderName || "Member";
                  const rAvatar = rSender?.avatar_url ?? reply.senderAvatarUrl ?? null;
                  return (
                    <div key={reply.id} className="flex items-start gap-2.5">
                      <Avatar url={rAvatar} name={rName} size={26} />
                      <div className="min-w-0 flex-1 rounded-2xl bg-background/70 border border-border/70 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-snap truncate">{rName}</span>
                          <span className="text-[10px] text-muted-foreground shrink-0">
                            {formatMsgTime(reply.createdAt)}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-foreground mt-0.5 whitespace-pre-wrap break-words">
                          {reply.content || reply.mediaType || "Attachment"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {canSend && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendThreadReply();
                }}
                className="p-3 border-t border-border bg-card flex items-center gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              >
                <input
                  type="text"
                  value={threadReplyText}
                  onChange={(e) => setThreadReplyText(e.target.value)}
                  placeholder="Reply to thread…"
                  className="flex-1 px-3.5 py-2.5 rounded-full bg-secondary border border-border text-sm text-foreground focus:outline-none focus:border-snap"
                />
                <button
                  type="submit"
                  disabled={!threadReplyText.trim() || sendingThreadReply}
                  aria-label="Send thread reply"
                  className="w-10 h-10 rounded-full bg-snap text-black grid place-items-center disabled:opacity-40 shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
