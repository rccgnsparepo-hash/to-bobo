import { useEffect, useState, useMemo, useRef } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Search,
  Camera,
  Trash2,
  UserPlus,
  Edit,
  ChevronRight,
  Sparkles,
  X,
  MessageSquare,
  Copy,
  Plus,
  Mic,
  Send,
  Radio,
  Pin,
  Reply,
  Phone,
  PhoneMissed,
  BellOff,
  Layers,
  LayoutList,
  Users,
  Check,
  CheckCheck,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { triggerLightHaptic, triggerMediumHaptic } from "@/lib/haptics";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import { SpaceService } from "@/lib/space/spaceService";
import { formatDistanceToNowStrict } from "date-fns";
import { useOnlinePresence } from "@/lib/presence";
import { getAllChatDrafts } from "@/lib/chatDraft";
import { SnapWebStage } from "@/components/chat/SnapWebStage";
import { StoryViewer } from "@/components/StoryViewer";
import type { StoryGroup } from "@/components/StoriesBar";
import { typingPresenceService } from "@/lib/chat/typingPresenceService";
import { ChatListSkeleton } from "@/components/ui/flick-skeletons";
import { CallsView } from "@/components/space/CallsView";
import { CALL_MSG_PREFIX, formatCallSnippet, parseCallMessage } from "@/lib/callMessage";
import { isCameraFlickMessage } from "@/lib/chat/messageKind";
import { ChatDeckView } from "@/components/chat/ChatDeckView";
import { getMutedPeerIds, syncMutedPeersFromCloud } from "@/lib/notifications/muteStore";
import {
  DELETED_MESSAGE_PLACEHOLDER,
  fetchDeletedForMeIds,
  isMessageDeletedForEveryone,
} from "@/lib/messageActions";
import { CreateGroupModal } from "@/components/chat/CreateGroupModal";
import { listUserGroups, type GroupRecord } from "@/lib/groupsService";
import { cacheConversations, readCachedConversations } from "@/lib/localDb";
import { InlineChatMusicBar } from "@/components/music/InlineChatMusicBar";
import { formatMusicSharePreview, stripMusicShareToken } from "@/lib/music/musicShare";
import { parseStoryReplySnippet } from "@/lib/storyReply";

type Profile = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  created_at?: string;
};

const INACTIVE_CUTOFF_DAYS = 90;
const INACTIVE_CUTOFF_MS = INACTIVE_CUTOFF_DAYS * 24 * 60 * 60 * 1000;

type ConversationMeta = {
  lastTime: number;
  snippet: string;
  replySnippet?: string | null;
  isMine: boolean;
  unreadCount: number;
  mediaType: string | null;
  isRead: boolean;
  isCallEvent?: boolean;
  isMissedCall?: boolean;
  isCameraFlick?: boolean;
};

type MessageSearchHit = {
  id: string;
  partnerId: string;
  content: string;
  created_at: string;
  sender_id: string;
};

type StoryRow = {
  id: string;
  author_id: string;
  image_url: string;
  media_type: string | null;
  caption: string | null;
  created_at: string;
  expires_at: string;
  author: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
};

export default function MessagesPage() {
  const { user, profile, session } = useAuth();
  const navigate = useNavigate();
  const [people, setPeople] = useState<Profile[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [chatLoadError, setChatLoadError] = useState<string | null>(null);
  const [metaMap, setMetaMap] = useState<Record<string, ConversationMeta>>({});
  const [typingMap, setTypingMap] = useState<Record<string, boolean>>({});
  const typingTimeouts = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [draftsMap, setDraftsMap] = useState<
    Record<string, { text?: string; hasVn?: boolean; vnDuration?: number; updatedAt: number }>
  >(() => getAllChatDrafts());
  const [q, setQ] = useState("");
  const [listMode, setListMode] = useState<"chats" | "calls">("chats");
  const [chatViewStyle, setChatViewStyle] = useState<"list" | "deck">(() => {
    try {
      return localStorage.getItem("flick:chat-view-style") === "deck" ? "deck" : "list";
    } catch {
      return "list";
    }
  });
  const toggleChatViewStyle = (next: "list" | "deck") => {
    void triggerLightHaptic();
    setChatViewStyle(next);
    try {
      localStorage.setItem("flick:chat-view-style", next);
    } catch {}
  };
  const [mutedIds, setMutedIds] = useState<string[]>(() => getMutedPeerIds());
  const mutedSet = useMemo(() => new Set(mutedIds), [mutedIds]);
  const loadingConvRef = useRef(false);
  const convReloadQueuedRef = useRef(false);
  const convDebounceRef = useRef<number | null>(null);
  const { pathname } = useLocation();
  const showList = pathname === "/messages";
  const { isUserOnline, connectionState } = useOnlinePresence();

  // Real stories from Supabase
  const [realStoryGroups, setRealStoryGroups] = useState<StoryGroup[]>([]);
  const [activeStoryGroup, setActiveStoryGroup] = useState<StoryGroup[] | null>(null);
  const [activeStoryIndex, setActiveStoryIndex] = useState(0);

  // Modals state
  const [showAddFriendModal, setShowAddFriendModal] = useState(false);
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [localGroups, setLocalGroups] = useState<GroupRecord[]>([]);
  const [newChatSearch, setNewChatSearch] = useState("");
  const [allDbProfiles, setAllDbProfiles] = useState<Profile[]>([]);

  useEffect(() => {
    const loadGroups = () => {
      void listUserGroups(user?.id).then((items) => setLocalGroups(items));
    };
    loadGroups();
    window.addEventListener("flick:groups-changed", loadGroups);

    if (!user?.id) {
      return () => window.removeEventListener("flick:groups-changed", loadGroups);
    }

    const ch = supabase
      .channel(`flick-groups-inbox:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "group_members", filter: `user_id=eq.${user.id}` },
        () => loadGroups(),
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "group_messages" },
        () => loadGroups(),
      )
      .subscribe();

    return () => {
      window.removeEventListener("flick:groups-changed", loadGroups);
      void supabase.removeChannel(ch);
    };
  }, [user?.id]);

  const storiesContainerRef = useRef<HTMLDivElement | null>(null);

  // Persisted list of deleted thread IDs
  const [deletedIds, setDeletedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("flick:deleted_chat_threads") || "[]");
    } catch {
      return [];
    }
  });

  // Persisted pinned conversation IDs (per user)
  const pinnedStorageKey = user?.id ? `flick:pinned_chats:${user.id}` : "flick:pinned_chats:anon";
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("flick:pinned_chats:anon") || "[]");
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(pinnedStorageKey) || "[]");
      if (Array.isArray(saved)) setPinnedIds(saved);
    } catch {
      setPinnedIds([]);
    }
  }, [pinnedStorageKey]);

  const togglePinThread = (partnerId: string, partnerName: string) => {
    void triggerLightHaptic();
    setPinnedIds((prev) => {
      const isPinned = prev.includes(partnerId);
      const next = isPinned
        ? prev.filter((id) => id !== partnerId)
        : [partnerId, ...prev];
      try {
        localStorage.setItem(pinnedStorageKey, JSON.stringify(next));
      } catch {}
      toast.success(isPinned ? `Unpinned ${partnerName}` : `Pinned ${partnerName} to top`);
      return next;
    });
  };

  // Message content search state
  const [msgHits, setMsgHits] = useState<MessageSearchHit[]>([]);
  const [searchingMsgs, setSearchingMsgs] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (!user || term.length < 2) {
      setMsgHits([]);
      setSearchingMsgs(false);
      return;
    }
    let alive = true;
    setSearchingMsgs(true);
    const t = setTimeout(async () => {
      try {
        const now = new Date().toISOString();
        const { data } = await supabase
          .from("messages")
          .select("id, sender_id, recipient_id, content, created_at")
          .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
          .or(`expires_at.is.null,expires_at.gt.${now}`)
          .ilike("content", `%${term}%`)
          .order("created_at", { ascending: false })
          .limit(20);
        if (!alive) return;
        const hits: MessageSearchHit[] = ((data || []) as {
          id: string;
          sender_id: string;
          recipient_id: string;
          content: string | null;
          created_at: string;
        }[])
          .filter((m) => Boolean(m.content) && !m.content?.startsWith(CALL_MSG_PREFIX))
          .map((m) => {
            const rawText = m.content || "";
            const musicLabel = formatMusicSharePreview(rawText);
            const rest = musicLabel ? stripMusicShareToken(rawText) : "";
            return {
              id: m.id,
              partnerId: m.sender_id === user.id ? m.recipient_id : m.sender_id,
              content: musicLabel ? (rest ? `${musicLabel} · ${rest}` : musicLabel) : rawText,
              created_at: m.created_at,
              sender_id: m.sender_id,
            };
          });
        setMsgHits(hits);
      } catch {
        if (alive) setMsgHits([]);
      } finally {
        if (alive) setSearchingMsgs(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, user?.id]);

  const handleDeleteThread = async (partnerId: string, partnerName: string) => {
    void triggerMediumHaptic();
    setDeletedIds((prev) => {
      const next = Array.from(new Set([...prev, partnerId]));
      try {
        localStorage.setItem("flick:deleted_chat_threads", JSON.stringify(next));
      } catch {}
      return next;
    });

    toast.success(`Chat with ${partnerName} deleted`, {
      action: {
        label: "Undo",
        onClick: () => {
          setDeletedIds((prev) => {
            const next = prev.filter((id) => id !== partnerId);
            try {
              localStorage.setItem("flick:deleted_chat_threads", JSON.stringify(next));
            } catch {}
            return next;
          });
          toast("Chat restored");
        },
      },
    });
  };

  // Load real active stories from Supabase
  const loadStories = async () => {
    try {
      const { data } = await supabase
        .from("stories")
        .select(
          "id, author_id, image_url, media_type, caption, created_at, expires_at, author:profiles!stories_author_id_fkey (id, handle, display_name, avatar_url)"
        )
        .order("created_at", { ascending: true })
        .limit(100);

      const rows = (data ?? []) as unknown as StoryRow[];
      const byAuthor = new Map<string, StoryGroup>();

      rows.forEach((r) => {
        const author = r.author || {
          id: r.author_id,
          handle: "flicker",
          display_name: "Flicker",
          avatar_url: null,
        };
        const g = byAuthor.get(r.author_id) ?? { author, segments: [] };
        g.segments.push({
          id: r.id,
          author_id: r.author_id,
          image_url: r.image_url,
          media_type: r.media_type,
          caption: r.caption,
          created_at: r.created_at,
          expires_at: r.expires_at,
        });
        byAuthor.set(r.author_id, g);
      });

      // Newest stories first
      const groups = [...byAuthor.values()].sort((a, b) => {
        const timeA = new Date(a.segments[a.segments.length - 1]?.created_at || 0).getTime();
        const timeB = new Date(b.segments[b.segments.length - 1]?.created_at || 0).getTime();
        return timeB - timeA;
      });

      setRealStoryGroups(groups);
    } catch (e) {
      console.warn("Failed to load real stories:", e);
    }
  };

  const cacheKey = user?.id ? `flick:chat-list-cache:${user.id}` : null;

  // Hydrate cached conversations immediately from IndexedDB + localStorage so /messages never flashes empty or "Start a chat"
  useEffect(() => {
    if (!cacheKey || !user?.id) return;
    let cancelled = false;
    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          people?: Profile[];
          metaMap?: Record<string, ConversationMeta>;
        };
        if (Array.isArray(parsed.people) && parsed.people.length > 0) {
          setPeople(parsed.people);
          setAllDbProfiles(parsed.people);
          setLoadingChats(false);
        }
        if (parsed.metaMap && typeof parsed.metaMap === "object") {
          setMetaMap(parsed.metaMap);
        }
      }
    } catch {
      /* ignore corrupted cache */
    }
    void readCachedConversations<{ id: string; profile?: Profile; meta?: ConversationMeta; userId?: string }>()
      .then((rows) => {
        if (cancelled || !Array.isArray(rows) || rows.length === 0) return;
        const mine = rows.filter((r) => !r.userId || r.userId === user.id);
        if (mine.length === 0) return;
        const cachedPeople: Profile[] = [];
        const cachedMetas: Record<string, ConversationMeta> = {};
        for (const r of mine) {
          if (r.profile?.id) cachedPeople.push(r.profile);
          if (r.id && r.meta) cachedMetas[r.id] = r.meta;
        }
        if (cachedPeople.length > 0) {
          setPeople((prev) => (prev.length === 0 ? cachedPeople : prev));
          setAllDbProfiles((prev) => (prev.length === 0 ? cachedPeople : prev));
          setLoadingChats(false);
        }
        if (Object.keys(cachedMetas).length > 0) {
          setMetaMap((prev) => (Object.keys(prev).length === 0 ? cachedMetas : { ...cachedMetas, ...prev }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cacheKey, user?.id]);

  // Keep muted peer indicators in sync synchronously with muteStore
  useEffect(() => {
    if (!user?.id) {
      setMutedIds([]);
      return;
    }
    setMutedIds(getMutedPeerIds());
    void syncMutedPeersFromCloud(user.id).then((ids) => setMutedIds(ids));
    const onMuteChange = () => setMutedIds(getMutedPeerIds());
    window.addEventListener("flick:chat-mute-changed", onMuteChange);
    return () => window.removeEventListener("flick:chat-mute-changed", onMuteChange);
  }, [user?.id]);

  // Load contacts and conversations ordered by latest message (serialized + error-safe)
  const loadConversations = async () => {
    if (!user) return;
    if (loadingConvRef.current) {
      convReloadQueuedRef.current = true;
      return;
    }
    loadingConvRef.current = true;
    try {
      // 1. Fetch real profiles, recent messages, and 90-day feed/story activity in parallel
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();
      const cutoffIso = new Date(nowMs - INACTIVE_CUTOFF_MS).toISOString();
      // Query messages with automatic fallback to core columns if optional migration columns are absent
      const fetchMessagesResilient = async () => {
        const full = await supabase
          .from("messages")
          .select("id, sender_id, recipient_id, content, media_type, media_url, created_at, read_at, reply_snippet, deleted_for_everyone_at, edited_at")
          .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
          .or(`expires_at.is.null,expires_at.gt.${now}`)
          .order("created_at", { ascending: false })
          .limit(350);
        if (!full.error) return full;

        // Fallback 1: omit deleted_for_everyone_at / edited_at when migration hasn't been deployed yet
        const mid = await supabase
          .from("messages")
          .select("id, sender_id, recipient_id, content, media_type, media_url, created_at, read_at, reply_snippet")
          .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
          .or(`expires_at.is.null,expires_at.gt.${now}`)
          .order("created_at", { ascending: false })
          .limit(350);
        if (!mid.error) return mid;

        // Fallback 2: guaranteed minimal core columns (no expires_at / reply_snippet filter)
        return await supabase
          .from("messages")
          .select("id, sender_id, recipient_id, content, media_type, media_url, created_at, read_at")
          .or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`)
          .order("created_at", { ascending: false })
          .limit(350);
      };

      const [profilesRes, messagesRes, recentPostsRes, recentStoriesRes, deletedForMeIds] =
        await Promise.all([
          supabase
            .from("profiles")
            .select("id, handle, display_name, avatar_url, created_at")
            .neq("id", user.id)
            .limit(200),
          fetchMessagesResilient(),
          supabase
            .from("posts")
            .select("author_id, created_at")
            .gte("created_at", cutoffIso)
            .limit(500),
          supabase
            .from("stories")
            .select("author_id, created_at")
            .gte("created_at", cutoffIso)
            .limit(300),
          fetchDeletedForMeIds(user.id),
        ]);

      // Never wipe already-loaded conversations on a transient network error
      if (profilesRes.error || !profilesRes.data) {
        setChatLoadError(
          profilesRes.error?.message || "Could not load your conversations right now."
        );
        return;
      }
      if (profilesRes.data.length === 0) {
        const { data: authCheck } = await supabase.auth.getSession();
        if (!authCheck?.session?.access_token) {
          setChatLoadError("Reconnect your account to load conversations.");
          return;
        }
      }
      setChatLoadError(null);

      const rawProfiles = [...(profilesRes.data as Profile[])];
      const messages = messagesRes.error ? null : messagesRes.data;

      // Track every user who showed real activity in the last 90 days
      const activeUserIds = new Set<string>();
      const cutoffMs = nowMs - INACTIVE_CUTOFF_MS;

      if (messages && messages.length > 0) {
        for (const m of messages as { sender_id: string; recipient_id: string; created_at: string }[]) {
          const ts = new Date(m.created_at).getTime();
          if (ts >= cutoffMs) {
            const partnerId = m.sender_id === user.id ? m.recipient_id : m.sender_id;
            activeUserIds.add(partnerId);
          }
        }

        const peerIds = Array.from(
          new Set(
            messages.map((m: { sender_id: string; recipient_id: string }) =>
              m.sender_id === user.id ? m.recipient_id : m.sender_id
            )
          )
        );
        const missingIds = peerIds.filter((id) => !rawProfiles.some((p) => p.id === id));
        if (missingIds.length > 0) {
          const { data: missingProfiles } = await supabase
            .from("profiles")
            .select("id, handle, display_name, avatar_url, created_at")
            .in("id", missingIds);
          if (missingProfiles) {
            rawProfiles.push(...(missingProfiles as Profile[]));
          }
        }
      }

      if (!recentPostsRes.error && recentPostsRes.data) {
        for (const p of recentPostsRes.data as { author_id: string }[]) {
          if (p.author_id) activeUserIds.add(p.author_id);
        }
      }
      if (!recentStoriesRes.error && recentStoriesRes.data) {
        for (const s of recentStoriesRes.data as { author_id: string }[]) {
          if (s.author_id) activeUserIds.add(s.author_id);
        }
      }

      // Exclude users inactive for >90 days (3 months) unless they joined recently or are active right now
      const profileList = rawProfiles.filter((p) => {
        if (activeUserIds.has(p.id)) return true;
        if (isUserOnline(p.id)) return true;
        if (p.created_at && new Date(p.created_at).getTime() >= cutoffMs) return true;
        return false;
      });

      setAllDbProfiles(profileList);
      setPeople(profileList);

      // Build latest message metadata per conversation partner (only replace when messages query succeeded)
      let nextMetas: Record<string, ConversationMeta> | null = null;
      if (messages) {
        const metas: Record<string, ConversationMeta> = {};
        for (const m of messages as {
          id: string;
          sender_id: string;
          recipient_id: string;
          content: string | null;
          media_type: string | null;
          media_url: string | null;
          created_at: string;
          read_at: string | null;
          reply_snippet?: string | null;
          deleted_for_everyone_at?: string | null;
          edited_at?: string | null;
        }[]) {
          // Skip messages the current user deleted for themselves
          if (deletedForMeIds.has(m.id)) continue;

          const partnerId = m.sender_id === user.id ? m.recipient_id : m.sender_id;
          const msgTime = new Date(m.created_at).getTime();
          const isMine = m.sender_id === user.id;
          const deletedForAll = isMessageDeletedForEveryone(m);
          const isUnread = !isMine && !m.read_at && !deletedForAll;
          const isCamFlick = !deletedForAll && isCameraFlickMessage(m);

          if (!metas[partnerId]) {
            const callEvt = deletedForAll ? null : parseCallMessage(m.content);
            const musicLabel = deletedForAll || callEvt ? null : formatMusicSharePreview(m.content);
            const musicRest = musicLabel ? stripMusicShareToken(m.content) : "";
            let snippet = deletedForAll
              ? DELETED_MESSAGE_PLACEHOLDER
              : callEvt
                ? formatCallSnippet(callEvt, user.id)
                : musicLabel
                  ? musicRest
                    ? `${musicLabel} · ${musicRest}`
                    : musicLabel
                  : m.content || "";
            const isCallEvent = Boolean(callEvt);
            const isMissedCall = Boolean(
              callEvt &&
                (callEvt.status === "missed" || callEvt.status === "cancelled") &&
                callEvt.callerId !== user.id
            );
            if (!isCallEvent && !deletedForAll && !musicLabel) {
              if (isCamFlick) {
                snippet = m.media_type === "video" ? "New Flick video" : "New Flick";
              } else if (m.media_type === "fashion_look") {
                snippet = "Fashion look";
              } else if (!snippet) {
                if (m.media_type === "audio") snippet = "Voice note";
                else if (m.media_type === "image") snippet = "Photo";
                else if (m.media_type === "video") snippet = "Video";
                else snippet = "New Chat";
              }
            }
            const rawReply = isCallEvent || deletedForAll ? null : m.reply_snippet || null;
            const parsedStoryReply = rawReply ? parseStoryReplySnippet(rawReply) : null;
            const replyMusicLabel = rawReply ? formatMusicSharePreview(rawReply) : null;
            const cleanReplySnippet = parsedStoryReply
              ? "Replied to your story"
              : replyMusicLabel
                ? replyMusicLabel
                : rawReply;
            metas[partnerId] = {
              lastTime: msgTime,
              snippet,
              replySnippet: cleanReplySnippet,
              isMine,
              unreadCount: isUnread ? 1 : 0,
              mediaType: m.media_type || null,
              isRead: Boolean(m.read_at),
              isCallEvent,
              isMissedCall,
              isCameraFlick: isCamFlick,
            };
          } else {
            if (msgTime > metas[partnerId].lastTime) {
              metas[partnerId].lastTime = msgTime;
            }
            if (isUnread) {
              metas[partnerId].unreadCount += 1;
            }
          }
        }
        nextMetas = metas;
        setMetaMap(metas);
      }

      if (cacheKey && profileList.length > 0) {
        const mergedMetas = nextMetas ?? metaMap;
        try {
          localStorage.setItem(
            cacheKey,
            JSON.stringify({
              people: profileList.slice(0, 120),
              metaMap: mergedMetas,
            })
          );
        } catch {
          /* ignore quota */
        }
        // Mirror into IndexedDB for reliable offline-first cold starts on APK/EXE/Web
        void cacheConversations(
          profileList.slice(0, 150).map((prof) => ({
            id: prof.id,
            userId: user.id,
            profile: prof,
            meta: mergedMetas[prof.id] ?? undefined,
          })),
        ).catch(() => {});
      }
    } finally {
      loadingConvRef.current = false;
      setLoadingChats(false);
      if (convReloadQueuedRef.current) {
        convReloadQueuedRef.current = false;
        void loadConversations();
      }
    }
  };

  const scheduleLoadConversations = (delayMs = 350) => {
    if (convDebounceRef.current) {
      window.clearTimeout(convDebounceRef.current);
    }
    convDebounceRef.current = window.setTimeout(() => {
      convDebounceRef.current = null;
      void loadConversations();
    }, delayMs);
  };

  useEffect(() => {
    if (user) {
      typingPresenceService.setUser(user, profile);
    }
    void loadConversations();
    void loadStories();

    const onDmUpdate = () => {
      scheduleLoadConversations(350);
    };

    const handleTypingEvent = (senderId?: string, convId?: string, isTyping?: boolean) => {
      let targetId = senderId;
      if ((!targetId || targetId === user?.id) && convId && user) {
        const parts = convId.split(":");
        targetId = parts.find((id) => id !== user.id) || targetId;
      }
      if (targetId && targetId !== user?.id) {
        if (typingTimeouts.current[targetId]) {
          clearTimeout(typingTimeouts.current[targetId]);
          delete typingTimeouts.current[targetId];
        }
        if (isTyping === false) {
          typingTimeouts.current[targetId] = setTimeout(() => {
            setTypingMap((prev) => ({ ...prev, [targetId!]: false }));
            delete typingTimeouts.current[targetId!];
          }, 200);
        } else {
          setTypingMap((prev) => ({ ...prev, [targetId!]: true }));
        }
      }
    };

    const onTypingUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ conversationId?: string; senderId?: string; isTyping?: boolean }>).detail;
      handleTypingEvent(detail?.senderId, detail?.conversationId, detail?.isTyping);
    };

    const unsubGlobalTyping = typingPresenceService.subscribeToGlobalTyping(({ conversationId, senderId, isTyping }) => {
      handleTypingEvent(senderId, conversationId, isTyping);
    });

    const refreshDrafts = () => {
      setDraftsMap(getAllChatDrafts());
    };

    const onWake = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        scheduleLoadConversations(250);
      }
    };

    window.addEventListener("flick:dm-unread-updated", onDmUpdate);
    window.addEventListener("flick:new-message-received", onDmUpdate);
    window.addEventListener("flick:message-edited", onDmUpdate);
    window.addEventListener("flick:message-deleted-everyone", onDmUpdate);
    window.addEventListener("flick:message-deleted-me", onDmUpdate);
    window.addEventListener("flick:dm-typing-update", onTypingUpdate);
    window.addEventListener("flick:chat-draft-updated", refreshDrafts);
    window.addEventListener("storage", refreshDrafts);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);

    // Relaxed background sync (25s, only while tab is visible)
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void loadConversations();
      refreshDrafts();
    }, 25_000);

    const onSpaceLiveUpdate = () => {
      setDraftsMap(getAllChatDrafts());
    };

    window.addEventListener("flick:space-live-updated", onSpaceLiveUpdate);
    window.addEventListener("flick:space-rooms-updated", onSpaceLiveUpdate);
    window.addEventListener("flick:auth-ready", onWake);

    return () => {
      unsubGlobalTyping();
      if (convDebounceRef.current) {
        window.clearTimeout(convDebounceRef.current);
        convDebounceRef.current = null;
      }
      Object.values(typingTimeouts.current).forEach((t) => clearTimeout(t));
      typingTimeouts.current = {};
      window.removeEventListener("flick:dm-unread-updated", onDmUpdate);
      window.removeEventListener("flick:new-message-received", onDmUpdate);
      window.removeEventListener("flick:message-edited", onDmUpdate);
      window.removeEventListener("flick:message-deleted-everyone", onDmUpdate);
      window.removeEventListener("flick:message-deleted-me", onDmUpdate);
      window.removeEventListener("flick:dm-typing-update", onTypingUpdate);
      window.removeEventListener("flick:chat-draft-updated", refreshDrafts);
      window.removeEventListener("flick:space-live-updated", onSpaceLiveUpdate);
      window.removeEventListener("flick:space-rooms-updated", onSpaceLiveUpdate);
      window.removeEventListener("flick:auth-ready", onWake);
      window.removeEventListener("storage", refreshDrafts);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      clearInterval(interval);
    };
  }, [user?.id, session?.access_token]);

  const sortedPeople = useMemo(() => {
    return [...people].sort((a, b) => {
      const pinnedA = pinnedIds.includes(a.id);
      const pinnedB = pinnedIds.includes(b.id);
      if (pinnedA && !pinnedB) return -1;
      if (pinnedB && !pinnedA) return 1;

      const metaA = metaMap[a.id];
      const metaB = metaMap[b.id];

      const unreadA = metaA?.unreadCount || 0;
      const unreadB = metaB?.unreadCount || 0;

      if (unreadA > 0 && unreadB > 0) {
        return (metaB?.lastTime || 0) - (metaA?.lastTime || 0);
      }
      if (unreadA > 0 && unreadB === 0) return -1;
      if (unreadB > 0 && unreadA === 0) return 1;

      const draftA = draftsMap[a.id];
      const draftB = draftsMap[b.id];
      const hasDraftA = Boolean(draftA && (draftA.text || draftA.hasVn));
      const hasDraftB = Boolean(draftB && (draftB.text || draftB.hasVn));

      if (hasDraftA && !hasDraftB) return -1;
      if (hasDraftB && !hasDraftA) return 1;

      const timeA = metaA?.lastTime || 0;
      const timeB = metaB?.lastTime || 0;
      if (timeA !== timeB) {
        return timeB - timeA;
      }

      return a.display_name.localeCompare(b.display_name);
    });
  }, [people, metaMap, draftsMap, pinnedIds]);

  const filtered = sortedPeople
    .filter((p) => !deletedIds.includes(p.id))
    .filter(
      (p) =>
        !q.trim() ||
        p.handle.toLowerCase().includes(q.toLowerCase()) ||
        p.display_name.toLowerCase().includes(q.toLowerCase())
    );

  const scrollStoriesRight = () => {
    if (storiesContainerRef.current) {
      storiesContainerRef.current.scrollBy({ left: 160, behavior: "smooth" });
    }
  };

  return (
    <div className="grid lg:grid-cols-[380px_minmax(0,1fr)] grid-rows-[1fr] h-full flex-1 min-h-0 min-w-0 overflow-hidden bg-background">
      {/* Left Column: Direct Messages & Real Flickers */}
      <aside
        className={`${
          showList ? "block" : "hidden lg:block"
        } border-r border-border bg-background pb-28 lg:pb-0 overflow-y-auto min-w-0 min-h-0 flex flex-col`}
      >
        {/* Header with Flick Branding & Actions */}
        <header className="sticky top-0 bg-background/95 backdrop-blur-xl border-b border-border p-3.5 space-y-3 z-20">
          <div className="flex items-center justify-between">
            {/* User Profile Avatar Link */}
            <Link
              to="/profile"
              className="relative rounded-full ring-2 ring-snap/60 p-0.5 hover:opacity-90 transition shrink-0"
              title="My Profile"
            >
              <Avatar
                url={profile?.avatar_url || null}
                name={profile?.display_name || "Me"}
                size={40}
              />
              <span
                className={`absolute bottom-0 right-0 w-3 h-3 rounded-full ring-2 ring-background ${
                  connectionState === "online"
                    ? "bg-emerald-400"
                    : connectionState === "reconnecting"
                    ? "bg-amber-400 animate-pulse"
                    : "bg-rose-500"
                }`}
                title={
                  connectionState === "online"
                    ? "Online"
                    : connectionState === "reconnecting"
                    ? "Connecting…"
                    : "Offline"
                }
              />
            </Link>

            {/* Flick Brand Logo & Real-time Status in Center */}
            <div className="flex flex-col items-center justify-center leading-none">
              <div className="flex items-center justify-center gap-1.5 font-display text-2xl font-bold tracking-tight text-foreground">
                <span>flick</span>
                <span className="w-2 h-2 rounded-full bg-snap inline-block" />
              </div>
              <span
                className={`text-[11px] font-medium mt-0.5 flex items-center gap-1 ${
                  connectionState === "online"
                    ? "text-emerald-400"
                    : connectionState === "reconnecting"
                    ? "text-amber-400"
                    : "text-rose-400"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    connectionState === "online"
                      ? "bg-emerald-400"
                      : connectionState === "reconnecting"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-rose-400"
                  }`}
                />
                {connectionState === "online"
                  ? "Online"
                  : connectionState === "reconnecting"
                  ? "Connecting…"
                  : "Offline"}
              </span>
            </div>

            {/* Right Action Icons: Create Group, Add Friends & New Chat */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroupModal(true)}
                className="relative p-2.5 rounded-full bg-secondary/80 hover:bg-secondary text-foreground hover:text-snap transition cursor-pointer"
                title="Create Group"
                aria-label="Create Group"
              >
                <Users className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => setShowAddFriendModal(true)}
                className="relative p-2.5 rounded-full bg-secondary/80 hover:bg-secondary text-foreground hover:text-snap transition cursor-pointer"
                title="Add Friends"
              >
                <UserPlus className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => setShowNewChatModal(true)}
                className="p-2.5 rounded-full bg-secondary/80 hover:bg-secondary text-foreground hover:text-snap transition cursor-pointer"
                title="New Chat"
              >
                <Edit className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Search Bar (People & Message Content) */}
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search people or messages…"
              className="w-full bg-secondary/75 rounded-full pl-10 pr-9 py-2.5 text-[15px] focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-muted-foreground text-foreground"
            />
            {q && (
              <button
                type="button"
                onClick={() => setQ("")}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {/* Chats / Calls Switcher + List/Deck Style Toggle */}
          <div className="flex items-center gap-2">
            <div className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-xl bg-secondary/70 border border-border/60">
              <button
                type="button"
                onClick={() => setListMode("chats")}
                className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  listMode === "chats"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chats</span>
              </button>
              <button
                type="button"
                onClick={() => setListMode("calls")}
                className={`py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  listMode === "calls"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Calls</span>
              </button>
            </div>

            {listMode === "chats" && (
              <div
                className="flex items-center gap-0.5 p-1 rounded-xl bg-secondary/70 border border-border/60 shrink-0"
                title="Switch chat layout style"
              >
                <button
                  type="button"
                  onClick={() => toggleChatViewStyle("list")}
                  aria-label="Classic list view"
                  title="Classic List"
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    chatViewStyle === "list"
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <LayoutList className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleChatViewStyle("deck")}
                  aria-label="Stacked deck view"
                  title="Stacked Deck (Style 2)"
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    chatViewStyle === "deck"
                      ? "bg-snap text-snap-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Inline Flick Music Bar directly below Messages header when inbox is active (non-overlaying) */}
        {pathname === "/messages" && <InlineChatMusicBar />}

        {listMode === "calls" ? (
          <div className="flex-1 min-h-0 overflow-y-auto">
            <CallsView compact />
          </div>
        ) : (
        <>

        {/* Groups Strip — tap any group to enter the group chat */}
        {localGroups.length > 0 && (
          <div className="px-3 py-2 border-b border-border bg-secondary/20 flex items-center gap-2 overflow-x-auto no-scrollbar">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground shrink-0">
              Groups
            </span>
            {localGroups.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => {
                  void triggerLightHaptic();
                  navigate(`/messages/group/${g.id}`);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-card border border-border hover:border-snap/50 text-xs font-semibold text-foreground shrink-0 transition cursor-pointer"
              >
                {g.avatarUrl ? (
                  <img src={g.avatarUrl} alt={g.name} className="w-4 h-4 rounded-full object-cover shrink-0" />
                ) : (
                  <span>{g.avatarEmoji || "🔥"}</span>
                )}
                <span className="truncate max-w-[120px]">{g.name}</span>
                {g.unreadCount && g.unreadCount > 0 ? (
                  <span className="px-1.5 min-w-[16px] h-4 rounded-full bg-snap text-black text-[10px] font-bold grid place-items-center">
                    {g.unreadCount! > 99 ? "99+" : g.unreadCount}
                  </span>
                ) : (
                  <span className="text-[10px] text-muted-foreground">{g.memberIds.length}</span>
                )}
                <ChevronRight className="w-3 h-3 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}

        {/* Real Stories Horizontal Tray */}
        <div className="relative px-3 py-2.5 border-b border-border bg-background">
          <div
            ref={storiesContainerRef}
            className="flex items-center gap-3 overflow-x-auto no-scrollbar scroll-smooth pr-6"
          >
            {/* Create Story Button */}
            <Link
              to="/stories/new"
              className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer"
              title="Post a new Flick story"
            >
              <div className="w-14 h-14 rounded-full border-2 border-dashed border-snap/60 group-hover:border-snap bg-snap/10 grid place-items-center transition-all">
                <Plus className="w-6 h-6 text-snap" />
              </div>
              <span className="text-[12px] font-semibold text-foreground group-hover:text-snap truncate max-w-[64px] text-center">
                Add Story
              </span>
            </Link>

            {/* Real Stories Loaded from Supabase */}
            {realStoryGroups.length > 0 ? (
              realStoryGroups.map((group, idx) => (
                <button
                  key={group.author.id}
                  type="button"
                  onClick={() => {
                    void triggerLightHaptic();
                    setActiveStoryGroup(realStoryGroups);
                    setActiveStoryIndex(idx);
                  }}
                  className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer"
                >
                  <div className="p-[2.5px] rounded-full bg-gradient-to-tr from-snap via-emerald-400 to-sky-400 group-hover:scale-105 transition-transform shadow-sm">
                    <div className="p-0.5 rounded-full bg-background">
                      <Avatar
                        url={group.author.avatar_url}
                        name={group.author.display_name}
                        size={52}
                      />
                    </div>
                  </div>
                  <span className="text-[12px] font-medium text-muted-foreground group-hover:text-foreground truncate max-w-[64px] text-center">
                    {group.author.display_name.split(" ")[0]}
                  </span>
                </button>
              ))
            ) : (
              <div className="flex items-center text-[13px] text-muted-foreground pl-1 py-1">
                <span>No active stories · Tap + to post!</span>
              </div>
            )}
          </div>

          {realStoryGroups.length > 3 && (
            <button
              type="button"
              onClick={scrollStoriesRight}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-secondary/80 hover:bg-secondary text-foreground border border-border grid place-items-center transition shadow-md cursor-pointer z-10"
              title="Next stories"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Matching Messages Section (when searching >= 2 chars) */}
        {q.trim().length >= 2 && (searchingMsgs || msgHits.length > 0) && (
          <div className="border-b border-border bg-secondary/20">
            <div className="px-3.5 py-2 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              <span>Messages</span>
              <span>{searchingMsgs ? "Searching…" : `${msgHits.length} found`}</span>
            </div>
            {!searchingMsgs && (
              <div className="divide-y divide-border/40 max-h-56 overflow-y-auto">
                {msgHits.map((hit) => {
                  const partner = people.find((p) => p.id === hit.partnerId);
                  if (!partner) return null;
                  return (
                    <Link
                      key={hit.id}
                      to={`/messages/${partner.id}?msg=${encodeURIComponent(hit.id)}`}
                      className="flex items-start gap-2.5 px-3.5 py-2.5 hover:bg-secondary/50 transition"
                    >
                      <Avatar url={partner.avatar_url} name={partner.display_name} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-foreground truncate">
                            {partner.display_name}
                          </span>
                          <span className="text-[10px] text-muted-foreground shrink-0">
                            {formatDistanceToNowStrict(new Date(hit.created_at), { addSuffix: false })}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5">
                          {hit.sender_id === user?.id ? "You: " : ""}
                          {hit.content}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Real Conversation List / Stacked Deck from Supabase */}
        {chatViewStyle === "deck" ? (
          loadingChats && filtered.length === 0 ? (
            <ChatListSkeleton count={4} />
          ) : filtered.length > 0 ? (
            <ChatDeckView
              people={filtered}
              metaMap={metaMap}
              draftsMap={draftsMap}
              pinnedIds={pinnedIds}
              mutedSet={mutedSet}
              getIsTyping={(id) => {
                const cId = user ? [user.id, id].sort().join(":") : "";
                return (
                  Boolean(typingMap[id]) ||
                  (cId ? typingPresenceService.getActiveTypers(cId).some((t) => t.sender_id === id) : false)
                );
              }}
              getIsOnline={(id) => isUserOnline(id)}
              getIsLive={(id) => SpaceService.isUserLive(id)}
              getLiveTitle={(id) => SpaceService.getUserLiveSession(id)?.title}
              getRoomTitle={(id) => SpaceService.getUserAudioRoom(id)?.title}
              onOpenChat={(peerId) => {
                setMetaMap((prev) => {
                  if (!prev[peerId]) return prev;
                  return { ...prev, [peerId]: { ...prev[peerId], unreadCount: 0 } };
                });
                navigate(`/messages/${peerId}`);
              }}
              onQuickCamera={(peerId) => {
                navigate(`/messages/${peerId}`);
              }}
              onTogglePin={togglePinThread}
              onDeleteThread={handleDeleteThread}
            />
          ) : (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-secondary/80 text-snap mx-auto grid place-items-center">
                <Layers className="w-6 h-6" />
              </div>
              <div className="font-bold text-sm text-foreground">
                {chatLoadError ? "Couldn't load conversations" : "No conversations yet"}
              </div>
              <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                {chatLoadError || "Start a direct chat with any registered flicker!"}
              </p>
              <div className="flex items-center justify-center gap-2">
                {chatLoadError ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void loadConversations()}
                      className="px-4 py-2 rounded-full bg-snap text-snap-foreground font-bold text-xs hover:opacity-90 transition cursor-pointer"
                    >
                      Retry
                    </button>
                    <Link
                      to="/auth?reason=expired"
                      className="px-4 py-2 rounded-full bg-secondary border border-border text-foreground font-bold text-xs hover:bg-secondary/80 transition"
                    >
                      Sign in again
                    </Link>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowNewChatModal(true)}
                    className="px-4 py-2 rounded-full bg-primary text-primary-foreground font-bold text-xs hover:opacity-90 transition cursor-pointer"
                  >
                    Start New Chat
                  </button>
                )}
              </div>
            </div>
          )
        ) : (
        <ul className="divide-y divide-border/40 overflow-y-auto flex-1">
          {localGroups
            .filter((g) => !q.trim() || g.name.toLowerCase().includes(q.trim().toLowerCase()))
            .map((g) => {
              const hasUnread = Boolean(g.unreadCount && g.unreadCount > 0);
              const ts = g.lastMessageAt || g.updatedAt || g.createdAt;
              return (
                <li key={`group-row-${g.id}`}>
                  <button
                    type="button"
                    onClick={() => {
                      void triggerLightHaptic();
                      navigate(`/messages/group/${g.id}`);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 hover:bg-secondary/50 transition text-left cursor-pointer"
                  >
                    {g.avatarUrl ? (
                      <img
                        src={g.avatarUrl}
                        alt={g.name}
                        className="w-12 h-12 rounded-full object-cover shrink-0 border border-border/60"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-snap/15 border border-snap/35 grid place-items-center text-xl shrink-0">
                        {g.avatarEmoji || "🔥"}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-sm text-foreground truncate">{g.name}</span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-secondary text-muted-foreground shrink-0">
                            {g.memberIds.length}
                          </span>
                        </div>
                        {ts && (
                          <span className={`text-[11px] shrink-0 ${hasUnread ? "text-snap font-bold" : "text-muted-foreground"}`}>
                            {formatDistanceToNowStrict(new Date(ts), { addSuffix: false })}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className={`text-xs truncate ${hasUnread ? "text-foreground font-semibold" : "text-muted-foreground"}`}>
                          {(() => {
                            if (!g.lastMessageText) {
                              return `${g.memberIds.length} member${g.memberIds.length === 1 ? "" : "s"} · Tap to open chat`;
                            }
                            const musicPreview = formatMusicSharePreview(g.lastMessageText);
                            const rest = musicPreview ? stripMusicShareToken(g.lastMessageText) : "";
                            const formattedText = musicPreview
                              ? rest
                                ? `${musicPreview} · ${rest}`
                                : musicPreview
                              : g.lastMessageText;
                            return g.lastMessageSender
                              ? `${g.lastMessageSender}: ${formattedText}`
                              : formattedText;
                          })()}
                        </p>
                        {hasUnread && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-snap text-black text-[10px] font-bold grid place-items-center shrink-0">
                            {g.unreadCount! > 99 ? "99+" : g.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          <AnimatePresence initial={false}>
            {loadingChats && filtered.length === 0 && localGroups.length === 0 ? (
              <ChatListSkeleton count={6} />
            ) : filtered.length > 0 ? (
              filtered.map((p) => {
                const meta = metaMap[p.id];
                const isPinned = pinnedIds.includes(p.id);
                const isMuted = mutedSet.has(p.id);
                const hasUnread = Boolean(meta?.unreadCount && meta.unreadCount > 0);
                const convId = user ? [user.id, p.id].sort().join(":") : "";
                const isTyping =
                  Boolean(typingMap[p.id]) ||
                  (convId ? typingPresenceService.getActiveTypers(convId).some((t) => t.sender_id === p.id) : false);
                const isLive = SpaceService.isUserLive(p.id);
                const liveSession = SpaceService.getUserLiveSession(p.id);
                const userRoom = SpaceService.getUserAudioRoom(p.id);
                const isOnline = isUserOnline(p.id);

                const renderStatus = () => {
                  if (isLive && liveSession) {
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-rose-500 font-bold truncate">
                        <Radio className="w-3.5 h-3.5 animate-pulse shrink-0" />
                        <span className="truncate">LIVE NOW: {liveSession.title}</span>
                      </div>
                    );
                  }

                  if (userRoom) {
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-purple-400 font-bold truncate">
                        <Mic className="w-3.5 h-3.5 shrink-0 text-[#C5E863]" />
                        <span className="truncate">In Room: {userRoom.title}</span>
                      </div>
                    );
                  }

                  if (isTyping) {
                    return (
                      <div
                        className="flex items-center text-xs font-semibold text-snap gap-1.5 animate-in fade-in duration-150"
                        role="status"
                        aria-live="polite"
                      >
                        <span className="flex gap-0.5 items-center shrink-0">
                          <span
                            className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.2s]"
                            style={{ animationDelay: "0ms" }}
                          />
                          <span
                            className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.2s]"
                            style={{ animationDelay: "200ms" }}
                          />
                          <span
                            className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.2s]"
                            style={{ animationDelay: "400ms" }}
                          />
                        </span>
                        <span className="tracking-tight">typing…</span>
                      </div>
                    );
                  }

                  const draft = draftsMap[p.id];
                  if (draft && (draft.text || draft.hasVn)) {
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-amber-400 font-semibold truncate">
                        <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                        <span className="truncate">
                          {draft.hasVn ? "Draft: Voice note" : `Draft: ${draft.text}`}
                        </span>
                      </div>
                    );
                  }

                  if (hasUnread) {
                    const isCamFlick = Boolean(meta?.isCameraFlick);
                    return isCamFlick ? (
                      <div className="flex items-center gap-1.5 text-xs text-snap font-bold truncate">
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">New Flick</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs text-sky-400 font-bold truncate">
                        <MessageSquare className="w-3.5 h-3.5 fill-sky-400/20 shrink-0" />
                        <span className="truncate">New Chat</span>
                      </div>
                    );
                  }

                  if (meta?.isCallEvent) {
                    return (
                      <div
                        className={`flex items-center gap-1.5 text-xs truncate ${
                          meta.isMissedCall ? "text-rose-500 font-semibold" : "text-muted-foreground"
                        }`}
                      >
                        {meta.isMissedCall ? (
                          <PhoneMissed className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Phone className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{meta.snippet}</span>
                      </div>
                    );
                  }

                  if (meta?.isMine) {
                    const isOpened = Boolean(meta.isRead);
                    const safeSnippet = formatMusicSharePreview(meta.snippet) || meta.snippet;
                    return (
                      <div className="flex items-center gap-1.5 text-xs font-semibold truncate text-emerald-500">
                        {isOpened ? (
                          <CheckCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 stroke-[2.4]" />
                        ) : meta.isCameraFlick ? (
                          <Camera className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 stroke-[2.4]" />
                        )}
                        <span className="truncate">{isOpened ? "Opened" : "Delivered"}</span>
                        {safeSnippet && !meta.isCameraFlick && (
                          <span className="truncate font-normal text-muted-foreground">· {safeSnippet}</span>
                        )}
                      </div>
                    );
                  }

                  if (meta && !meta.isMine && meta.isRead) {
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
                        <MessageSquare className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span className="truncate">Received</span>
                      </div>
                    );
                  }

                  if (meta?.replySnippet) {
                    const safeReply = formatMusicSharePreview(meta.replySnippet) || (parseStoryReplySnippet(meta.replySnippet) ? "Replied to your story" : meta.replySnippet);
                    const safeSnippet = formatMusicSharePreview(meta.snippet) || meta.snippet;
                    return (
                      <div className="flex items-center gap-1 text-xs text-muted-foreground truncate">
                        <Reply className="w-3 h-3 text-snap shrink-0" />
                        <span className="truncate italic">{safeReply}</span>
                        {safeSnippet && (
                          <span className="truncate text-foreground/80 not-italic">· {safeSnippet}</span>
                        )}
                      </div>
                    );
                  }

                  if (meta?.snippet) {
                    const safeSnippet = formatMusicSharePreview(meta.snippet) || meta.snippet;
                    return (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground truncate">
                        <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/60 shrink-0" />
                        <span className="truncate">{safeSnippet}</span>
                      </div>
                    );
                  }

                  return (
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground/75 truncate">
                      <span>{isOnline ? "Active" : "Start a chat"}</span>
                    </div>
                  );
                };

                return (
                  <motion.li
                    key={p.id}
                    layout
                    initial={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="relative overflow-hidden group select-none bg-background"
                  >
                    {/* Swipe Delete Action */}
                    <div className="absolute inset-y-0 right-0 z-0 w-24 bg-rose-600 flex items-center justify-center">
                      <button
                        type="button"
                        onClick={() => handleDeleteThread(p.id, p.display_name)}
                        className="w-full h-full flex items-center justify-center gap-1 text-white font-bold text-xs hover:bg-rose-700 transition"
                        title="Delete chat"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>

                    {/* Chat Item Foreground (always 100% opaque to prevent Delete button bleed-through) */}
                    <motion.div
                      drag="x"
                      dragConstraints={{ left: -96, right: 0 }}
                      dragElastic={0.1}
                      onDragEnd={(_e, info) => {
                        if (info.offset.x < -60 || info.velocity.x < -250) {
                          void handleDeleteThread(p.id, p.display_name);
                        }
                      }}
                      className="relative z-10 bg-background"
                    >
                      <div
                        className={`flex items-center gap-3.5 px-4 py-3.5 hover:bg-secondary/40 transition cursor-pointer ${
                          hasUnread ? "bg-snap/5" : ""
                        }`}
                      >
                      <Link
                        to={`/messages/${p.id}`}
                        className="relative shrink-0"
                        onClick={() => {
                          setMetaMap((prev) => {
                            if (!prev[p.id]) return prev;
                            return { ...prev, [p.id]: { ...prev[p.id], unreadCount: 0 } };
                          });
                        }}
                      >
                        <div className={isLive ? "rounded-full p-0.5 bg-gradient-to-tr from-rose-500 to-amber-500 animate-pulse" : userRoom ? "rounded-full p-0.5 bg-gradient-to-tr from-purple-500 to-[#C5E863]" : ""}>
                          <Avatar
                            url={p.avatar_url}
                            name={p.display_name}
                            size={52}
                            ring={isTyping}
                          />
                        </div>
                        {isLive ? (
                          <span className="absolute -top-1 -right-1 bg-rose-600 text-white font-extrabold text-[9px] px-1.5 py-0.5 rounded-full uppercase shadow-xs flex items-center gap-0.5 border border-white/20">
                            <Radio className="w-2.5 h-2.5 animate-pulse" />
                            LIVE
                          </span>
                        ) : userRoom ? (
                          <span className="absolute -top-1 -right-1 bg-purple-600 text-white font-bold text-[9px] px-1.5 py-0.5 rounded-full uppercase shadow-xs flex items-center gap-0.5 border border-white/20">
                            <Mic className="w-2.5 h-2.5 text-[#C5E863]" />
                            ROOM
                          </span>
                        ) : isOnline ? (
                          <span className="absolute bottom-0.5 right-0.5 w-3 h-3 rounded-full bg-emerald-400 ring-2 ring-background" />
                        ) : null}
                      </Link>

                      <Link
                        to={`/messages/${p.id}`}
                        className="min-w-0 flex-1"
                        onClick={() => {
                          setMetaMap((prev) => {
                            if (!prev[p.id]) return prev;
                            return { ...prev, [p.id]: { ...prev[p.id], unreadCount: 0 } };
                          });
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 truncate">
                            <span
                              className={`text-[16px] leading-tight truncate ${
                                hasUnread ? "font-bold text-foreground" : "font-semibold text-foreground/95"
                              }`}
                            >
                              {p.display_name}
                            </span>
                            {isMuted && (
                              <span title="Muted" className="text-muted-foreground shrink-0">
                                <BellOff className="w-3.5 h-3.5" />
                              </span>
                            )}
                            {isLive && (
                              <span className="text-[10px] bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 shrink-0">
                                <Radio className="w-2.5 h-2.5 animate-pulse" />
                                Live
                              </span>
                            )}
                            {userRoom && (
                              <span className="text-[10px] bg-purple-500/20 text-purple-400 border border-purple-500/30 font-bold px-1.5 py-0.5 rounded-full flex items-center gap-1 shrink-0">
                                <Mic className="w-2.5 h-2.5 text-[#C5E863]" />
                                Room
                              </span>
                            )}
                          </div>
                          {meta?.lastTime ? (
                            <span className={`text-[12px] shrink-0 tabular-nums ${hasUnread ? "text-snap font-bold" : "text-muted-foreground"}`}>
                              {formatDistanceToNowStrict(new Date(meta.lastTime), { addSuffix: false })}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[13.5px]">
                          {renderStatus()}
                          {hasUnread && (
                            <span className="bg-snap text-snap-foreground text-[11px] font-extrabold rounded-full min-w-[22px] h-[22px] px-1.5 grid place-items-center shrink-0">
                              {meta.unreadCount}
                            </span>
                          )}
                        </div>
                      </Link>

                      {/* Pin & Quick Flick Actions */}
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePinThread(p.id, p.display_name);
                          }}
                          className={`p-1.5 rounded-full transition cursor-pointer ${
                            isPinned
                              ? "text-snap bg-snap/15"
                              : "text-muted-foreground/45 hover:text-foreground hover:bg-secondary opacity-70 sm:opacity-0 sm:group-hover:opacity-100"
                          }`}
                          title={isPinned ? "Unpin chat" : "Pin chat"}
                          aria-label={isPinned ? "Unpin chat" : "Pin chat"}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void triggerLightHaptic();
                            navigate(`/messages/${p.id}`);
                          }}
                          className="p-2 text-muted-foreground/60 hover:text-snap hover:bg-secondary rounded-full transition cursor-pointer"
                          title={`Send Flick to ${p.display_name}`}
                        >
                          <Camera className="w-4 h-4" />
                        </button>
                      </div>
                      </div>
                    </motion.div>
                  </motion.li>
                );
              })
            ) : (
              /* Empty state when no database chats yet */
              <div className="p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-secondary/80 text-snap mx-auto grid place-items-center">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <div className="font-bold text-sm text-foreground">
                  {chatLoadError ? "Couldn't load conversations" : "No conversations yet"}
                </div>
                <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                  {chatLoadError || "Start a direct chat with any registered flicker!"}
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {chatLoadError ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void loadConversations()}
                        className="px-4 py-2 rounded-full bg-snap text-snap-foreground font-bold text-xs hover:opacity-90 transition cursor-pointer"
                      >
                        Retry
                      </button>
                      <Link
                        to="/auth?reason=expired"
                        className="px-4 py-2 rounded-full bg-secondary border border-border text-foreground font-bold text-xs hover:bg-secondary/80 transition"
                      >
                        Sign in again
                      </Link>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowNewChatModal(true)}
                      className="px-4 py-2 rounded-full bg-primary text-primary-foreground font-bold text-xs hover:opacity-90 transition cursor-pointer"
                    >
                      Start New Chat
                    </button>
                  )}
                </div>
              </div>
            )}
          </AnimatePresence>
        </ul>
        )}
        </>
        )}
      </aside>

      {/* Right Column: Snap Web Stage (when no thread selected) or Active Thread */}
      <section
        className={`${
          showList ? "hidden lg:flex" : "flex"
        } flex-col flex-1 h-full min-h-0 min-w-0 overflow-hidden bg-background`}
      >
        {pathname === "/messages" ? (
          <SnapWebStage
            onSelectUser={(userId) => navigate(`/messages/${userId}`)}
            onOpenNewChat={() => setShowNewChatModal(true)}
          />
        ) : (
          <Outlet />
        )}
      </section>

      {/* Story Viewer Modal */}
      {activeStoryGroup && (
        <StoryViewer
          groups={activeStoryGroup}
          startIndex={activeStoryIndex}
          onClose={() => setActiveStoryGroup(null)}
        />
      )}

      {/* Add Friend Modal */}
      <AnimatePresence>
        {showAddFriendModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-card border border-border rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-snap text-snap-foreground grid place-items-center">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-foreground text-base">Add Friends on Flick</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddFriendModal(false)}
                  className="p-1 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3 rounded-2xl bg-secondary/50 border border-border flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-foreground">Your Flick Profile</div>
                  <div className="text-[11px] text-muted-foreground">@{profile?.handle || "you"}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(`https://flick.app/@${profile?.handle || "user"}`);
                    toast.success("Profile link copied to clipboard!");
                  }}
                  className="px-3 py-1.5 rounded-full bg-background hover:bg-secondary text-foreground text-xs font-semibold flex items-center gap-1 transition border border-border"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy</span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Real Members
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                  {allDbProfiles.length > 0 ? (
                    allDbProfiles.slice(0, 10).map((c) => (
                      <div
                        key={c.id}
                        className="flex items-center justify-between p-2 rounded-xl hover:bg-secondary/40 transition"
                      >
                        <div className="flex items-center gap-2.5">
                          <Avatar url={c.avatar_url} name={c.display_name} size={36} />
                          <div>
                            <div className="text-xs font-bold text-foreground">{c.display_name}</div>
                            <div className="text-[10px] text-muted-foreground">@{c.handle}</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddFriendModal(false);
                            navigate(`/messages/${c.id}`);
                          }}
                          className="px-3 py-1 rounded-full bg-snap text-snap-foreground font-bold text-xs hover:opacity-90 transition"
                        >
                          Chat
                        </button>
                      </div>
                    ))
                  ) : (
                    <div className="text-xs text-muted-foreground text-center py-4">
                      Share your link to invite your friends to Flick!
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* New Chat Modal */}
      <AnimatePresence>
        {showNewChatModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-card border border-border rounded-3xl p-6 max-w-sm w-full shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-full bg-snap text-snap-foreground grid place-items-center">
                    <Edit className="w-4 h-4" />
                  </div>
                  <h3 className="font-bold text-foreground text-base">New Chat</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewChatModal(false)}
                  className="p-1 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={newChatSearch}
                  onChange={(e) => setNewChatSearch(e.target.value)}
                  placeholder="To: Search name or @handle"
                  className="w-full bg-secondary/60 rounded-xl pl-9 pr-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-snap text-foreground placeholder:text-muted-foreground border border-border"
                />
              </div>

              {/* Real Database Users List */}
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {allDbProfiles
                  .filter(
                    (p) =>
                      !newChatSearch ||
                      p.display_name.toLowerCase().includes(newChatSearch.toLowerCase()) ||
                      p.handle.toLowerCase().includes(newChatSearch.toLowerCase())
                  )
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setShowNewChatModal(false);
                        navigate(`/messages/${p.id}`);
                      }}
                      className="w-full flex items-center justify-between p-2 rounded-xl hover:bg-secondary/40 transition text-left"
                    >
                      <div className="flex items-center gap-2.5">
                        <Avatar url={p.avatar_url} name={p.display_name} size={36} />
                        <div>
                          <div className="text-xs font-bold text-foreground">{p.display_name}</div>
                          <div className="text-[10px] text-muted-foreground">@{p.handle}</div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    </button>
                  ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <CreateGroupModal
        open={showCreateGroupModal}
        onClose={() => setShowCreateGroupModal(false)}
        onCreated={(group) => {
          setLocalGroups((prev) => [group, ...prev.filter((item) => item.id !== group.id)]);
          navigate(`/messages/group/${group.id}`);
        }}
      />
    </div>
  );
}
