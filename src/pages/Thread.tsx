import { useParams, Link, useSearchParams, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { syncReadConversation } from "@/lib/native/notificationSync";
import {
  ArrowLeft,
  Send,
  Timer,
  Paperclip,
  Mic,
  Image as ImageIcon,
  Settings2,
  Reply,
  X,
  Smile,
  Camera,
  Check,
  CheckCheck,
  Sparkles,
  Phone,
  PhoneMissed,
  PhoneIncoming,
  PhoneOutgoing,
  Video,
  Info,
  Search,
  Plus,
  Download,
  Flame,
  Zap,
  ZoomIn,
  Play,
  Pause,
  Bookmark,
  Trash2,
  Copy,
  ExternalLink,
  Radio,
  ChevronUp,
  ChevronDown,
  Bell,
  BellOff,
  MoreVertical,
  RotateCcw,
  Clock,
  Ban,
  Pencil,
  MoreHorizontal,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { VoiceMessage } from "@/components/VoiceMessage";
import { subscribeUserNowPlaying, type NowPlayingBroadcastPayload } from "@/lib/music/nowPlayingBroadcast";
import { NowPlayingChatCard } from "@/components/music/NowPlayingChatCard";
import {
  formatVoiceTime,
  parseVoiceDurationFromContent,
  rememberVoiceDuration,
} from "@/lib/globalAudio";
import { notify } from "@/lib/notify";
import { ChatProfileSheet } from "@/components/ChatProfileSheet";
import { type CallType } from "@/lib/callService";
import { callSessionManager } from "@/lib/callSessionManager";
import { parseCallMessage, formatCallDuration } from "@/lib/callMessage";
import { getPrivacySettings, type PrivacySettings } from "@/lib/privacy/privacyService";
import { getFollowedUserIds } from "@/lib/follow";
import { MicPermissionModal } from "@/components/chat/MicPermissionModal";
import { QuickRepliesBar } from "@/components/chat/QuickRepliesBar";
import { MediaViewerModal } from "@/components/chat/MediaViewerModal";
import { SwipeToReplyBubble } from "@/components/chat/SwipeToReplyBubble";
import { MessageActionMenu } from "@/components/chat/MessageActionMenu";
import { FlickChatComposer } from "@/components/chat/FlickChatComposer";
import { SpaceService } from "@/lib/space/spaceService";
import { LiveWatchView } from "@/components/space/LiveWatchView";
import type { LiveBroadcastSession } from "@/lib/space/types";
import { FashionLookCard } from "@/components/chat/FashionLookCard";
import { InlineChatMusicBar } from "@/components/music/InlineChatMusicBar";
import { downloadMedia } from "@/lib/downloadMedia";
import {
  saveChatTextDraft,
  getChatTextDraft,
  clearChatTextDraft,
  saveChatVnDraft,
  getChatVnDraft,
  clearChatVnDraft,
} from "@/lib/chatDraft";
import {
  getSupportedAudioMimeType,
  classifyMicError,
  type MicErrorInfo,
} from "@/lib/audioRecorder";
import { triggerNotchNotification } from "@/lib/notchNotification";
import { useOnlinePresence, recordUserActivity } from "@/lib/presence";
import { sendDmBroadcast } from "@/lib/dmBroadcast";
import { triggerUndoToast } from "@/components/ui/InteractiveMorphToast";
import { FullEmojiPicker } from "@/components/common/FullEmojiPicker";
import { AutocorrectBar } from "@/components/common/AutocorrectBar";
import { applySmartSpaceAutocorrect } from "@/lib/smartAutocorrect";
import { tokenizeMessageLinks } from "@/lib/linkify";
import { MusicShareCard } from "@/components/music/MusicShareCard";
import { formatMusicSharePreview, parseMusicShareMessage, stripMusicShareToken } from "@/lib/music/musicShare";
import { DiscoverChatPreviewCard } from "@/components/discover/DiscoverChatPreviewCard";
import { parseDiscoverShareMessage, stripDiscoverShareToken } from "@/lib/discover/discoverShare";
import { parseStoryReplySnippet, storyDeepLinkPath } from "@/lib/storyReply";
import { ForwardMessageModal } from "@/components/chat/ForwardMessageModal";
import { cacheMessagesForThread, readCachedMessagesForThread } from "@/lib/localDb";
import { TypingBubble } from "@/components/chat/TypingBubble";
import { ChatPresencePeek } from "@/components/chat/ChatPresencePeek";
import { triggerLightHaptic } from "@/lib/haptics";
import {
  typingPresenceService,
  type ActiveTyper,
  type ActivePresenceUser,
} from "@/lib/chat/typingPresenceService";
import { ChatBackground } from "@/components/chat/ChatBackground";
import { readChatBgMode, writeChatBgMode, type ChatBgMode } from "@/lib/chat/chatBackground";
import { FlickLivePresence } from "@/components/presence/FlickLivePresence";
import { readAppPrefs } from "@/lib/appPrefs";
import { CAMERA_FLICK_PREFIX, getDisplayMediaCaption } from "@/lib/chat/messageKind";
import { extractImagesFromDataTransfer, formatBytesShort } from "@/lib/chat/clipboardImages";
import {
  enqueueOutboxMessage,
  getOutboxMessages,
  isValidUuid,
  markOutboxMessageAttempt,
  recordLocalIdMapping,
  removeOutboxMessage,
  toServerUuidOrNull,
} from "@/lib/offlineManager";
import { isPeerMuted, setPeerMutedLocal } from "@/lib/notifications/muteStore";
import {
  CHAT_SETTINGS_EVT,
  getCachedChatSettings,
  persistChatSettings,
  saveChatSettingsLocal,
  type CachedChatSettings,
} from "@/lib/devicePrefsSync";
import {
  DELETED_MESSAGE_PLACEHOLDER,
  addDeletedForMeLocal,
  canEditMessage,
  deleteDmMessageForEveryone,
  deleteDmMessageForMe,
  editDmMessage,
  fetchDeletedForMeIds,
  getDeletedForMeLocal,
  isMessageDeletedForEveryone,
  markDeletedForEveryoneLocal,
  syncServerClockOffset,
  type ManageableMessageLike,
} from "@/lib/messageActions";

type Msg = {
  id: string;
  sender_id: string;
  recipient_id: string;
  content: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  expires_at: string | null;
  read_at: string | null;
  reply_to_id: string | null;
  reply_snippet: string | null;
  edited_at?: string | null;
  deleted_for_everyone_at?: string | null;
  deleted_for_everyone_by?: string | null;
  reactions?: Record<string, string[]>; // emoji -> array of user_ids
  deliveryState?: "sending" | "queued" | "failed";
  deliveryError?: string;
};

type Profile = { id: string; handle: string; display_name: string; avatar_url: string | null };

const POPULAR_EMOJIS = ["😂", "🔥", "❤️", "⚡", "👏", "💯", "🚀", "😍", "✨", "🙌"];
const QUICK_REACTION_EMOJIS = ["❤️", "🔥", "😂", "😮", "👏", "⚡"];

const DISAPPEAR_PRESETS = [
  { label: "Off", sec: null },
  { label: "30s", sec: 30 },
  { label: "5m", sec: 300 },
  { label: "1h", sec: 3600 },
  { label: "24h", sec: 86400 },
];

export default function ThreadPage() {
  const { userId } = useParams<{ userId: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const [other, setOther] = useState<Profile | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState(() => (userId ? getChatTextDraft(userId) : ""));
  // Voice note (VN) unsent draft state
  const [vnDraft, setVnDraft] = useState<{ blob: Blob; url: string; duration: number } | null>(null);
  const [vnDraftPlaying, setVnDraftPlaying] = useState(false);
  const [sendingVnDraft, setSendingVnDraft] = useState(false);

  // Pasted / staged image preview state (supports Ctrl/Cmd+V & mobile clipboard image paste)
  const [pendingImages, setPendingImages] = useState<Array<{ id: string; file: File; url: string }>>([]);
  const [sendingPendingImages, setSendingPendingImages] = useState(false);
  const pendingImagesRef = useRef<Array<{ id: string; file: File; url: string }>>([]);
  const composerInputRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);

  const textRef = useRef<string>(text);
  const isRecordingRef = useRef<boolean>(false);
  const recordSecondsRef = useRef<number>(0);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const vnAudioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const [bg, setBg] = useState<string | null>(null);
  const [fontScale, setFontScale] = useState<number>(1);
  const [fontFamily, setFontFamily] = useState<string>("system");
  const [disappearSec, setDisappearSec] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTimerMenu, setShowTimerMenu] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [chatMuted, setChatMuted] = useState(() => (userId ? isPeerMuted(userId) : false));
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [peerTyping, setPeerTyping] = useState(false);
  const [activeTypers, setActiveTypers] = useState<ActiveTyper[]>([]);
  const [inChatUsers, setInChatUsers] = useState<ActivePresenceUser[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [activeReactionMsgId, setActiveReactionMsgId] = useState<string | null>(null);
  const [reactionsMap, setReactionsMap] = useState<Record<string, Record<string, number>>>({});
  const [signed, setSigned] = useState<Record<string, string>>({});
  const [contextMenuMsg, setContextMenuMsg] = useState<Msg | null>(null);
  const [contextMenuAnchor, setContextMenuAnchor] = useState<{ x: number; y: number } | null>(null);
  const [forwardMsg, setForwardMsg] = useState<Msg | null>(null);
  const [autocorrectUndo, setAutocorrectUndo] = useState<{
    originalWord: string;
    correctedWord: string;
    undoText: string;
  } | null>(null);
  const [editingMsg, setEditingMsg] = useState<Msg | null>(null);
  const [editingText, setEditingText] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const deletedForMeRef = useRef<Set<string>>(new Set());
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const [myReadReceipts, setMyReadReceipts] = useState(true);
  const myReadReceiptsRef = useRef(true);
  const [peerDmBlockedReason, setPeerDmBlockedReason] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    void getPrivacySettings(user.id).then((ps) => {
      const enabled = Boolean(ps.read_receipts);
      setMyReadReceipts(enabled);
      myReadReceiptsRef.current = enabled;
    });
    const onPrivacy = (e: Event) => {
      const detail = (e as CustomEvent<PrivacySettings>).detail;
      if (detail && typeof detail.read_receipts === "boolean") {
        setMyReadReceipts(detail.read_receipts);
        myReadReceiptsRef.current = detail.read_receipts;
      }
    };
    window.addEventListener("flick:privacy-updated", onPrivacy);
    return () => window.removeEventListener("flick:privacy-updated", onPrivacy);
  }, [user?.id]);

  // Keep ref synced for unmount cleanup and revoke staged preview URLs when leaving thread
  useEffect(() => {
    pendingImagesRef.current = pendingImages;
  }, [pendingImages]);

  useEffect(() => {
    return () => {
      pendingImagesRef.current.forEach((item) => URL.revokeObjectURL(item.url));
      pendingImagesRef.current = [];
    };
  }, []);

  const stagePastedImages = useCallback((files: File[]) => {
    const valid = files.filter((f) => f.type.startsWith("image/"));
    if (valid.length === 0) return;

    const oversized = valid.filter((f) => f.size > 25 * 1024 * 1024);
    if (oversized.length > 0) {
      toast.error("Image over 25MB");
    }
    const allowed = valid.filter((f) => f.size <= 25 * 1024 * 1024);
    if (allowed.length === 0) return;

    const added = allowed.map((file) => ({
      id: `paste-${crypto.randomUUID()}`,
      file,
      url: URL.createObjectURL(file),
    }));

    setPendingImages((prev) => {
      const next = [...prev, ...added].slice(0, 6);
      // Revoke any overflow objects beyond max 6
      if (prev.length + added.length > 6) {
        const overflow = [...prev, ...added].slice(6);
        overflow.forEach((item) => URL.revokeObjectURL(item.url));
        toast.info("Up to 6 images can be pasted at once");
      }
      return next;
    });

    setShowEmojiPicker(false);
    triggerLightHaptic();
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }, []);

  const removePendingImage = useCallback((id: string) => {
    setPendingImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const clearPendingImages = useCallback(() => {
    setPendingImages((prev) => {
      prev.forEach((item) => URL.revokeObjectURL(item.url));
      return [];
    });
  }, []);

  // Thread-wide paste listener so Ctrl/Cmd+V works even when input isn't focused
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      const callSnap = callSessionManager.getSnapshot();
      if (showSettings || profileOpen || (callSnap.active && !callSnap.minimized)) return;
      const target = e.target as HTMLElement | null;
      const isComposer = target === composerInputRef.current;
      const isOtherField =
        !isComposer &&
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isOtherField) return;

      const images = extractImagesFromDataTransfer(e.clipboardData);
      if (images.length > 0) {
        e.preventDefault();
        stagePastedImages(images);
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [stagePastedImages, showSettings, profileOpen]);

  // Clear staged images when switching conversation partner
  useEffect(() => {
    clearPendingImages();
  }, [userId, clearPendingImages]);

  // Load and stay in sync with cloud mute status for this chat peer
  useEffect(() => {
    if (!user || !userId) {
      setChatMuted(false);
      return;
    }
    let alive = true;
    setChatMuted(isPeerMuted(userId));
    void supabase
      .from("muted_chats")
      .select("peer_id")
      .eq("owner_id", user.id)
      .eq("peer_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        if (alive) {
          const isM = Boolean(data);
          setChatMuted(isM);
          setPeerMutedLocal(userId, isM, false);
        }
      });
    const onMuteChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ peerId?: string; muted?: boolean; synced?: boolean }>).detail;
      if (detail?.peerId === userId && typeof detail.muted === "boolean") {
        setChatMuted(detail.muted);
      } else if (detail?.synced) {
        setChatMuted(isPeerMuted(userId));
      }
    };
    const muteCh = supabase
      .channel(`thread-mute-sync-${user.id}-${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "muted_chats", filter: `owner_id=eq.${user.id}` },
        () => {
          if (!alive) return;
          void supabase
            .from("muted_chats")
            .select("peer_id")
            .eq("owner_id", user.id)
            .eq("peer_id", userId)
            .maybeSingle()
            .then(({ data }) => {
              if (!alive) return;
              const isM = Boolean(data);
              setChatMuted(isM);
              setPeerMutedLocal(userId, isM, true);
            });
        },
      )
      .subscribe();
    window.addEventListener("flick:chat-mute-changed", onMuteChanged);
    return () => {
      alive = false;
      window.removeEventListener("flick:chat-mute-changed", onMuteChanged);
      void supabase.removeChannel(muteCh);
    };
  }, [user?.id, userId]);

  const toggleMuteChat = async () => {
    if (!user || !userId) return;
    const nextMuted = !chatMuted;
    setChatMuted(nextMuted);
    setPeerMutedLocal(userId, nextMuted, true);
    if (nextMuted) {
      const { error } = await supabase
        .from("muted_chats")
        .upsert({ owner_id: user.id, peer_id: userId }, { onConflict: "owner_id,peer_id" });
      if (error) {
        setChatMuted(false);
        setPeerMutedLocal(userId, false, true);
        toast.error("Failed to mute chat");
        return;
      }
      toast.success("Chat muted");
    } else {
      const { error } = await supabase
        .from("muted_chats")
        .delete()
        .eq("owner_id", user.id)
        .eq("peer_id", userId);
      if (error) {
        setChatMuted(true);
        setPeerMutedLocal(userId, true, true);
        toast.error("Failed to unmute chat");
        return;
      }
      toast.success("Chat unmuted");
    }
  };

  useEffect(() => {
    if (!user || !userId) {
      setPeerDmBlockedReason(null);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const peerPs = await getPrivacySettings(userId);
        if (!alive) return;
        if (peerPs.dm_permission === "none") {
          setPeerDmBlockedReason("This user has turned off direct messages.");
        } else if (peerPs.dm_permission === "following") {
          const peerFollowing = await getFollowedUserIds(userId);
          if (!alive) return;
          if (!peerFollowing.includes(user.id)) {
            setPeerDmBlockedReason("Only people this user follows can send them new messages.");
          } else {
            setPeerDmBlockedReason(null);
          }
        } else {
          setPeerDmBlockedReason(null);
        }
      } catch {
        if (alive) setPeerDmBlockedReason(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [user?.id, userId]);

  const handleStartCall = async (type: CallType) => {
    if (!other || !user) {
      toast.error("Contact details loading, please try again");
      return;
    }
    await callSessionManager.startOutgoingCall(
      {
        id: user.id,
        display_name: profile?.display_name || "User",
        handle: profile?.handle || "user",
        avatar_url: profile?.avatar_url,
      },
      {
        id: other.id,
        display_name: other.display_name,
        handle: other.handle,
        avatar_url: other.avatar_url,
      },
      type,
    );
  };
  const bgInputRef = useRef<HTMLInputElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchMatchIdx, setSearchMatchIdx] = useState(0);
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micErrorInfo, setMicErrorInfo] = useState<MicErrorInfo | null>(null);
  const [radialMenuMsgId, setRadialMenuMsgId] = useState<string | null>(null);
  const [quickReplyMsgId, setQuickReplyMsgId] = useState<string | null>(null);
  const [mediaModal, setMediaModal] = useState<{
    url: string;
    type: string;
    senderName?: string;
    timestamp?: string;
  } | null>(null);
  const isSendingQuickReplyRef = useRef<boolean>(false);

  const typingTimeoutRef = useRef<number | null>(null);
  const typingChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastSentTypingRef = useRef<number>(0);
  const isActivelyTypingRef = useRef<boolean>(false);
  const typingInactivityTimerRef = useRef<number | null>(null);
  const lastTypingPushAtRef = useRef<Record<string, number>>({});
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordIntervalRef = useRef<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const { isUserOnline, connectionState } = useOnlinePresence();
  const isOnline = isUserOnline(userId);

  const hasRecentMessage = useMemo(() => {
    if (!userId || !msgs.length) return false;
    const latestFromPeer = msgs.filter((m) => m.sender_id === userId).pop();
    if (!latestFromPeer) return false;
    return Date.now() - new Date(latestFromPeer.created_at).getTime() < 180000;
  }, [msgs, userId]);

  const [watchingLiveModal, setWatchingLiveModal] = useState<LiveBroadcastSession | null>(null);
  const [, setLiveTick] = useState(0);

  useEffect(() => {
    const onLiveSync = () => setLiveTick((t) => t + 1);
    window.addEventListener("flick:space-live-updated", onLiveSync);
    window.addEventListener("flick:space-rooms-updated", onLiveSync);
    return () => {
      window.removeEventListener("flick:space-live-updated", onLiveSync);
      window.removeEventListener("flick:space-rooms-updated", onLiveSync);
    };
  }, []);

  const isPeerLive = userId ? SpaceService.isUserLive(userId) : false;
  const peerLiveSession = userId ? SpaceService.getUserLiveSession(userId) : null;
  const peerRoom = userId ? SpaceService.getUserAudioRoom(userId) : null;
  const [recipientNowPlaying, setRecipientNowPlaying] = useState<NowPlayingBroadcastPayload | null>(null);

  useEffect(() => {
    if (!userId) return;
    const unsub = subscribeUserNowPlaying(userId, setRecipientNowPlaying);
    return unsub;
  }, [userId]);

  const isPeerInChat = Boolean(userId && inChatUsers.some((u) => u.sender_id === userId));
  const isAnyPeerTyping = activeTypers.length > 0 || peerTyping;
  const effectiveOnline =
    connectionState !== "offline" &&
    (isPeerLive || isAnyPeerTyping || isPeerInChat || isOnline || hasRecentMessage);
  const typingRoomId = useMemo(() => (user && userId ? [user.id, userId].sort().join(":") : null), [user, userId]);
  const [bgModePref, setBgModePref] = useState<ChatBgMode>("doodles");
  useEffect(() => {
    setBgModePref(readChatBgMode(userId, bg));
  }, [userId, bg]);
  const effectiveBgMode: ChatBgMode = bg ? "custom" : bgModePref === "plain" ? "plain" : "doodles";

  useEffect(() => {
    if (!user || !typingRoomId) return;
    typingPresenceService.setUser(user, profile);
    typingPresenceService.openChat(typingRoomId);

    const unsubscribe = typingPresenceService.subscribeToState(
      ({ conversationId, typers, inChatUsers: inChat }) => {
        if (conversationId === typingRoomId) {
          setActiveTypers(typers);
          setInChatUsers(inChat);
          setPeerTyping(typers.length > 0);
        }
      }
    );

    return () => {
      unsubscribe();
      typingPresenceService.closeChat(typingRoomId);
    };
  }, [user, profile, typingRoomId]);

  const emitTypingSignal = (isTyping: boolean) => {
    if (!user || !userId || !typingRoomId) return;

    if (typingChannelRef.current) {
      typingChannelRef.current.send({
        type: "broadcast",
        event: "typing",
        payload: {
          senderId: user.id,
          recipientId: userId,
          roomId: typingRoomId,
          isTyping,
          at: new Date().toISOString(),
        },
      });
    }

    // Direct broadcast to recipient's personal typing channel (instant in-app + minimized local push)
    const typingAt = Date.now();
    void sendDmBroadcast(userId, "user-typing", {
      senderId: user.id,
      displayName: profile?.display_name || profile?.handle || "Someone",
      handle: profile?.handle || "user",
      avatarUrl: profile?.avatar_url,
      isTyping,
      at: typingAt,
    });

    // Ephemeral real-time typing signal only — never triggers push notifications.
  };

  const scrollToBottom = (instant = false) => {
    requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      container.scrollTo({
        top: container.scrollHeight,
        behavior: instant ? "auto" : "smooth",
      });
    });
  };

  const scrollElementIntoStreamCenter = (el: HTMLElement) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const targetTop =
      container.scrollTop + (eRect.top - cRect.top) - container.clientHeight / 2 + eRect.height / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
  };

  const loadingThreadRef = useRef(false);
  const queuedReloadRef = useRef<{ pending: boolean; shouldScroll: boolean }>({
    pending: false,
    shouldScroll: false,
  });
  const loadDebounceRef = useRef<number | null>(null);
  const settingsCleanupRef = useRef<(() => void) | null>(null);

  const load = async (shouldScroll = true) => {
    if (!user || !userId) return;
    if (loadingThreadRef.current) {
      queuedReloadRef.current = {
        pending: true,
        shouldScroll: queuedReloadRef.current.shouldScroll || shouldScroll,
      };
      return;
    }
    loadingThreadRef.current = true;
    try {
      // Instant local-first read from IndexedDB so thread opens & scrolls immediately even offline
      if (msgs.length === 0) {
        const cached = await readCachedMessagesForThread<Msg>(user.id, userId);
        if (cached.length > 0) {
          setMsgs((prev) => (prev.length === 0 ? cached : prev));
        }
      }
      const now = new Date().toISOString();
      const [{ data, error }, deletedIds] = await Promise.all([
        supabase
          .from("messages")
          .select("*")
          .or(
            `and(sender_id.eq.${user.id},recipient_id.eq.${userId}),and(sender_id.eq.${userId},recipient_id.eq.${user.id})`,
          )
          .or(`expires_at.is.null,expires_at.gt.${now}`)
          .order("created_at", { ascending: true }),
        fetchDeletedForMeIds(user.id),
      ]);

      deletedForMeRef.current = deletedIds;

      // Never wipe existing messages on transient error or empty response
      if (error || !data) return;

      const remoteRows = (data as Msg[])
        .filter((m) => !deletedIds.has(m.id))
        .map((m) => {
          if (m.deleted_for_everyone_at) {
            markDeletedForEveryoneLocal(m.id);
            return { ...m, content: null, media_url: null, media_type: null, reply_snippet: null };
          }
          if (isMessageDeletedForEveryone(m)) {
            return {
              ...m,
              content: null,
              media_url: null,
              media_type: null,
              reply_snippet: null,
              deleted_for_everyone_at: m.deleted_for_everyone_at || now,
            };
          }
          return m;
        });
      const hasUnreadInbound = remoteRows.some(
        (m) =>
          m.recipient_id === user.id &&
          m.sender_id === userId &&
          !m.read_at &&
          !m.deleted_for_everyone_at,
      );

      setMsgs((prev) => {
        const remoteIds = new Set(remoteRows.map((m) => m.id));
        // Preserve optimistic / queued / failed local messages until confirmed in DB
        const localPending = prev.filter((m) => {
          if (!m.id.startsWith("local-")) return false;
          if (deletedIds.has(m.id)) return false;
          if (remoteIds.has(m.id)) return false;
          // If an identical message from us already landed recently, drop the duplicate local stub
          const mTime = new Date(m.created_at).getTime();
          const matchedRemote = remoteRows.some(
            (r) =>
              r.sender_id === m.sender_id &&
              r.recipient_id === m.recipient_id &&
              (r.content ?? "") === (m.content ?? "") &&
              Math.abs(new Date(r.created_at).getTime() - mTime) < 15_000,
          );
          return !matchedRemote;
        });
        const merged = remoteRows.map((m) =>
          myReadReceiptsRef.current &&
          m.recipient_id === user.id &&
          m.sender_id === userId &&
          !m.read_at
            ? { ...m, read_at: now }
            : m,
        );
        const finalList = localPending.length ? [...merged, ...localPending] : merged;
        void cacheMessagesForThread(user.id, userId, finalList);
        return finalList;
      });

      if (shouldScroll) {
        setTimeout(() => scrollToBottom(true), 30);
        setTimeout(() => scrollToBottom(false), 120);
      }

      let didClearUnread = false;

      // Enforce reciprocal read receipts: only mark inbound as read when user enabled read_receipts
      if (myReadReceiptsRef.current && hasUnreadInbound) {
        const { error: readErr } = await supabase
          .from("messages")
          .update({ read_at: now })
          .eq("recipient_id", user.id)
          .eq("sender_id", userId)
          .is("read_at", null);
        if (!readErr) {
          didClearUnread = true;
          void sendDmBroadcast(userId, "messages-read", { readerId: user.id, readAt: now });
        }
      }

      // Only notify listeners when unread DM notifications actually got cleared (prevents infinite reload loop)
      if (hasUnreadInbound || shouldScroll) {
        const { data: clearedNotifs } = await supabase
          .from("notifications")
          .update({ read_at: now })
          .eq("user_id", user.id)
          .eq("actor_id", userId)
          .eq("kind", "message")
          .is("read_at", null)
          .select("id");
        if (clearedNotifs && clearedNotifs.length > 0) {
          didClearUnread = true;
          window.dispatchEvent(new Event("flick:notifications-updated"));
        }
        if (userId) {
          void syncReadConversation(userId);
        }
      }

      if (didClearUnread) {
        window.dispatchEvent(new CustomEvent("flick:dm-unread-updated"));
      }
    } finally {
      loadingThreadRef.current = false;
      if (queuedReloadRef.current.pending) {
        const nextScroll = queuedReloadRef.current.shouldScroll;
        queuedReloadRef.current = { pending: false, shouldScroll: false };
        void load(nextScroll);
      }
    }
  };

  const scheduleLoad = (shouldScroll = false, delayMs = 250) => {
    if (loadDebounceRef.current) {
      window.clearTimeout(loadDebounceRef.current);
    }
    loadDebounceRef.current = window.setTimeout(() => {
      loadDebounceRef.current = null;
      void load(shouldScroll);
    }, delayMs);
  };

  useEffect(() => {
    if (!userId) return;
    supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle()
      .then(({ data }) => setOther(data as Profile | null));
    if (user) {
      const cached = getCachedChatSettings(userId);
      setBg(cached.bg_url);
      setFontScale(cached.font_scale);
      setFontFamily(cached.font_family);
      setDisappearSec(cached.disappearing_seconds);

      const syncSettingsFromDb = () =>
        supabase
          .from("chat_settings")
          .select("bg_url, font_scale, font_family, disappearing_seconds, updated_at")
          .eq("owner_id", user.id)
          .eq("peer_id", userId)
          .maybeSingle()
          .then(({ data }) => {
            const row = data as {
              bg_url: string | null;
              font_scale: number | null;
              font_family: string | null;
              disappearing_seconds: number | null;
              updated_at: string | null;
            } | null;
            if (!row) return;
            const nextBg = row.bg_url ?? null;
            const nextScale = row.font_scale ?? 1;
            const nextFont = row.font_family ?? "system";
            const nextDisappear = row.disappearing_seconds ?? null;
            setBg(nextBg);
            setFontScale(nextScale);
            setFontFamily(nextFont);
            setDisappearSec(nextDisappear);
            saveChatSettingsLocal(
              userId,
              {
                bg_url: nextBg,
                font_scale: nextScale,
                font_family: nextFont,
                disappearing_seconds: nextDisappear,
                updated_at: row.updated_at ?? new Date().toISOString(),
              },
              { userId: user.id, emit: false },
            );
          });

      void syncSettingsFromDb();

      const onSettingsChanged = (e: Event) => {
        const detail = (e as CustomEvent<{ peerId?: string; settings?: CachedChatSettings }>).detail;
        if (detail?.peerId === userId && detail.settings) {
          setBg(detail.settings.bg_url);
          setFontScale(detail.settings.font_scale);
          setFontFamily(detail.settings.font_family);
          setDisappearSec(detail.settings.disappearing_seconds);
        }
      };
      window.addEventListener(CHAT_SETTINGS_EVT, onSettingsChanged);

      const settingsCh = supabase
        .channel(`thread-settings-sync-${user.id}-${userId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "chat_settings", filter: `owner_id=eq.${user.id}` },
          (payload) => {
            const rec = (payload.new || payload.old) as { peer_id?: string } | null;
            if (!rec?.peer_id || rec.peer_id === userId) {
              void syncSettingsFromDb();
            }
          },
        )
        .subscribe();

      supabase
        .from("blocks")
        .select("blocked_id")
        .eq("blocker_id", user.id)
        .eq("blocked_id", userId)
        .maybeSingle()
        .then(({ data }) => setBlocked(!!data));

      // Clean up settings listeners when thread changes
      const prevCleanupSettings = () => {
        window.removeEventListener(CHAT_SETTINGS_EVT, onSettingsChanged);
        void supabase.removeChannel(settingsCh);
      };
      settingsCleanupRef.current = prevCleanupSettings;
    }
    if (user) {
      deletedForMeRef.current = getDeletedForMeLocal(user.id);
      void syncServerClockOffset();
    }
    void load(true);
    const ch = supabase
      .channel(`dm-${[user?.id, userId].sort().join("-")}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const row = payload.new as Partial<Msg>;
        if (!row || !user) return;
        if (row.id && deletedForMeRef.current.has(row.id)) return;
        const relevant =
          (row.sender_id === user.id && row.recipient_id === userId) ||
          (row.sender_id === userId && row.recipient_id === user.id);
        if (relevant) {
          if (row.id) {
            setMsgs((prev) =>
              prev.some((m) => m.id === row.id) ? prev : [...prev, row as Msg],
            );
          }
          scheduleLoad(true, 200);
        }
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, (payload) => {
        const row = payload.new as Partial<Msg>;
        if (!row || !user) return;
        if (row.id && deletedForMeRef.current.has(row.id)) return;
        const relevant =
          (row.sender_id === user.id && row.recipient_id === userId) ||
          (row.sender_id === userId && row.recipient_id === user.id);
        if (relevant && row.id) {
          if (row.deleted_for_everyone_at) {
            markDeletedForEveryoneLocal(row.id);
          }
          setMsgs((prev) =>
            prev.map((m) =>
              m.id === row.id
                ? row.deleted_for_everyone_at
                  ? {
                      ...m,
                      content: null,
                      media_url: null,
                      media_type: null,
                      reply_snippet: null,
                      deleted_for_everyone_at: row.deleted_for_everyone_at,
                      deleted_for_everyone_by: row.deleted_for_everyone_by ?? m.deleted_for_everyone_by,
                    }
                  : {
                      ...m,
                      content: row.content !== undefined ? row.content : m.content,
                      edited_at: row.edited_at !== undefined ? row.edited_at : m.edited_at,
                      read_at: row.read_at !== undefined ? row.read_at : m.read_at,
                    }
                : m,
            ),
          );
          scheduleLoad(false, 300);
        }
      })
      .on("postgres_changes", { event: "DELETE", schema: "public", table: "messages" }, () => {
        scheduleLoad(false, 250);
      })
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "message_deletions",
          ...(user ? { filter: `user_id=eq.${user.id}` } : {}),
        },
        (payload) => {
          const rec = payload.new as { message_id?: string; user_id?: string } | null;
          if (!rec?.message_id || !user || rec.user_id !== user.id) return;
          addDeletedForMeLocal(user.id, rec.message_id);
          deletedForMeRef.current.add(rec.message_id);
          setMsgs((prev) => prev.filter((m) => m.id !== rec.message_id));
        },
      )
      .subscribe();

    // Event listener for in-app broadcast of incoming messages & unread updates
    const onNewIncomingMessage = (e: Event) => {
      const detail = (e as CustomEvent).detail as Record<string, unknown> | undefined;
      if (!detail || !user) return;
      const sId = String(detail.sender_id || detail.senderId || "");
      const rId = String(detail.recipient_id || detail.recipientId || "");
      if ((sId === userId && rId === user.id) || (sId === user.id && rId === userId)) {
        const incomingId = detail.id ? String(detail.id) : "";
        if (incomingId && !incomingId.startsWith("local-")) {
          const optimistic: Msg = {
            id: incomingId,
            sender_id: sId,
            recipient_id: rId,
            content: typeof detail.content === "string" ? detail.content : null,
            media_url: typeof detail.media_url === "string" ? detail.media_url : null,
            media_type: typeof detail.media_type === "string" ? detail.media_type : null,
            created_at:
              typeof detail.created_at === "string" ? detail.created_at : new Date().toISOString(),
            expires_at: typeof detail.expires_at === "string" ? detail.expires_at : null,
            read_at: typeof detail.read_at === "string" ? detail.read_at : null,
            reply_to_id: typeof detail.reply_to_id === "string" ? detail.reply_to_id : null,
            reply_snippet: typeof detail.reply_snippet === "string" ? detail.reply_snippet : null,
          };
          setMsgs((prev) => (prev.some((m) => m.id === incomingId) ? prev : [...prev, optimistic]));
          setTimeout(() => scrollToBottom(false), 40);
        }
        scheduleLoad(true, 250);
      }
    };

    const onMessagesRead = (e: Event) => {
      const detail = (e as CustomEvent<{ readerId?: string; readAt?: string }>).detail;
      if (detail?.readerId === userId) {
        const readTs = detail.readAt || new Date().toISOString();
        setMsgs((rows) =>
          rows.map((m) =>
            m.sender_id === user?.id && m.recipient_id === userId && !m.read_at
              ? { ...m, read_at: readTs }
              : m,
          ),
        );
      }
    };

    const onWakeSync = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        scheduleLoad(false, 200);
      }
    };

    const onRemoteEdited = (e: Event) => {
      const detail = (e as CustomEvent<Partial<Msg>>).detail;
      if (!detail?.id) return;
      if (deletedForMeRef.current.has(detail.id)) return;
      setMsgs((prev) =>
        prev.map((m) =>
          m.id === detail.id && !m.deleted_for_everyone_at
            ? {
                ...m,
                content: typeof detail.content === "string" ? detail.content : m.content,
                edited_at: detail.edited_at || new Date().toISOString(),
              }
            : m,
        ),
      );
    };

    const onRemoteDeletedEveryone = (e: Event) => {
      const detail = (e as CustomEvent<Partial<Msg>>).detail;
      if (!detail?.id) return;
      markDeletedForEveryoneLocal(detail.id);
      setMsgs((prev) =>
        prev.map((m) =>
          m.id === detail.id
            ? {
                ...m,
                content: null,
                media_url: null,
                media_type: null,
                reply_snippet: null,
                deleted_for_everyone_at: detail.deleted_for_everyone_at || new Date().toISOString(),
                deleted_for_everyone_by: detail.deleted_for_everyone_by ?? m.deleted_for_everyone_by,
              }
            : m,
        ),
      );
      setEditingMsg((curr) => (curr?.id === detail.id ? null : curr));
    };

    window.addEventListener("flick:new-message-received", onNewIncomingMessage);
    window.addEventListener("flick:dm-messages-read", onMessagesRead);
    window.addEventListener("flick:message-edited", onRemoteEdited);
    window.addEventListener("flick:message-deleted-everyone", onRemoteDeletedEveryone);
    window.addEventListener("focus", onWakeSync);
    window.addEventListener("online", onWakeSync);
    window.addEventListener("flick:system-resume", onWakeSync);
    document.addEventListener("visibilitychange", onWakeSync);

    // Relaxed background safety sync (12s, visible-only) while actively viewing thread
    const livePoll = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void load(false);
      }
    }, 12_000);

    // Typing presence
    if (user && typingRoomId) {
      const typing = supabase.channel(`dm-typing:${typingRoomId}`, { config: { broadcast: { self: true } } });
      typing
        .on("broadcast", { event: "typing" }, (msg) => {
          const payload = msg.payload as {
            senderId?: string;
            recipientId?: string;
            roomId?: string;
            isTyping?: boolean;
            at?: string;
          };
          if (!payload.senderId || payload.senderId === user.id) return;
          if (payload.roomId && payload.roomId !== typingRoomId) return;
          if (payload.isTyping === false) {
            setPeerTyping(false);
            return;
          }
          setPeerTyping(true);
          if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = window.setTimeout(() => setPeerTyping(false), 2500);
        })
        .subscribe();
      typingChannelRef.current = typing;
    }
    const cull = setInterval(
      () => setMsgs((m) => m.filter((x) => !x.expires_at || new Date(x.expires_at) > new Date())),
      5000,
    );
    return () => {
      if (isActivelyTypingRef.current) {
        isActivelyTypingRef.current = false;
        emitTypingSignal(false);
      }
      if (typingInactivityTimerRef.current) window.clearTimeout(typingInactivityTimerRef.current);
      supabase.removeChannel(ch);
      if (typingChannelRef.current) supabase.removeChannel(typingChannelRef.current);
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      if (loadDebounceRef.current) {
        window.clearTimeout(loadDebounceRef.current);
        loadDebounceRef.current = null;
      }
      if (settingsCleanupRef.current) {
        settingsCleanupRef.current();
        settingsCleanupRef.current = null;
      }
      window.removeEventListener("flick:new-message-received", onNewIncomingMessage);
      window.removeEventListener("flick:dm-messages-read", onMessagesRead);
      window.removeEventListener("flick:message-edited", onRemoteEdited);
      window.removeEventListener("flick:message-deleted-everyone", onRemoteDeletedEveryone);
      window.removeEventListener("focus", onWakeSync);
      window.removeEventListener("online", onWakeSync);
      window.removeEventListener("flick:system-resume", onWakeSync);
      document.removeEventListener("visibilitychange", onWakeSync);
      clearInterval(livePoll);
      clearInterval(cull);
    };
  }, [userId, user?.id, typingRoomId]);

  // Keep refs synchronized for beforeunload/unmount draft persistence
  useEffect(() => {
    textRef.current = text;
  }, [text]);

  useEffect(() => {
    isRecordingRef.current = recording;
  }, [recording]);

  useEffect(() => {
    recordSecondsRef.current = recordSeconds;
  }, [recordSeconds]);

  // Load unsent text draft and voice note draft on mount / conversation switch
  useEffect(() => {
    if (!userId) return;
    const savedDraftText = getChatTextDraft(userId);
    setText(savedDraftText);
    textRef.current = savedDraftText;

    void getChatVnDraft(userId).then((draft) => {
      setVnDraft(draft);
    });
  }, [userId]);

  // Auto-save drafts when leaving page or unmounting so text and VNs are not lost
  useEffect(() => {
    const handleLeave = () => {
      if (userId && textRef.current?.trim()) {
        saveChatTextDraft(userId, textRef.current);
      }
      // If user was actively recording when leaving, capture and save the voice note draft!
      if (userId && isRecordingRef.current && chunksRef.current.length > 0) {
        const mimeType = recorderRef.current?.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const dur = recordSecondsRef.current || 1;
        void saveChatVnDraft(userId, blob, dur);
        if (audioStreamRef.current) {
          audioStreamRef.current.getTracks().forEach((t) => t.stop());
          audioStreamRef.current = null;
        }
      }
    };

    window.addEventListener("beforeunload", handleLeave);
    return () => {
      window.removeEventListener("beforeunload", handleLeave);
      handleLeave();
    };
  }, [userId]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    const isAtBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight <= 120 : true;
    if (isAtBottom && !searchParams.get("msg")) {
      scrollToBottom(false);
    }
  }, [msgs.length, isAnyPeerTyping, searchParams]);

  // Jump & highlight a specific message when arriving from Messages global search (?msg=...)
  const targetMsgParam = searchParams.get("msg");
  useEffect(() => {
    if (!targetMsgParam || msgs.length === 0) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(`msg-${targetMsgParam}`);
      if (el) {
        scrollElementIntoStreamCenter(el);
        el.classList.add("ring-2", "ring-snap", "rounded-2xl");
        window.setTimeout(() => {
          el.classList.remove("ring-2", "ring-snap", "rounded-2xl");
        }, 1800);
        const next = new URLSearchParams(searchParams);
        next.delete("msg");
        setSearchParams(next, { replace: true });
      }
    }, 180);
    return () => window.clearTimeout(t);
  }, [targetMsgParam, msgs.length, searchParams, setSearchParams]);

  // Handle cold-start inline lock-screen reply (?quickReply=...) opened by Service Worker or OneSignal
  useEffect(() => {
    const quickReplyParam = searchParams.get("quickReply");
    const focusReplyParam = searchParams.get("focusReply");
    if (!quickReplyParam && !focusReplyParam) return;
    if (!user?.id || !userId) return;

    const next = new URLSearchParams(searchParams);
    next.delete("quickReply");
    next.delete("focusReply");
    setSearchParams(next, { replace: true });

    if (quickReplyParam && quickReplyParam.trim()) {
      window.dispatchEvent(
        new CustomEvent("flick:quick-reply", {
          detail: { recipientId: userId, replyText: quickReplyParam.trim() },
        }),
      );
    }
  }, [searchParams, setSearchParams, user?.id, userId]);

  const searchMatches = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return [];
    return msgs.filter(
      (m) =>
        !parseCallMessage(m.content) &&
        (m.content?.toLowerCase().includes(term) ||
          m.reply_snippet?.toLowerCase().includes(term))
    );
  }, [msgs, searchQuery]);

  const jumpToSearchMatch = (idx: number) => {
    if (searchMatches.length === 0) return;
    const wrapped = (idx + searchMatches.length) % searchMatches.length;
    setSearchMatchIdx(wrapped);
    const match = searchMatches[wrapped];
    const el = document.getElementById(`msg-${match.id}`);
    if (el) {
      scrollElementIntoStreamCenter(el);
      el.classList.add("ring-2", "ring-snap", "rounded-2xl");
      window.setTimeout(() => {
        el.classList.remove("ring-2", "ring-snap", "rounded-2xl");
      }, 1400);
    }
  };

  // Resolve private DM attachment paths into short-lived signed URLs.
  useEffect(() => {
    const paths = msgs
      .map((m) => m.media_url)
      .filter((u): u is string => !!u && !/^https?:\/\//.test(u) && !signed[u]);
    if (paths.length === 0) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.storage
        .from("dm-media")
        .createSignedUrls([...new Set(paths)], 3600);
      if (cancelled || !data) return;
      setSigned((prev) => {
        const next = { ...prev };
        for (const r of data) if (r.path && r.signedUrl) next[r.path] = r.signedUrl;
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [msgs, signed]);

  const mediaSrc = (u: string | null) =>
    !u ? null : /^https?:\/\//.test(u) ? u : (signed[u] ?? null);

  const send = async () => {
    if (!user || !userId) return;
    if (pendingImages.length === 0 && !text.trim()) return;
    if (blocked) {
      toast.error("You have blocked this user. Unblock to send.");
      return;
    }
    if (peerDmBlockedReason) {
      toast.error(peerDmBlockedReason);
      return;
    }

    // If user pasted one or more images, send them with the typed text as an optional caption
    if (pendingImages.length > 0) {
      if (sendingPendingImages) return;
      const batch = [...pendingImages];
      const caption = text.trim();
      const activeReply = replyTo;

      setSendingPendingImages(true);
      setPendingImages([]);
      setText("");
      textRef.current = "";
      setAutocorrectUndo(null);
      if (userId) {
        clearChatTextDraft(userId);
      }
      setReplyTo(null);
      setShowEmojiPicker(false);

      if (isActivelyTypingRef.current) {
        isActivelyTypingRef.current = false;
        emitTypingSignal(false);
      }
      if (typingRoomId) {
        typingPresenceService.onMessageSent(typingRoomId);
      }

      try {
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          await uploadAndSend(item.file, "image", false, {
            caption: i === 0 ? caption : "",
            hideFilenameCaption: true,
            replyToMsg: i === 0 ? activeReply : null,
          });
          URL.revokeObjectURL(item.url);
        }
      } finally {
        setSendingPendingImages(false);
      }
      return;
    }

    const content = text.trim();
    const reply_to_id = toServerUuidOrNull(replyTo?.id);
    const rawReplyContent = replyTo?.content ?? (replyTo?.media_type ? `📎 ${replyTo.media_type}` : "media");
    const reply_snippet = reply_to_id && replyTo
      ? (formatMusicSharePreview(rawReplyContent) || rawReplyContent).slice(0, 140)
      : null;
    setText("");
    textRef.current = "";
    setAutocorrectUndo(null);
    if (userId) {
      clearChatTextDraft(userId);
    }
    setReplyTo(null);
    setShowEmojiPicker(false);
    if (isActivelyTypingRef.current) {
      isActivelyTypingRef.current = false;
      emitTypingSignal(false);
    }
    if (typingRoomId) {
      typingPresenceService.onMessageSent(typingRoomId);
    }
    if (typingInactivityTimerRef.current) {
      window.clearTimeout(typingInactivityTimerRef.current);
      typingInactivityTimerRef.current = null;
    }
    const expires_at = disappearSec ? new Date(Date.now() + disappearSec * 1000).toISOString() : null;
    const localId = `local-${crypto.randomUUID()}`;
    const created_at = new Date().toISOString();
    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    const optimistic: Msg = {
      id: localId,
      sender_id: user.id,
      recipient_id: userId,
      content,
      media_url: null,
      media_type: null,
      created_at,
      expires_at: expires_at ?? "",
      read_at: null,
      reply_to_id,
      reply_snippet,
      deliveryState: isOffline ? "queued" : "sending",
    };
    setMsgs((rows) => [...rows, optimistic]);

    if (isOffline) {
      enqueueOutboxMessage({
        localId,
        senderId: user.id,
        recipientId: userId,
        content,
        replyToId: reply_to_id,
        replySnippet: reply_snippet,
        expiresAt: expires_at,
        createdAt: created_at,
      });
      toast.info("Queued offline — will send automatically when back online");
      return;
    }

    const { data, error } = await supabase
      .from("messages")
      .insert({
        sender_id: user.id,
        recipient_id: userId,
        content,
        reply_to_id,
        reply_snippet,
        expires_at,
      })
      .select("*")
      .single();
    if (error) {
      enqueueOutboxMessage({
        localId,
        senderId: user.id,
        recipientId: userId,
        content,
        replyToId: reply_to_id,
        replySnippet: reply_snippet,
        expiresAt: expires_at,
        createdAt: created_at,
        lastError: error.message,
      });
      setMsgs((rows) =>
        rows.map((m) =>
          m.id === localId ? { ...m, deliveryState: "failed", deliveryError: error.message } : m,
        ),
      );
      toast.error("Message couldn't send — tap Retry when connected");
      return;
    }
    recordLocalIdMapping(localId, data.id);
    removeOutboxMessage(localId);
    setMsgs((rows) => rows.map((m) => (m.id === localId ? (data as Msg) : m)));

    // Send privacy-safe push wakeup (NEVER send raw DM body or attachments to OneSignal)
    notify({
      kind: "message",
      title: "New message",
      message: "You have a new message on Flick.",
      actor: {
        id: user.id,
        display_name: profile?.display_name || "User",
        handle: profile?.handle || "user",
        avatar_url: profile?.avatar_url ?? null,
      },
      data: {
        recipient_id: userId,
        senderId: user.id,
        conversation_id: userId,
        is_camera_flick: false,
      },
      recipients: [userId],
      url: `/messages/${user.id}`,
      dedupe_id: `message:${user.id}:${data.id}`,
    });

    // Direct broadcast on recipient's personal DM channel for instant in-app notch popup & push everywhere
    void sendDmBroadcast(userId, "new-message", {
      id: data.id,
      sender_id: user.id,
      recipient_id: userId,
      content: content,
      media_type: null,
      media_url: null,
      senderName: profile?.display_name || profile?.handle || "Someone",
      senderHandle: profile?.handle || "user",
      senderAvatar: profile?.avatar_url,
    });
  };

  const retryOutboxMessage = async (target: Msg) => {
    if (!user || !userId) return;
    if (!target.content && !target.media_url) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.info("Still offline — message stays queued");
      return;
    }
    setMsgs((rows) =>
      rows.map((m) => (m.id === target.id ? { ...m, deliveryState: "sending", deliveryError: undefined } : m)),
    );

    const safeReplyToId = toServerUuidOrNull(target.reply_to_id);
    const safeReplySnippet = safeReplyToId ? (target.reply_snippet ?? null) : null;

    // Idempotency guard: if this message already landed on a previous attempt, reconcile instead of duplicating
    if (target.content) {
      const baseMs = Date.parse(target.created_at) || Date.now();
      const windowStart = new Date(baseMs - 15_000).toISOString();
      const windowEnd = new Date(Math.max(baseMs, Date.now()) + 15_000).toISOString();
      const { data: existing } = await supabase
        .from("messages")
        .select("*")
        .eq("sender_id", user.id)
        .eq("recipient_id", userId)
        .eq("content", target.content)
        .gte("created_at", windowStart)
        .lte("created_at", windowEnd)
        .limit(1);
      if (existing && existing.length > 0) {
        const canonical = existing[0] as Msg;
        recordLocalIdMapping(target.id, canonical.id);
        removeOutboxMessage(target.id);
        setMsgs((rows) => {
          const filtered = rows.filter((m) => m.id !== target.id && m.id !== canonical.id);
          return [...filtered, canonical];
        });
        return;
      }
    }

    const { data, error } = await supabase
      .from("messages")
      .insert({
        sender_id: user.id,
        recipient_id: userId,
        content: target.content,
        media_url: target.media_url ?? null,
        media_type: target.media_type ?? null,
        reply_to_id: safeReplyToId,
        reply_snippet: safeReplySnippet,
        expires_at: target.expires_at || null,
      })
      .select("*")
      .single();
    if (error) {
      markOutboxMessageAttempt(target.id, error.message);
      setMsgs((rows) =>
        rows.map((m) =>
          m.id === target.id
            ? { ...m, reply_to_id: safeReplyToId, reply_snippet: safeReplySnippet, deliveryState: "failed", deliveryError: error.message }
            : m,
        ),
      );
      toast.error(error.message);
      return;
    }
    recordLocalIdMapping(target.id, data.id);
    removeOutboxMessage(target.id);
    setMsgs((rows) => {
      const hasCanonical = rows.some((m) => m.id === data.id);
      if (hasCanonical) return rows.filter((m) => m.id !== target.id);
      return rows.map((m) => (m.id === target.id ? (data as Msg) : m));
    });
    notify({
      kind: "message",
      title: "New message",
      message: "You have a new message on Flick.",
      actor: {
        id: user.id,
        display_name: profile?.display_name || "User",
        handle: profile?.handle || "user",
        avatar_url: profile?.avatar_url ?? null,
      },
      data: {
        recipient_id: userId,
        senderId: user.id,
        conversation_id: userId,
        is_camera_flick: false,
      },
      recipients: [userId],
      url: `/messages/${user.id}`,
      dedupe_id: `message:${user.id}:${data.id}`,
    });
    void sendDmBroadcast(userId, "new-message", {
      id: data.id,
      sender_id: user.id,
      recipient_id: userId,
      content: target.content,
      media_type: null,
      media_url: null,
      senderName: profile?.display_name || profile?.handle || "Someone",
      senderHandle: profile?.handle || "user",
      senderAvatar: profile?.avatar_url,
    });
  };

  const discardOutboxMessage = (localId: string) => {
    removeOutboxMessage(localId);
    setMsgs((rows) => rows.filter((m) => m.id !== localId));
  };

  // Hydrate persisted offline outbox messages and auto-flush when connection returns
  useEffect(() => {
    if (!user || !userId) return;
    const queued = getOutboxMessages(userId).filter((q) => q.senderId === user.id);
    if (queued.length > 0) {
      setMsgs((prev) => {
        const existing = new Set(prev.map((m) => m.id));
        const additions: Msg[] = queued
          .filter((q) => !existing.has(q.localId))
          .map((q) => ({
            id: q.localId,
            sender_id: q.senderId,
            recipient_id: q.recipientId,
            content: q.content,
            media_url: null,
            media_type: null,
            created_at: q.createdAt,
            expires_at: q.expiresAt ?? "",
            read_at: null,
            reply_to_id: q.replyToId ?? null,
            reply_snippet: q.replySnippet ?? null,
            deliveryState: q.lastError ? "failed" : "queued",
            deliveryError: q.lastError,
          }));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    }

    const flushQueued = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const pending = getOutboxMessages(userId).filter((q) => q.senderId === user.id);
      for (const q of pending) {
        const safeReplyToId = toServerUuidOrNull(q.replyToId);
        const { data, error } = await supabase
          .from("messages")
          .insert({
            sender_id: q.senderId,
            recipient_id: q.recipientId,
            content: q.content,
            media_url: q.mediaUrl ?? null,
            media_type: q.mediaType ?? null,
            reply_to_id: safeReplyToId,
            reply_snippet: safeReplyToId ? (q.replySnippet ?? null) : null,
            expires_at: q.expiresAt ?? null,
          })
          .select("*")
          .single();
        if (error || !data) {
          markOutboxMessageAttempt(q.localId, error?.message);
          continue;
        }
        recordLocalIdMapping(q.localId, data.id);
        removeOutboxMessage(q.localId);
        setMsgs((rows) => {
          const hasLocal = rows.some((m) => m.id === q.localId);
          if (hasLocal) return rows.map((m) => (m.id === q.localId ? (data as Msg) : m));
          return rows.some((m) => m.id === data.id) ? rows : [...rows, data as Msg];
        });
      }
    };

    if (typeof navigator === "undefined" || navigator.onLine) {
      void flushQueued();
    }
    window.addEventListener("online", flushQueued);
    window.addEventListener("flick:system-resume", flushQueued);
    return () => {
      window.removeEventListener("online", flushQueued);
      window.removeEventListener("flick:system-resume", flushQueued);
    };
  }, [user?.id, userId]);

  const sendQuickReply = async (quickText: string, targetMsg: Msg) => {
    if (!user || !userId || !quickText.trim() || isSendingQuickReplyRef.current) return;
    if (blocked) {
      toast.error("You have blocked this user. Unblock to send.");
      return;
    }
    isSendingQuickReplyRef.current = true;
    const content = quickText.trim();
    const reply_to_id = toServerUuidOrNull(targetMsg.id);
    const rawQuickTarget = targetMsg.content ?? (targetMsg.media_type ? `📎 ${targetMsg.media_type}` : "media");
    const reply_snippet = reply_to_id
      ? (formatMusicSharePreview(rawQuickTarget) || rawQuickTarget).slice(0, 140)
      : null;
    const expires_at = disappearSec ? new Date(Date.now() + disappearSec * 1000).toISOString() : null;

    const optimistic: Msg = {
      id: `local-${crypto.randomUUID()}`,
      sender_id: user.id,
      recipient_id: userId,
      content,
      media_url: null,
      media_type: null,
      created_at: new Date().toISOString(),
      expires_at: expires_at ?? "",
      read_at: null,
      reply_to_id,
      reply_snippet,
    };

    setMsgs((rows) => [...rows, optimistic]);
    setQuickReplyMsgId(null);
    setRadialMenuMsgId(null);

    try {
      const { data, error } = await supabase
        .from("messages")
        .insert({
          sender_id: user.id,
          recipient_id: userId,
          content,
          reply_to_id,
          reply_snippet,
          expires_at,
        })
        .select("*")
        .single();

      if (error) {
        setMsgs((rows) => rows.filter((m) => m.id !== optimistic.id));
        toast.error(error.message);
        return;
      }

      recordLocalIdMapping(optimistic.id, data.id);
      setMsgs((rows) => rows.map((m) => (m.id === optimistic.id ? (data as Msg) : m)));

      notify({
        kind: "message",
        title: "New message",
        message: "You have a new message on Flick.",
        actor: {
          id: user.id,
          display_name: profile?.display_name || "User",
          handle: profile?.handle || "user",
          avatar_url: profile?.avatar_url ?? null,
        },
        data: {
          recipient_id: userId,
          senderId: user.id,
          conversation_id: userId,
        },
        recipients: [userId],
        url: `/messages/${user.id}`,
        dedupe_id: `message:${user.id}:${data.id}`,
      });

      void sendDmBroadcast(userId, "new-message", {
        id: data.id,
        sender_id: user.id,
        recipient_id: userId,
        content: content,
        media_type: null,
        media_url: null,
        senderName: profile?.display_name || profile?.handle || "Someone",
        senderHandle: profile?.handle || "user",
        senderAvatar: profile?.avatar_url,
      });

      window.dispatchEvent(new CustomEvent("flick:dm-unread-updated"));

      triggerUndoToast({
        message: "Message sent",
        onUndo: async () => {
          if (isValidUuid(data?.id)) {
            await supabase.from("messages").delete().eq("id", data.id);
            setMsgs((prev) => prev.filter((m) => m.id !== data.id));
          }
        },
      });
    } finally {
      setTimeout(() => {
        isSendingQuickReplyRef.current = false;
      }, 500);
    }
  };

  const onType = (v: string, skipAutocorrect = false) => {
    let finalVal = v;
    if (!skipAutocorrect) {
      const res = applySmartSpaceAutocorrect(text, v);
      if (res.corrected) {
        finalVal = res.newText;
        if (res.originalWord && res.correctedWord && res.undoText) {
          setAutocorrectUndo({
            originalWord: res.originalWord,
            correctedWord: res.correctedWord,
            undoText: res.undoText,
          });
        }
      } else if (v.length < text.length || v.trim().length === 0) {
        setAutocorrectUndo(null);
      }
    } else {
      setAutocorrectUndo(null);
    }
    setText(finalVal);
    textRef.current = finalVal;
    if (userId) {
      saveChatTextDraft(userId, finalVal);
    }
    if (!user || !userId) return;

    if (typingRoomId) {
      typingPresenceService.onKeystroke(typingRoomId, finalVal);
    }

    if (!v.trim()) {
      if (isActivelyTypingRef.current) {
        isActivelyTypingRef.current = false;
        emitTypingSignal(false);
      }
      if (typingInactivityTimerRef.current) {
        window.clearTimeout(typingInactivityTimerRef.current);
        typingInactivityTimerRef.current = null;
      }
      return;
    }

    const now = Date.now();
    if (!isActivelyTypingRef.current) {
      isActivelyTypingRef.current = true;
      lastSentTypingRef.current = now;
      emitTypingSignal(true);
    }

    if (typingInactivityTimerRef.current) {
      window.clearTimeout(typingInactivityTimerRef.current);
    }
    typingInactivityTimerRef.current = window.setTimeout(() => {
      isActivelyTypingRef.current = false;
      emitTypingSignal(false);
    }, 3500);
  };

  const uploadAndSend = async (
    f: File,
    type: "audio" | "file" | "image",
    isCameraSnap = false,
    options?: { caption?: string; hideFilenameCaption?: boolean; replyToMsg?: Msg | null },
  ) => {
    if (!user || !userId) return;
    if (blocked) {
      toast.error("You have blocked this user.");
      return;
    }
    if (f.size > 25 * 1024 * 1024) {
      toast.error("File over 25MB");
      return;
    }
    const detected =
      type === "audio"
        ? "audio"
        : f.type.startsWith("image/")
          ? "image"
          : f.type.startsWith("video/")
            ? "video"
            : f.type.startsWith("audio/")
              ? "audio"
              : "file";
    const isCameraFlick = isCameraSnap && (detected === "image" || detected === "video");
    const folder = [user.id, userId].sort().join("__");
    const safeUploadName = (f.name || `upload-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const cleanFileName = isCameraFlick
      ? `${CAMERA_FLICK_PREFIX}${crypto.randomUUID()}.${detected === "video" ? "mp4" : "jpg"}`
      : `dm-${crypto.randomUUID()}-${safeUploadName}`;
    const path = `${folder}/${cleanFileName}`;
    const customCaption = options?.caption?.trim();
    const displayContent = isCameraFlick
      ? cleanFileName
      : customCaption
        ? customCaption
        : options?.hideFilenameCaption
          ? ""
          : detected === "audio" && options && "durationSec" in options
            ? `Voice note · ${formatVoiceTime((options as { durationSec?: number }).durationSec || 0)}`
            : f.name;
    const replyTarget = options?.replyToMsg ?? null;
    const reply_to_id = toServerUuidOrNull(replyTarget?.id);
    const rawMediaReply = replyTarget?.content ?? (replyTarget?.media_type ? `📎 ${replyTarget.media_type}` : "media");
    const reply_snippet = reply_to_id && replyTarget
      ? (formatMusicSharePreview(rawMediaReply) || rawMediaReply).slice(0, 140)
      : null;
    const { error: e1 } = await supabase.storage
      .from("dm-media")
      .upload(path, f, { contentType: f.type || (detected === "image" ? "image/png" : "application/octet-stream") });
    if (e1) {
      toast.error(e1.message);
      return;
    }
    const url = path;
    const recordedDur =
      detected === "audio" && options && "durationSec" in options
        ? Number((options as { durationSec?: number }).durationSec || 0)
        : 0;
    if (recordedDur > 0) {
      rememberVoiceDuration(url, recordedDur);
    }
    const expires_at = disappearSec ? new Date(Date.now() + disappearSec * 1000).toISOString() : null;
    const optimistic: Msg = {
      id: `local-${crypto.randomUUID()}`,
      sender_id: user.id,
      recipient_id: userId,
      content: displayContent,
      media_url: url,
      media_type: detected,
      created_at: new Date().toISOString(),
      expires_at: expires_at ?? "",
      read_at: null,
      reply_to_id,
      reply_snippet,
    };
    setMsgs((rows) => [...rows, optimistic]);
    const { data, error } = await supabase
      .from("messages")
      .insert({
        sender_id: user.id,
        recipient_id: userId,
        content: displayContent,
        media_url: url,
        media_type: detected,
        expires_at,
        ...(reply_to_id ? { reply_to_id, reply_snippet } : {}),
      })
      .select("*")
      .single();
    if (error) {
      setMsgs((rows) => rows.filter((m) => m.id !== optimistic.id));
      toast.error(error.message);
      return;
    }
    recordLocalIdMapping(optimistic.id, data.id);
    setMsgs((rows) => rows.map((m) => (m.id === optimistic.id ? (data as Msg) : m)));
    notify({
      kind: "message",
      title: isCameraFlick ? "New Flick" : "New message",
      message: isCameraFlick ? "You have a new Flick." : "You have a new message on Flick.",
      actor: {
        id: user.id,
        display_name: profile?.display_name || "User",
        handle: profile?.handle || "user",
        avatar_url: profile?.avatar_url ?? null,
      },
      data: {
        recipient_id: userId,
        senderId: user.id,
        conversation_id: userId,
        is_camera_flick: isCameraFlick,
        media_type: detected,
      },
      recipients: [userId],
      url: `/messages/${user.id}`,
      dedupe_id: `message:${user.id}:${data.id}`,
    });

    // Direct broadcast on recipient's personal DM channel for instant in-app notch popup & push everywhere
    void sendDmBroadcast(userId, "new-message", {
      id: data.id,
      sender_id: user.id,
      recipient_id: userId,
      content: displayContent,
      media_type: detected,
      media_url: url,
      is_camera_flick: isCameraFlick,
      senderName: profile?.display_name || profile?.handle || "Someone",
      senderHandle: profile?.handle || "user",
      senderAvatar: profile?.avatar_url,
    });
  };

  const retryMicPermission = async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    } catch {
      return false;
    }
  };

  const togglePlayVnDraft = () => {
    if (!vnDraft) return;
    if (vnDraftPlaying) {
      if (vnAudioPlayerRef.current) {
        vnAudioPlayerRef.current.pause();
      }
      setVnDraftPlaying(false);
    } else {
      if (!vnAudioPlayerRef.current || vnAudioPlayerRef.current.src !== vnDraft.url) {
        if (vnAudioPlayerRef.current) {
          vnAudioPlayerRef.current.pause();
        }
        const audio = new Audio(vnDraft.url);
        audio.onended = () => setVnDraftPlaying(false);
        audio.onerror = () => setVnDraftPlaying(false);
        vnAudioPlayerRef.current = audio;
      }
      void vnAudioPlayerRef.current.play();
      setVnDraftPlaying(true);
    }
  };

  const discardVnDraft = async () => {
    if (vnAudioPlayerRef.current) {
      vnAudioPlayerRef.current.pause();
    }
    setVnDraftPlaying(false);
    if (userId) {
      await clearChatVnDraft(userId);
    }
    setVnDraft(null);
    toast("Voice note draft discarded");
  };

  const sendVnDraft = async () => {
    if (!userId || !vnDraft) return;
    if (vnAudioPlayerRef.current) {
      vnAudioPlayerRef.current.pause();
    }
    setVnDraftPlaying(false);
    setSendingVnDraft(true);
    try {
      const { extension } = getSupportedAudioMimeType();
      const file = new File([vnDraft.blob], `voice-${Date.now()}.${extension}`, {
        type: vnDraft.blob.type || "audio/webm",
      });
      await uploadAndSend(file, "audio");
      await clearChatVnDraft(userId);
      setVnDraft(null);
      toast.success("Voice note sent!");
    } catch (err) {
      toast.error("Failed to send voice note");
    } finally {
      setSendingVnDraft(false);
    }
  };

  const startVoiceRecording = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone API not available in this browser context.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const { mimeType } = getSupportedAudioMimeType();
      const options = mimeType ? { mimeType } : undefined;
      const rec = new MediaRecorder(stream, options);
      chunksRef.current = [];

      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      rec.start(250);
      recorderRef.current = rec;
      setRecording(true);
      isRecordingRef.current = true;
      setRecordSeconds(0);
      recordSecondsRef.current = 0;
      if (recordIntervalRef.current) clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          recordSecondsRef.current = s + 1;
          return s + 1;
        });
      }, 1000);

      setTimeout(() => {
        if (rec.state === "recording") {
          void stopAndDraftVoice();
        }
      }, 120000);
    } catch (err) {
      const info = classifyMicError(err);
      setMicErrorInfo(info);
      setMicModalOpen(true);
      toast.error(info.title, { description: info.message });
    }
  };

  const stopAndSendVoice = async () => {
    if (!userId || !recorderRef.current) return;
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
    const rec = recorderRef.current;

    rec.onstop = async () => {
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((t) => t.stop());
        audioStreamRef.current = null;
      }
      const recordedDurationSec = Math.max(1, recordSecondsRef.current || 1);
      const { mimeType, extension } = getSupportedAudioMimeType();
      const blob = new Blob(chunksRef.current, { type: mimeType || "audio/webm" });
      const file = new File([blob], `voice-${Date.now()}.${extension}`, {
        type: mimeType || "audio/webm",
      });
      await uploadAndSend(file, "audio", false, {
        durationSec: recordedDurationSec,
      } as { caption?: string; hideFilenameCaption?: boolean; replyToMsg?: Msg | null });
      await clearChatVnDraft(userId);
      setVnDraft(null);
      chunksRef.current = [];
      setRecording(false);
      isRecordingRef.current = false;
      setRecordSeconds(0);
      recordSecondsRef.current = 0;
    };

    if (rec.state !== "inactive") {
      rec.stop();
    }
  };

  const stopAndDraftVoice = async () => {
    if (!userId || !recorderRef.current) return;
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
    const rec = recorderRef.current;
    const dur = recordSecondsRef.current || 1;

    rec.onstop = async () => {
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((t) => t.stop());
        audioStreamRef.current = null;
      }
      const { mimeType } = getSupportedAudioMimeType();
      const blob = new Blob(chunksRef.current, { type: mimeType || "audio/webm" });
      await saveChatVnDraft(userId, blob, dur);
      const draft = await getChatVnDraft(userId);
      setVnDraft(draft);
      chunksRef.current = [];
      setRecording(false);
      isRecordingRef.current = false;
      setRecordSeconds(0);
      recordSecondsRef.current = 0;
      toast.success("Voice note saved as draft! It won't be lost when leaving.");
    };

    if (rec.state !== "inactive") {
      rec.stop();
    }
  };

  const cancelRecordingVoice = () => {
    if (recordIntervalRef.current) {
      clearInterval(recordIntervalRef.current);
      recordIntervalRef.current = null;
    }
    if (audioStreamRef.current) {
      audioStreamRef.current.getTracks().forEach((t) => t.stop());
      audioStreamRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    chunksRef.current = [];
    setRecording(false);
    isRecordingRef.current = false;
    setRecordSeconds(0);
    recordSecondsRef.current = 0;
  };

  const recordVoice = async () => {
    if (recording) {
      await stopAndSendVoice();
    } else {
      await startVoiceRecording();
    }
  };

  const setBackground = async (file: File) => {
    if (!user || !userId) return;
    const safeName = (file.name || `wallpaper-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${user.id}/bg-${crypto.randomUUID()}-${safeName}`;
    const { error: e1 } = await supabase.storage
      .from("media")
      .upload(path, file, { contentType: file.type || "image/jpeg" });
    if (e1) {
      toast.error(e1.message);
      return;
    }
    const url = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
    setBg(url);
    const { error } = await persistChatSettings(user.id, userId, { bg_url: url });
    if (error) {
      toast.error("Wallpaper saved locally — failed to sync to cloud");
      return;
    }
    toast.success("Chat background updated");
  };

  const updateDisappearing = async (sec: number | null) => {
    setDisappearSec(sec);
    setShowTimerMenu(false);
    if (!user || !userId) return;
    const { error } = await persistChatSettings(user.id, userId, { disappearing_seconds: sec });
    if (error) {
      toast.error("Timer saved locally — will sync when online");
      return;
    }
    const label = sec
      ? sec >= 86400
        ? `${sec / 86400}d`
        : sec >= 3600
          ? `${sec / 3600}h`
          : sec >= 60
            ? `${sec / 60}m`
            : `${sec}s`
      : null;
    toast.success(label ? `Disappearing messages set to ${label}` : "Disappearing messages off");
  };

  const addReaction = (msgId: string, emoji: string) => {
    setReactionsMap((prev) => {
      const msgReactions = prev[msgId] ? { ...prev[msgId] } : {};
      msgReactions[emoji] = (msgReactions[emoji] ?? 0) + 1;
      return { ...prev, [msgId]: msgReactions };
    });
    setActiveReactionMsgId(null);
    toast(`Reacted with ${emoji}`);
  };

  const copyToClipboard = (val: string, label = "Text") => {
    try {
      navigator.clipboard.writeText(val);
      toast.success(`${label} copied!`);
      triggerLightHaptic();
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const renderMessageContentWithLinks = (content: string, mine: boolean) => {
    const discoverPayload = parseDiscoverShareMessage(content);
    if (discoverPayload) {
      const cleaned = stripDiscoverShareToken(content);
      return (
        <div className="px-2.5 py-2 space-y-2">
          <DiscoverChatPreviewCard payload={discoverPayload} isSender={mine} />
          {cleaned && (
            <div className="px-1.5 break-words text-[14px] font-normal leading-relaxed select-text cursor-text text-inherit">
              {cleaned}
            </div>
          )}
        </div>
      );
    }

    const musicPayload = parseMusicShareMessage(content);
    const cleaned = musicPayload ? stripMusicShareToken(content) : content;
    const tokens = tokenizeMessageLinks(cleaned);

    if (musicPayload) {
      return (
        <div className="px-2.5 py-2 space-y-2">
          <MusicShareCard payload={musicPayload} compact />
          {cleaned && (
            <div className="px-1.5 break-words text-[14px] font-normal leading-relaxed select-text cursor-text text-inherit">
              {tokens.map((tok, i) =>
                tok.type === "link" ? (
                  <a
                    key={i}
                    href={tok.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`underline font-semibold ${
                      mine ? "text-current decoration-current/70" : "text-blue-500 dark:text-sky-400"
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {tok.display}
                  </a>
                ) : (
                  <span key={i}>{tok.value}</span>
                ),
              )}
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="px-4 py-2 break-words text-[14px] font-normal leading-relaxed select-text cursor-text text-inherit">
        {tokens.map((tok, i) => {
          if (tok.type === "link") {
            return (
              <span key={i} className="inline-flex items-center gap-1 my-0.5 max-w-full">
                <a
                  href={tok.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`underline font-semibold hover:opacity-80 transition inline-flex items-center gap-0.5 max-w-full ${
                    mine ? "text-current decoration-current/70" : "text-blue-500 dark:text-sky-400"
                  }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="truncate max-w-[220px]">{tok.display}</span>
                  <ExternalLink className="w-3 h-3 inline-block shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    copyToClipboard(tok.href, "Link");
                  }}
                  className="p-0.5 rounded hover:bg-black/15 transition opacity-75 hover:opacity-100 shrink-0"
                  title="Copy URL"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </span>
            );
          }
          return <span key={i}>{tok.value}</span>;
        })}
      </div>
    );
  };

  return (
    <div
      className="flex flex-col flex-1 h-full min-h-0 relative min-w-0 overflow-hidden bg-background"
      style={{
        fontFamily: FONT_MAP[fontFamily] ?? undefined,
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types || []).includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        const images = extractImagesFromDataTransfer(e.dataTransfer);
        if (images.length > 0) {
          e.preventDefault();
          stagePastedImages(images);
        }
      }}
    >
      <ChatBackground mode={effectiveBgMode} customUrl={bg} />

      {/* Pinned Top Navigation Header — sits structurally above the scrolling message stream so it never disappears or twitches */}
      <header className="shrink-0 relative z-30 bg-background/95 border-b border-border/80 px-2.5 sm:px-4 py-2 flex items-center justify-between gap-2 min-w-0 shadow-sm">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Link
            to="/messages"
            className="p-1.5 -ml-1 text-muted-foreground hover:text-foreground rounded-full hover:bg-secondary transition"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>

          <button
            onClick={() => setProfileOpen(true)}
            className="flex items-center gap-2.5 min-w-0 text-left group"
          >
            <div className="relative shrink-0">
              <Avatar url={other?.avatar_url} name={other?.display_name} size={38} ring={peerTyping} />
              {effectiveOnline && (
                <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-background animate-pulse" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="font-bold text-sm truncate group-hover:text-snap transition flex items-center gap-1.5">
                <span>{other?.display_name ?? "Direct Message"}</span>
                <span className="text-[10px] text-muted-foreground font-normal">@{other?.handle}</span>
              </div>
              <div className="text-[11px] flex items-center gap-1.5 leading-none mt-0.5">
                {activeTypers.length > 0 || peerTyping ? (
                  <FlickLivePresence
                    mode="typing"
                    name={activeTypers[0]?.display_name || other?.display_name || "Someone"}
                    avatarUrl={activeTypers[0]?.avatar_url ?? other?.avatar_url}
                    compact
                  />
                ) : isPeerLive ? (
                  <span className="text-rose-500 font-bold flex items-center gap-1 animate-pulse">
                    <Radio className="w-2.5 h-2.5" />
                    LIVE ON SPACE
                  </span>
                ) : peerRoom ? (
                  <span className="text-purple-400 font-bold flex items-center gap-1">
                    <Mic className="w-2.5 h-2.5 text-[#C5E863]" />
                    IN AUDIO ROOM
                  </span>
                ) : connectionState === "offline" ? (
                  <span className="text-rose-400 font-medium flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                    No internet
                  </span>
                ) : isPeerInChat ? (
                  <FlickLivePresence
                    mode="reading"
                    name={other?.display_name || "Someone"}
                    avatarUrl={other?.avatar_url}
                    compact
                  />
                ) : effectiveOnline ? (
                  <FlickLivePresence mode="online" compact />
                ) : (
                  <span className="text-muted-foreground/75 font-normal flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground/30" />
                    Offline
                  </span>
                )}
              </div>
            </div>
          </button>
        </div>

        {/* Top Header Actions — Call, Video, Mute & More always visible; extra quick icons on sm+ */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          {/* Audio Call */}
          <button
            type="button"
            onClick={() => handleStartCall("audio")}
            className="p-2 text-muted-foreground hover:text-snap hover:bg-secondary rounded-full transition cursor-pointer"
            title="Start voice call"
            aria-label="Voice call"
          >
            <Phone className="w-[18px] h-[18px]" />
          </button>

          {/* Video Call */}
          <button
            type="button"
            onClick={() => handleStartCall("video")}
            className="p-2 text-muted-foreground hover:text-snap hover:bg-secondary rounded-full transition cursor-pointer"
            title="Start video call"
            aria-label="Video call"
          >
            <Video className="w-[18px] h-[18px]" />
          </button>

          {/* Mute / Unmute Chat Notifications */}
          <button
            type="button"
            onClick={() => void toggleMuteChat()}
            className={`p-2 rounded-full border transition cursor-pointer ${
              chatMuted
                ? "text-amber-400 bg-amber-500/15 border-amber-500/30"
                : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary"
            }`}
            title={chatMuted ? "Unmute chat notifications" : "Mute chat notifications"}
            aria-label={chatMuted ? "Unmute chat" : "Mute chat"}
          >
            {chatMuted ? <BellOff className="w-[18px] h-[18px]" /> : <Bell className="w-[18px] h-[18px]" />}
          </button>

          {/* Disappearing Timer (shown directly on sm+ screens; also inside More menu) */}
          <div className="relative hidden sm:block">
            <button
              type="button"
              onClick={() => {
                setShowMoreMenu(false);
                setShowTimerMenu((v) => !v);
              }}
              className={`p-2 rounded-full border transition flex items-center gap-1 text-xs font-semibold cursor-pointer ${
                disappearSec
                  ? "bg-snap/20 text-snap border-snap/40"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary"
              }`}
              title="Disappearing timer"
              aria-label="Disappearing timer"
            >
              <Timer className="w-4 h-4" />
              {disappearSec && (
                <span className="text-[10px]">
                  {disappearSec >= 86400
                    ? `${disappearSec / 86400}d`
                    : disappearSec >= 3600
                      ? `${disappearSec / 3600}h`
                      : `${disappearSec}s`}
                </span>
              )}
            </button>

            <AnimatePresence>
              {showTimerMenu && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.94, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94, y: 4 }}
                  className="absolute right-0 mt-2 w-40 bg-popover border border-border rounded-2xl p-1.5 z-50 shadow-2xl"
                >
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border-b border-border/60">
                    Disappear timer
                  </div>
                  {DISAPPEAR_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => updateDisappearing(p.sec)}
                      className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                        disappearSec === p.sec
                          ? "bg-snap text-snap-foreground font-bold"
                          : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                      }`}
                    >
                      <span>{p.label}</span>
                      {disappearSec === p.sec && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Chat Background Wallpaper Picker (shown directly on sm+; also inside More menu) */}
          <div className="relative hidden sm:flex items-center">
            <button
              type="button"
              onClick={() => bgInputRef.current?.click()}
              className={`p-2 rounded-full border transition cursor-pointer ${
                bg
                  ? "text-snap bg-snap/20 border-snap/40"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary"
              }`}
              title={bg ? "Change chat wallpaper (Active)" : "Set chat wallpaper"}
              aria-label="Set chat background image"
            >
              <ImageIcon className="w-4 h-4" />
            </button>
          </div>

          {/* In-chat Search toggle (shown directly on md+; also inside More menu) */}
          <button
            type="button"
            onClick={() => {
              setShowSearch((v) => !v);
              if (showSearch) setSearchQuery("");
            }}
            className={`hidden md:grid place-items-center p-2 rounded-full border transition cursor-pointer ${
              showSearch
                ? "bg-snap text-snap-foreground border-snap/40"
                : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary"
            }`}
            title="Search in chat"
            aria-label="Search messages"
          >
            <Search className="w-4 h-4" />
          </button>

          {/* More Menu — guarantees Wallpaper, Search, Timer, Contact Info, and Settings are always reachable */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowTimerMenu(false);
                setShowMoreMenu((v) => !v);
              }}
              className={`p-2 rounded-full border transition cursor-pointer ${
                showMoreMenu
                  ? "bg-secondary text-foreground border-border"
                  : "text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary"
              }`}
              title="More options"
              aria-label="More chat options"
            >
              <MoreVertical className="w-[18px] h-[18px]" />
            </button>

            <AnimatePresence>
              {showMoreMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowMoreMenu(false)}
                    aria-hidden="true"
                  />
                  <motion.div
                    initial={{ opacity: 0, scale: 0.94, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.94, y: 4 }}
                    className="absolute right-0 mt-2 w-56 bg-popover border border-border rounded-2xl p-1.5 z-50 shadow-2xl space-y-0.5"
                  >
                    <div className="px-2.5 pt-1.5 pb-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1">
                        Chat Background
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(["doodles", "plain", "custom"] as ChatBgMode[]).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={async () => {
                              if (opt === "custom") {
                                setShowMoreMenu(false);
                                bgInputRef.current?.click();
                                return;
                              }
                              setShowMoreMenu(false);
                              setBgModePref(opt);
                              writeChatBgMode(userId, opt);
                              if (bg) {
                                setBg(null);
                                localStorage.removeItem(`flick:chat_bg:${userId}`);
                                if (user && userId) {
                                  await persistChatSettings(user.id, userId, { bg_url: null });
                                }
                              }
                              toast.success(opt === "doodles" ? "Flick Doodles active" : "Plain background active");
                            }}
                            className={`px-2 py-1 rounded-lg text-[10px] font-semibold capitalize transition cursor-pointer ${
                              effectiveBgMode === opt
                                ? "bg-snap text-snap-foreground"
                                : "bg-secondary text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                    {bg && (
                      <button
                        type="button"
                        onClick={async () => {
                          setShowMoreMenu(false);
                          setBg(null);
                          setBgModePref("doodles");
                          writeChatBgMode(userId, "doodles");
                          localStorage.removeItem(`flick:chat_bg:${userId}`);
                          if (user && userId) {
                            const { error } = await persistChatSettings(user.id, userId, { bg_url: null });
                            if (error) {
                              toast.error("Removed locally — cloud sync failed");
                              return;
                            }
                          }
                          toast.success("Reset to Flick Doodles");
                        }}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                      >
                        <X className="w-4 h-4 shrink-0" />
                        <span>Remove custom photo</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        void toggleMuteChat();
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      {chatMuted ? (
                        <Bell className="w-4 h-4 text-snap shrink-0" />
                      ) : (
                        <BellOff className="w-4 h-4 text-muted-foreground shrink-0" />
                      )}
                      <span>{chatMuted ? "Unmute notifications" : "Mute notifications"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowSearch((v) => !v);
                        if (showSearch) setSearchQuery("");
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <Search className="w-4 h-4 text-muted-foreground shrink-0" />
                      <span>Search in chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setProfileOpen(true);
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <Info className="w-4 h-4 text-muted-foreground shrink-0" />
                      <span>Contact info & media</span>
                    </button>
                    <div className="my-1 border-t border-border/60" />
                    <div className="px-3 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Disappearing timer
                    </div>
                    <div className="px-2 pb-1 flex flex-wrap gap-1">
                      {DISAPPEAR_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setShowMoreMenu(false);
                            void updateDisappearing(p.sec);
                          }}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            disappearSec === p.sec
                              ? "bg-snap text-snap-foreground font-bold"
                              : "bg-secondary text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <div className="my-1 border-t border-border/60" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowSettings(true);
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-foreground hover:bg-secondary transition cursor-pointer"
                    >
                      <Settings2 className="w-4 h-4 text-muted-foreground shrink-0" />
                      <span>Chat settings</span>
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>

          <input
            ref={bgInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && void setBackground(e.target.files[0])}
          />
        </div>
      </header>

      {/* Inline Flick Music Bar directly below contact profile header (non-overlaying) */}
      <InlineChatMusicBar />

      {/* Recipient Now Playing Activity Banner */}
      {recipientNowPlaying?.track && (
        <div className="bg-[#12141c]/90 border-b border-white/10 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0 backdrop-blur-md z-10 animate-fadeIn">
          <NowPlayingChatCard
            userName={recipientNowPlaying.userName}
            userAvatar={recipientNowPlaying.userAvatar}
            track={recipientNowPlaying.track}
            isPlaying={recipientNowPlaying.isPlaying}
            activeLyricLine={recipientNowPlaying.activeLyricLine}
          />
          <button
            type="button"
            onClick={() => setRecipientNowPlaying(null)}
            className="text-xs text-zinc-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Peer Live Stream Alert Banner */}
      {isPeerLive && peerLiveSession && (
        <div className="bg-rose-500/15 border-b border-rose-500/30 px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 backdrop-blur-md z-10 animate-fadeIn">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping shrink-0" />
            <div className="text-xs truncate">
              <span className="font-bold text-rose-400">{other?.display_name || "User"}</span>
              <span className="text-zinc-200 ml-1.5 font-normal truncate">is broadcasting live: "{peerLiveSession.title}"</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setWatchingLiveModal(peerLiveSession)}
            className="px-3 py-1 rounded-full bg-rose-600 hover:bg-rose-500 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shrink-0 cursor-pointer"
          >
            <Radio className="w-3 h-3 animate-pulse" />
            <span>Watch Live</span>
          </button>
        </div>
      )}

      {/* Peer Audio Room Alert Banner */}
      {!isPeerLive && peerRoom && (
        <div className="bg-purple-500/15 border-b border-purple-500/30 px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 backdrop-blur-md z-10 animate-fadeIn">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-pulse shrink-0" />
            <div className="text-xs truncate">
              <span className="font-bold text-purple-400">{other?.display_name || "User"}</span>
              <span className="text-zinc-200 ml-1.5 font-normal truncate">is in Audio Room: "{peerRoom.title}"</span>
            </div>
          </div>
          <Link
            to="/space?tab=rooms"
            className="px-3 py-1 rounded-full bg-purple-600 hover:bg-purple-500 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shrink-0"
          >
            <Mic className="w-3 h-3 text-[#C5E863]" />
            <span>Join Room</span>
          </Link>
        </div>
      )}
      <AnimatePresence>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="bg-card/95 backdrop-blur border-b border-border px-4 py-2 flex items-center gap-2 z-10 shrink-0"
          >
            <Search className="w-4 h-4 text-muted-foreground shrink-0" />
            <input
              autoFocus
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchMatchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchMatches.length > 0) {
                  e.preventDefault();
                  jumpToSearchMatch(searchMatchIdx + 1);
                }
              }}
              placeholder="Search in this conversation..."
              className="bg-transparent flex-1 text-sm outline-none text-foreground placeholder:text-muted-foreground"
            />
            {searchQuery && (
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-[11px] text-muted-foreground font-mono tabular-nums">
                  {searchMatches.length === 0
                    ? "0"
                    : `${Math.min(searchMatchIdx + 1, searchMatches.length)}/${searchMatches.length}`}
                </span>
                {searchMatches.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => jumpToSearchMatch(searchMatchIdx - 1)}
                      className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
                      aria-label="Previous match"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpToSearchMatch(searchMatchIdx + 1)}
                      className="p-1 rounded hover:bg-secondary text-muted-foreground hover:text-foreground"
                      aria-label="Next match"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            )}
            <button
              onClick={() => {
                setShowSearch(false);
                setSearchQuery("");
                setSearchMatchIdx(0);
              }}
              className="p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Message Stream */}
      <div
        ref={scrollContainerRef}
        className="flex-1 flex flex-col overflow-y-auto px-3 sm:px-5 py-4 space-y-2.5 min-h-0 overscroll-contain relative z-10"
        style={{ fontSize: `${fontScale}rem` }}
      >
        {/* Spacer that pushes message stream to bottom above the composer when few messages */}
        <div className="flex-1 min-h-2" />
        {msgs.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center py-16 text-muted-foreground space-y-3">
            <Avatar url={other?.avatar_url} name={other?.display_name} size={64} ring />
            <div>
              <h3 className="font-bold text-foreground text-base">{other?.display_name}</h3>
              <p className="text-xs text-muted-foreground">@{other?.handle}</p>
            </div>
            <p className="text-xs max-w-xs text-muted-foreground/80">
              Say hi or send a photo, voice note, or disappearing message.
            </p>
          </div>
        )}

        <AnimatePresence initial={false}>
          {msgs.map((m, idx) => {
            const mine = m.sender_id === user?.id;
            const prevMsg = idx > 0 ? msgs[idx - 1] : null;
            const nextMsg = idx < msgs.length - 1 ? msgs[idx + 1] : null;
            const prevIsCall = prevMsg ? Boolean(parseCallMessage(prevMsg.content)) : false;
            const nextIsCall = nextMsg ? Boolean(parseCallMessage(nextMsg.content)) : false;
            const isPrevSame = Boolean(prevMsg && !prevIsCall && prevMsg.sender_id === m.sender_id);
            const isNextSame = Boolean(nextMsg && !nextIsCall && nextMsg.sender_id === m.sender_id);
            const callEvent = parseCallMessage(m.content);
            if (callEvent) {
              const isOutgoing = callEvent.callerId === user?.id;
              const isMissed = callEvent.status === "missed" || callEvent.status === "cancelled";
              const isDeclined = callEvent.status === "declined";
              const Icon = isMissed
                ? PhoneMissed
                : isOutgoing
                  ? PhoneOutgoing
                  : PhoneIncoming;
              const durText = formatCallDuration(callEvent.durationSec);
              const label =
                callEvent.callType === "video" ? "Video call" : "Voice call";
              const detail = isMissed
                ? isOutgoing
                  ? "No answer"
                  : "Missed"
                : isDeclined
                  ? isOutgoing
                    ? "Declined"
                    : "Declined"
                  : durText || "Ended";
              const timeText = new Date(m.created_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              });

              return (
                <motion.div
                  key={m.id}
                  id={`msg-${m.id}`}
                  initial={{ opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  className="w-full flex justify-center py-1"
                >
                  <div
                    className={`inline-flex items-center gap-3 px-3.5 py-2 rounded-2xl border backdrop-blur-md text-xs shadow-md ${
                      isMissed && !isOutgoing
                        ? "bg-card/90 border-rose-500/40"
                        : "bg-card/90 border-border/80"
                    }`}
                  >
                    <span
                      className={`w-8 h-8 rounded-xl grid place-items-center shrink-0 ${
                        isMissed && !isOutgoing
                          ? "bg-rose-500/20 text-rose-500"
                          : "bg-secondary text-snap"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 leading-tight">
                      <div className="font-bold text-foreground flex items-center gap-1.5">
                        <span>{isMissed && !isOutgoing ? `Missed ${label.toLowerCase()}` : label}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                        <span className={isMissed && !isOutgoing ? "text-rose-500 font-semibold" : ""}>
                          {detail}
                        </span>
                        <span>·</span>
                        <span>{timeText}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleStartCall(callEvent.callType)}
                      className="ml-1 px-2.5 py-1.5 rounded-xl bg-secondary hover:bg-snap hover:text-snap-foreground text-foreground font-bold text-[11px] transition shrink-0 flex items-center gap-1"
                      title={`Call back (${callEvent.callType})`}
                    >
                      {callEvent.callType === "video" ? (
                        <Video className="w-3.5 h-3.5" />
                      ) : (
                        <Phone className="w-3.5 h-3.5" />
                      )}
                      <span>Call back</span>
                    </button>
                  </div>
                </motion.div>
              );
            }

            const reactions = reactionsMap[m.id];
            const deletedForEveryone = isMessageDeletedForEveryone(m);

            const openMsgMenu = (target: Msg, anchor: { x: number; y: number } | null) => {
              void triggerLightHaptic();
              setActiveReactionMsgId(null);
              setQuickReplyMsgId(null);
              setRadialMenuMsgId(null);
              setContextMenuAnchor(anchor);
              setContextMenuMsg(target);
            };

            const clearLongPress = () => {
              if (longPressTimerRef.current !== null) {
                window.clearTimeout(longPressTimerRef.current);
                longPressTimerRef.current = null;
              }
              longPressStartRef.current = null;
            };

            const bubbleCorners = mine
              ? `${isPrevSame ? "rounded-tr-md" : "rounded-tr-3xl"} ${
                  isNextSame ? "rounded-br-md" : "rounded-br-md"
                } rounded-l-3xl`
              : `${isPrevSame ? "rounded-tl-md" : "rounded-tl-3xl"} ${
                  isNextSame ? "rounded-bl-md" : "rounded-bl-md"
                } rounded-r-3xl`;

            return (
              <motion.div
                key={m.id}
                id={`msg-${m.id}`}
                layout="position"
                initial={{ opacity: 0, y: 20, scale: 0.78 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.86, y: -6 }}
                transition={{
                  type: "spring",
                  stiffness: 460,
                  damping: 28,
                  mass: 0.72,
                  layout: { type: "spring", stiffness: 380, damping: 30 },
                }}
                style={{ transformOrigin: mine ? "bottom right" : "bottom left" }}
                className={`flex flex-col w-full group ${mine ? "items-end" : "items-start"} ${
                  isPrevSame ? "!mt-1" : "!mt-3"
                }`}
              >
                <SwipeToReplyBubble
                  direction={mine ? "left" : "right"}
                  disabled={deletedForEveryone}
                  onReply={() => setReplyTo(m)}
                >
                {/* Replying quote badge (supports WhatsApp-style deep-linked Story Reply card!) */}
                {!deletedForEveryone && m.reply_snippet && (() => {
                  const storyMeta = parseStoryReplySnippet(m.reply_snippet);
                  if (storyMeta) {
                    return (
                      <button
                        type="button"
                        onClick={() => navigate(storyDeepLinkPath(storyMeta.storyId))}
                        className="text-left max-w-[88%] sm:max-w-[74%] mb-1.5 p-2 rounded-2xl bg-card/95 border border-snap/35 hover:border-snap/70 flex items-center gap-2.5 shadow-sm transition active:scale-[0.99] cursor-pointer"
                      >
                        <div className="w-1 h-9 rounded-full bg-snap shrink-0" />
                        {storyMeta.thumbUrl && (
                          <img
                            src={storyMeta.thumbUrl}
                            alt="Story"
                            className="w-9 h-9 rounded-lg object-cover shrink-0 border border-white/10"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-snap truncate">
                            {storyMeta.authorHandle
                              ? `Replied to @${storyMeta.authorHandle}'s story`
                              : "Replied to story"}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate">
                            {storyMeta.caption || "Tap to view story"}
                          </div>
                        </div>
                      </button>
                    );
                  }
                  if (!m.reply_to_id) {
                    return (
                      <div className="max-w-[88%] sm:max-w-[74%] mb-1 px-2.5 py-0.5 rounded-full bg-secondary/90 border border-border text-[10px] font-medium text-muted-foreground">
                        {m.reply_snippet}
                      </div>
                    );
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const el = document.getElementById(`msg-${m.reply_to_id}`);
                        if (el) {
                          scrollElementIntoStreamCenter(el);
                          el.classList.add("ring-2", "ring-snap");
                          setTimeout(() => el.classList.remove("ring-2", "ring-snap"), 1200);
                        } else {
                          toast.info("Original message is outside loaded history");
                        }
                      }}
                      className={`text-left max-w-[88%] sm:max-w-[74%] mb-1 px-3 py-1 rounded-2xl text-[11px] truncate flex items-center gap-1.5 cursor-pointer ${
                        mine ? "bg-snap/15 text-snap border border-snap/25" : "bg-secondary/95 text-muted-foreground border border-border"
                      }`}
                    >
                      <Reply className="w-3 h-3 shrink-0" />
                      <span className="truncate">{formatMusicSharePreview(m.reply_snippet) || m.reply_snippet}</span>
                    </button>
                  );
                })()}

                <div
                  className={`relative flex items-end gap-2.5 w-full max-w-[88%] sm:max-w-[74%] ${
                    mine ? "justify-end" : "justify-start"
                  }`}
                >
                  {/* Left Avatar shown on last message of an incoming burst */}
                  {!mine && (
                    <div className={`relative shrink-0 mb-0.5 w-9 ${isNextSame ? "opacity-0 pointer-events-none" : ""}`}>
                      <div className="relative">
                        <Avatar url={other?.avatar_url} name={other?.display_name} size={36} />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRadialMenuMsgId((curr) => (curr === m.id ? null : m.id));
                          }}
                          className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-snap text-black flex items-center justify-center shadow-md hover:scale-110 active:scale-95 transition"
                          title="Quick actions"
                        >
                          <Plus className="w-3 h-3 stroke-[3]" />
                        </button>
                      </div>

                      {/* Radial / Quick Dock Menu when '+' is tapped */}
                      <AnimatePresence>
                        {radialMenuMsgId === m.id && (
                          <motion.div
                            initial={{ opacity: 0, scale: 0.85, y: 10 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.85, y: 10 }}
                            className="absolute left-0 bottom-12 z-40 bg-[#14161f]/95 backdrop-blur-2xl border border-white/20 p-2 rounded-2xl shadow-2xl flex items-center gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setRadialMenuMsgId(null);
                                cameraRef.current?.click();
                              }}
                              className="p-2 rounded-xl bg-white/10 hover:bg-snap hover:text-black text-white transition flex flex-col items-center gap-0.5"
                              title="Camera Snap"
                            >
                              <Camera className="w-4 h-4" />
                              <span className="text-[9px] font-semibold">Snap</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRadialMenuMsgId(null);
                                fileRef.current?.click();
                              }}
                              className="p-2 rounded-xl bg-white/10 hover:bg-snap hover:text-black text-white transition flex flex-col items-center gap-0.5"
                              title="Send File"
                            >
                              <Paperclip className="w-4 h-4" />
                              <span className="text-[9px] font-semibold">File</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                addReaction(m.id, "🔥");
                                setRadialMenuMsgId(null);
                              }}
                              className="p-2 rounded-xl bg-white/10 hover:bg-snap hover:text-black text-white transition flex flex-col items-center gap-0.5"
                              title="Flame"
                            >
                              <Flame className="w-4 h-4 text-orange-400" />
                              <span className="text-[9px] font-semibold">Flame</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRadialMenuMsgId(null);
                                setQuickReplyMsgId((c) => (c === m.id ? null : m.id));
                              }}
                              className="p-2 rounded-xl bg-white/10 hover:bg-snap hover:text-black text-white transition flex flex-col items-center gap-0.5"
                              title="Quick Reply"
                            >
                              <Zap className="w-4 h-4 text-snap" />
                              <span className="text-[9px] font-semibold">Quick</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTo(m);
                                setRadialMenuMsgId(null);
                              }}
                              className="p-2 rounded-xl bg-white/10 hover:bg-snap hover:text-black text-white transition flex flex-col items-center gap-0.5"
                              title="Reply"
                            >
                              <Reply className="w-4 h-4" />
                              <span className="text-[9px] font-semibold">Reply</span>
                            </button>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* Left Action for Mine (More, Copy, Quick Reply & Quote Reply) */}
                  {mine && (
                    <div className="hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0">
                      <button
                        type="button"
                        onClick={(e) => openMsgMenu(m, { x: e.clientX, y: e.clientY })}
                        className="p-1.5 text-muted-foreground hover:text-foreground rounded-full transition"
                        title="Message actions"
                        aria-label="Message actions"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      {!deletedForEveryone && m.content && (
                        <button
                          type="button"
                          onClick={() => copyToClipboard(m.content || "", "Message")}
                          className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition"
                          title="Copy text"
                          aria-label="Copy text"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setQuickReplyMsgId((curr) => (curr === m.id ? null : m.id))}
                        className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition"
                        title="Quick reply"
                        aria-label="Quick reply"
                      >
                        <Zap className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setReplyTo(m)}
                        className="p-1.5 text-muted-foreground hover:text-foreground rounded-full transition"
                        title="Quote reply"
                        aria-label="Reply"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Quick Replies Bar Popup */}
                  <AnimatePresence>
                    {quickReplyMsgId === m.id && (
                      <QuickRepliesBar
                        onSelect={(replyText) => sendQuickReply(replyText, m)}
                        onClose={() => setQuickReplyMsgId(null)}
                        align={mine ? "right" : "left"}
                      />
                    )}
                  </AnimatePresence>

                  {/* Message Bubble - Grouped pill stack with long-press & right-click action menu */}
                  <div
                    onDoubleClick={() => {
                      if (!deletedForEveryone) {
                        setActiveReactionMsgId((curr) => (curr === m.id ? null : m.id));
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      clearLongPress();
                      openMsgMenu(m, { x: e.clientX, y: e.clientY });
                    }}
                    onTouchStart={(e) => {
                      if (e.touches.length !== 1) return;
                      const t = e.touches[0];
                      clearLongPress();
                      longPressStartRef.current = { x: t.clientX, y: t.clientY };
                      longPressTimerRef.current = window.setTimeout(() => {
                        longPressTimerRef.current = null;
                        openMsgMenu(m, null);
                      }, 480);
                    }}
                    onTouchMove={(e) => {
                      if (!longPressStartRef.current || e.touches.length !== 1) {
                        clearLongPress();
                        return;
                      }
                      const t = e.touches[0];
                      if (
                        Math.abs(t.clientX - longPressStartRef.current.x) > 10 ||
                        Math.abs(t.clientY - longPressStartRef.current.y) > 10
                      ) {
                        clearLongPress();
                      }
                    }}
                    onTouchEnd={clearLongPress}
                    onTouchCancel={clearLongPress}
                    className={`min-w-[84px] max-w-full overflow-hidden transition-all duration-200 border ${bubbleCorners} ${
                      mine
                        ? "dm-bubble-outgoing border-white/10"
                        : "dm-bubble-incoming border-border/80"
                    }`}
                  >
                    {/* Header inside bubble: show cleanly on first message of a sender burst */}
                    {!isPrevSame && (
                      <div className="flex items-center justify-between px-4 pt-2 pb-0.5 gap-4">
                        <span className={`text-[11px] font-bold tracking-tight ${mine ? "text-snap" : "opacity-90"}`}>
                          {mine ? "You" : other?.display_name || "Friend"}
                        </span>
                        <span className="text-[10px] opacity-60">
                          {new Date(m.created_at).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    )}
                    {isPrevSame && <div className="pt-1.5" />}

                    {/* Deleted-for-everyone neutral placeholder */}
                    {deletedForEveryone ? (
                      <div className="px-4 py-2 flex items-center gap-2 text-xs italic opacity-70 select-none">
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        <span>{DELETED_MESSAGE_PLACEHOLDER}</span>
                      </div>
                    ) : (
                    <>
                    {/* Media Render */}
                    {m.media_url && !mediaSrc(m.media_url) ? (
                      <div className="px-4 py-3 text-xs text-muted-foreground animate-pulse">Loading media…</div>
                    ) : m.media_type === "fashion_look" ? (
                      <FashionLookCard content={m.content || "{}"} mediaUrl={m.media_url} mine={mine} />
                    ) : m.media_type === "audio" && mediaSrc(m.media_url) ? (
                      <div className="px-3.5 py-2">
                        <VoiceMessage
                          src={mediaSrc(m.media_url)!}
                          mine={mine}
                          senderName={mine ? "You" : (other?.display_name || (other?.handle ? `@${other.handle}` : "Voice Note"))}
                          senderAvatar={mine ? profile?.avatar_url : other?.avatar_url}
                          durationSec={parseVoiceDurationFromContent(m.content) || undefined}
                        />
                      </div>
                    ) : m.media_type === "image" && mediaSrc(m.media_url) ? (
                      <div className="px-2 pt-1 pb-1">
                        <div
                          onClick={() =>
                            setMediaModal({
                              url: mediaSrc(m.media_url)!,
                              type: "image",
                              senderName: mine ? "You" : other?.display_name,
                              timestamp: m.created_at,
                            })
                          }
                          className="block relative group/img overflow-hidden rounded-2xl cursor-pointer"
                        >
                          <img
                            src={mediaSrc(m.media_url)!}
                            alt={m.content ?? "image"}
                            className="max-h-80 w-full object-cover rounded-2xl hover:scale-[1.02] transition duration-300"
                            loading="lazy"
                          />
                          <div className="absolute inset-0 bg-black/25 opacity-0 group-hover/img:opacity-100 transition flex items-center justify-center gap-2">
                            <span className="p-2 bg-black/60 rounded-full text-white backdrop-blur">
                              <ZoomIn className="w-4 h-4" />
                            </span>
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                void downloadMedia(mediaSrc(m.media_url)!, undefined, "image");
                              }}
                              className="p-2 bg-black/60 rounded-full text-white backdrop-blur hover:bg-snap hover:text-black transition"
                              title="Download to device"
                            >
                              <Download className="w-4 h-4" />
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : m.media_type === "video" && mediaSrc(m.media_url) ? (
                      <div className="px-2 pt-1 pb-1">
                        <div className="relative group/vid rounded-2xl overflow-hidden">
                          <video
                            src={mediaSrc(m.media_url)!}
                            controls
                            className="max-h-80 w-full bg-black rounded-2xl"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setMediaModal({
                                url: mediaSrc(m.media_url)!,
                                type: "video",
                                senderName: mine ? "You" : other?.display_name,
                                timestamp: m.created_at,
                              })
                            }
                            className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 text-white hover:bg-black/80 transition backdrop-blur opacity-0 group-hover/vid:opacity-100"
                            title="Expand video"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : mediaSrc(m.media_url) ? (
                      /* Sleek Attachment Card matching Joker.psd mockup */
                      <div className="px-3 py-1.5">
                        <div className="bg-[#12141c] text-white p-3 rounded-2xl flex items-center justify-between gap-3 shadow-lg border border-white/10">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0 border border-white/10 text-snap">
                              <Paperclip className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold truncate text-white">
                                {m.content || "Attached Document.flick"}
                              </div>
                              <div className="text-[10px] text-zinc-400 mt-0.5 flex items-center gap-2">
                                <span>Media File</span>
                                <span>•</span>
                                <span className="text-snap font-medium">Ready</span>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => void downloadMedia(mediaSrc(m.media_url)!, m.content || undefined)}
                            className="w-8 h-8 rounded-full bg-[#22c55e] text-black flex items-center justify-center hover:scale-110 active:scale-95 transition shadow-md shadow-emerald-900/40 shrink-0"
                            title="Download file"
                          >
                            <Download className="w-4 h-4 stroke-[2.5]" />
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Text Content */}
                    {m.content && m.media_type !== "image" && m.media_type !== "video" && m.media_type !== "audio" && m.media_type !== "fashion_look" && (
                      renderMessageContentWithLinks(m.content, mine)
                    )}

                    {/* Media Caption */}
                    {(m.media_type === "image" || m.media_type === "video") && getDisplayMediaCaption(m.content) && (
                      <div className="px-4 py-1.5 text-xs opacity-85">{getDisplayMediaCaption(m.content)}</div>
                    )}

                    </>
                    )}

                    {/* Bottom Metadata: Edited Label & Read Status Indicator */}
                    <div
                      className={`flex items-center justify-end gap-1.5 px-3 pb-1.5 text-[10px] ${
                        mine ? "text-snap/85" : "opacity-60"
                      }`}
                    >
                      {!deletedForEveryone && m.edited_at && (
                        <span className="text-[9px] italic opacity-75">Edited</span>
                      )}
                      {mine && !deletedForEveryone && (
                        <span className="flex items-center gap-1">
                          {m.deliveryState === "failed" ? (
                            <>
                              <span className="text-[9px] font-semibold text-rose-400">Failed</span>
                              <button
                                type="button"
                                onClick={() => void retryOutboxMessage(m)}
                                className="inline-flex items-center gap-0.5 text-[9px] font-bold text-snap hover:underline"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>Retry</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => discardOutboxMessage(m.id)}
                                className="text-[9px] text-zinc-400 hover:text-rose-400"
                                title="Remove unsent message"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </>
                          ) : m.deliveryState === "queued" ? (
                            <>
                              <Clock className="w-2.5 h-2.5 text-amber-400" />
                              <span className="text-[9px] font-medium text-amber-400">Queued</span>
                            </>
                          ) : m.deliveryState === "sending" ? (
                            <span className="text-[9px] text-zinc-400">Sending…</span>
                          ) : myReadReceipts && m.read_at ? (
                            <span
                              title="Read"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/50 text-sky-300 shadow-sm"
                            >
                              <span className="text-[9px] font-bold tracking-tight text-white">Read</span>
                              <CheckCheck className="w-3.5 h-3.5 text-[#38bdf8] stroke-[2.6]" />
                            </span>
                          ) : (
                            <span
                              title="Sent"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/35 text-zinc-100"
                            >
                              <span className="text-[9px] font-medium opacity-90">Sent</span>
                              <Check className="w-3 h-3 stroke-[2.4]" />
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Action for Peer (More, Copy, Quick Reply & Quote Reply) */}
                  {!mine && (
                    <div className="hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition shrink-0">
                      <button
                        type="button"
                        onClick={(e) => openMsgMenu(m, { x: e.clientX, y: e.clientY })}
                        className="p-1.5 text-muted-foreground hover:text-foreground rounded-full transition"
                        title="Message actions"
                        aria-label="Message actions"
                      >
                        <MoreHorizontal className="w-3.5 h-3.5" />
                      </button>
                      {!deletedForEveryone && m.content && (
                        <button
                          type="button"
                          onClick={() => copyToClipboard(m.content || "", "Message")}
                          className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition"
                          title="Copy text"
                          aria-label="Copy text"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setQuickReplyMsgId((curr) => (curr === m.id ? null : m.id))}
                        className="p-1.5 text-muted-foreground hover:text-snap rounded-full transition"
                        title="Quick reply"
                        aria-label="Quick reply"
                      >
                        <Zap className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setReplyTo(m)}
                        className="p-1.5 text-muted-foreground hover:text-foreground rounded-full transition"
                        title="Quote reply"
                        aria-label="Reply"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Floating Quick Reaction Toolbar */}
                  <AnimatePresence>
                    {activeReactionMsgId === m.id && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.8, y: 10 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.8, y: 10 }}
                        className={`absolute -top-10 z-30 card-glass rounded-full px-2 py-1 flex items-center gap-1.5 shadow-2xl border border-white/20 ${
                          mine ? "right-0" : "left-0"
                        }`}
                      >
                        {QUICK_REACTION_EMOJIS.map((e) => (
                          <button
                            key={e}
                            onClick={() => addReaction(m.id, e)}
                            className="hover:scale-125 transition text-base p-1"
                          >
                            {e}
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Attached Reactions Pills with spring pop-in */}
                {reactions && Object.keys(reactions).length > 0 && (
                  <div className={`flex gap-1 -mt-2 relative z-20 ${mine ? "mr-2" : "ml-12"}`}>
                    <AnimatePresence>
                      {Object.entries(reactions).map(([emoji, count]) => (
                        <motion.span
                          key={emoji}
                          initial={{ scale: 0, rotate: -14, y: 6 }}
                          animate={{ scale: 1, rotate: 0, y: 0 }}
                          exit={{ scale: 0 }}
                          transition={{ type: "spring", stiffness: 520, damping: 22 }}
                          className="bg-card border border-border rounded-full px-2 py-0.5 text-[11px] shadow-md flex items-center gap-1"
                        >
                          <span>{emoji}</span>
                          {count > 1 && <span className="font-bold text-muted-foreground">{count}</span>}
                        </motion.span>
                      ))}
                    </AnimatePresence>
                  </div>
                )}
                </SwipeToReplyBubble>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {/* In-chat presence peek */}
        <ChatPresencePeek
          inChatUsers={inChatUsers}
          defaultAvatarUrl={other?.avatar_url}
          defaultName={other?.display_name}
        />

        {/* Snapchat-style typing bubble */}
        <TypingBubble
          typers={
            activeTypers.length > 0
              ? activeTypers
              : peerTyping
              ? [
                  {
                    sender_id: other?.id || "peer",
                    display_name: other?.display_name,
                    avatar_url: other?.avatar_url,
                    lastSeenAt: Date.now(),
                  },
                ]
              : []
          }
          defaultAvatarUrl={other?.avatar_url}
          defaultName={other?.display_name}
        />

        <div ref={endRef} />
      </div>

      {/* Inline Edit Message Banner */}
      {editingMsg && (
        <div className="px-4 py-2.5 bg-card border-t border-snap/40 flex flex-col gap-2 text-xs z-30">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-snap font-bold text-[11px]">
              <Pencil className="w-3.5 h-3.5 shrink-0" />
              <span>Edit message</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingMsg(null);
                setEditingText("");
              }}
              className="p-1 text-muted-foreground hover:text-foreground rounded-lg transition"
              aria-label="Cancel editing"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!user || !userId || !editingMsg || savingEdit) return;
              if (!canEditMessage(editingMsg, user.id)) {
                toast.error("The 5-minute edit window has expired.");
                setEditingMsg(null);
                setEditingText("");
                return;
              }
              const trimmed = editingText.trim();
              if (!trimmed) {
                toast.error("Message cannot be empty.");
                return;
              }
              if (trimmed === (editingMsg.content || "").trim()) {
                setEditingMsg(null);
                setEditingText("");
                return;
              }
              setSavingEdit(true);
              const target = editingMsg;
              const { data, error } = await editDmMessage({
                messageId: target.id,
                newContent: trimmed,
                peerId: userId,
                senderId: user.id,
              });
              setSavingEdit(false);
              if (error) {
                toast.error(error);
                return;
              }
              const editedAt =
                (data as { edited_at?: string } | null)?.edited_at || new Date().toISOString();
              setMsgs((prev) =>
                prev.map((row) =>
                  row.id === target.id ? { ...row, content: trimmed, edited_at: editedAt } : row,
                ),
              );
              setEditingMsg(null);
              setEditingText("");
              window.dispatchEvent(
                new CustomEvent("flick:message-edited", {
                  detail: { id: target.id, content: trimmed, edited_at: editedAt },
                }),
              );
              toast.success("Message edited");
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              autoFocus
              value={editingText}
              onChange={(e) => setEditingText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setEditingMsg(null);
                  setEditingText("");
                }
              }}
              placeholder="Update your message…"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-secondary border border-border text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
            />
            <button
              type="button"
              onClick={() => {
                setEditingMsg(null);
                setEditingText("");
              }}
              className="px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-semibold text-foreground transition shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit || !editingText.trim()}
              className="px-3.5 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:brightness-105 disabled:opacity-50 transition shrink-0"
            >
              {savingEdit ? "Saving…" : "Save"}
            </button>
          </form>
        </div>
      )}

      {/* Reply Quote Banner */}
      {!editingMsg && replyTo && (
        <div className="px-4 py-2 bg-secondary/90 backdrop-blur border-t border-border flex items-center gap-2.5 text-xs">
          <div className="w-0.5 self-stretch rounded-full bg-snap shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold text-snap truncate flex items-center gap-1">
              <Reply className="w-3 h-3 shrink-0" />
              <span>
                Replying to {replyTo.sender_id === user?.id ? "yourself" : other?.display_name || "message"}
              </span>
            </div>
            <div className="text-xs text-foreground/85 truncate">
              {replyTo.content
                ? replyTo.content.slice(0, 90)
                : replyTo.media_type === "image"
                  ? "Photo"
                  : replyTo.media_type === "video"
                    ? "Video"
                    : replyTo.media_type === "audio"
                      ? "Voice note"
                      : "Attachment"}
            </div>
          </div>
          <button
            onClick={() => setReplyTo(null)}
            className="p-1 text-muted-foreground hover:text-foreground shrink-0"
            aria-label="Cancel reply"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full Emoji Keyboard Tray — elevated above stream and composer so it never underlays */}
      <AnimatePresence>
        {showEmojiPicker && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="shrink-0 border-t border-border bg-card p-2 flex justify-center shadow-2xl relative z-50 max-h-[46dvh] overflow-hidden"
          >
            <FullEmojiPicker
              onSelectEmoji={(e) => {
                setText((prev) => prev + e);
              }}
              onClose={() => setShowEmojiPicker(false)}
              height={300}
              width="100%"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Unsent Voice Note Draft Bar */}
      <AnimatePresence>
        {vnDraft && (
          <motion.div
            initial={{ opacity: 0, y: 10, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, y: 10, height: 0 }}
            className="shrink-0 z-20 mx-3 sm:mx-4 mb-1.5 p-2.5 rounded-2xl bg-card/95 border border-amber-500/40 backdrop-blur-xl flex items-center justify-between gap-3 shadow-lg"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={togglePlayVnDraft}
                className="w-9 h-9 rounded-full bg-amber-400 text-black flex items-center justify-center hover:scale-105 active:scale-95 transition shrink-0 shadow"
                title={vnDraftPlaying ? "Pause voice note preview" : "Play voice note draft"}
              >
                {vnDraftPlaying ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-amber-500 dark:text-amber-300 flex items-center gap-1">
                    <Mic className="w-3.5 h-3.5 text-amber-400" />
                    <span>Voice Draft</span>
                  </span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-600 dark:text-amber-300 font-mono font-bold">
                    {Math.floor(vnDraft.duration / 60)}:{String(vnDraft.duration % 60).padStart(2, "0")}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground truncate">Saved draft · ready to send</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={discardVnDraft}
                className="p-2 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 rounded-full transition"
                title="Discard voice draft"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={sendVnDraft}
                disabled={sendingVnDraft}
                className="px-3.5 py-1.5 rounded-full bg-amber-400 text-black text-xs font-extrabold flex items-center gap-1.5 hover:brightness-110 active:scale-95 transition shadow-sm disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Send</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pasted Image Preview Strip */}
      <AnimatePresence>
        {pendingImages.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, y: 8, height: 0 }}
            className="shrink-0 z-20 mx-3 sm:mx-4 mb-1.5 px-3 py-2 rounded-2xl bg-card/95 border border-border/80 backdrop-blur-xl shadow-lg"
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground truncate">
                  {pendingImages.length === 1
                    ? `Pasted image · ${formatBytesShort(pendingImages[0].file.size)}`
                    : `${pendingImages.length} pasted images`}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  Add a caption or press Send
                </p>
              </div>
              <button
                type="button"
                onClick={clearPendingImages}
                className="p-1.5 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 rounded-full transition shrink-0"
                title="Remove pasted images"
                aria-label="Remove pasted images"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {pendingImages.map((item) => (
                <div
                  key={item.id}
                  className="relative shrink-0 w-16 h-16 rounded-xl overflow-hidden border border-border bg-secondary"
                >
                  <img
                    src={item.url}
                    alt="Pasted preview"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removePendingImage(item.id)}
                    aria-label="Remove pasted image"
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-black transition"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live Auto-Correct & Spelling Suggestions Bar */}
      <AutocorrectBar
        currentText={text}
        onApplyCorrection={(updated) => onType(updated, true)}
        undoInfo={autocorrectUndo}
        onUndo={() => {
          if (!autocorrectUndo) return;
          onType(autocorrectUndo.undoText, true);
          setAutocorrectUndo(null);
        }}
      />

      {/* Signature Unique Flick Bottom Composer (memoized & flush above soft keyboard) */}
      <FlickChatComposer
        text={text}
        onTextChange={(val) => onType(val)}
        onBlur={() => {
          if (typingRoomId) typingPresenceService.onComposerBlur(typingRoomId);
          emitTypingSignal(false);
        }}
        onSubmit={() => void send()}
        avatarUrl={profile?.avatar_url}
        avatarName={profile?.display_name || user?.email}
        showEmojiPicker={showEmojiPicker}
        onToggleEmojiPicker={() => setShowEmojiPicker((v) => !v)}
        onAttachFile={(file) => void uploadAndSend(file, "file")}
        onAttachFiles={async (files) => {
          for (const f of files) {
            const kind: "image" | "audio" | "file" = f.type.startsWith("image/")
              ? "image"
              : f.type.startsWith("audio/")
                ? "audio"
                : "file";
            await uploadAndSend(f, kind);
          }
          if (files.length > 1) {
            toast.success(`Sent ${files.length} files`);
          }
        }}
        onCapturePhoto={(file) => void uploadAndSend(file, "image", true)}
        onPasteImages={stagePastedImages}
        hasPendingMedia={pendingImages.length > 0}
        recording={recording}
        recordSeconds={recordSeconds}
        onStartRecord={() => void recordVoice()}
        onCancelRecord={cancelRecordingVoice}
        onDraftVoice={stopAndDraftVoice}
        onSendVoice={stopAndSendVoice}
        inputRef={composerInputRef}
      />

      {/* Chat Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowSettings(false)}
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur flex items-end md:items-center justify-center p-0 md:p-4"
          >
            <motion.div
              initial={{ y: 40 }}
              animate={{ y: 0 }}
              exit={{ y: 40 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full md:max-w-md bg-card border border-border rounded-t-3xl md:rounded-3xl p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-xl">Chat settings</h3>
                <button onClick={() => setShowSettings(false)} className="p-1">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Text size</label>
                <input
                  type="range"
                  min={0.85}
                  max={1.35}
                  step={0.05}
                  value={fontScale}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setFontScale(v);
                    if (user && userId) {
                      void persistChatSettings(user.id, userId, { font_scale: v });
                    }
                  }}
                  className="w-full accent-snap mt-2"
                />
                <div className="flex justify-between text-xs text-muted-foreground mt-1">
                  <span>Small</span>
                  <span style={{ fontSize: `${fontScale}rem` }}>Aa preview</span>
                  <span>Large</span>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Font family</label>
                <select
                  value={fontFamily}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFontFamily(v);
                    if (user && userId) {
                      void persistChatSettings(user.id, userId, { font_family: v });
                    }
                  }}
                  className="w-full mt-2 bg-secondary border border-border rounded-xl px-3 py-2 text-sm focus:outline-none"
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
                  <span>Chat Wallpaper</span>
                  {bg && (
                    <button
                      type="button"
                      onClick={async () => {
                        setBg(null);
                        localStorage.removeItem(`flick:chat_bg:${userId}`);
                        if (user && userId) {
                          const { error } = await persistChatSettings(user.id, userId, { bg_url: null });
                          if (error) {
                            toast.error("Removed locally — cloud sync failed");
                            return;
                          }
                        }
                        toast.success("Wallpaper reset to default");
                      }}
                      className="text-[10px] text-destructive hover:underline font-semibold"
                    >
                      Reset default
                    </button>
                  )}
                </label>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowSettings(false);
                      bgInputRef.current?.click();
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-secondary border border-border text-xs font-semibold flex items-center justify-center gap-2 hover:bg-secondary/70 transition"
                  >
                    <ImageIcon className="w-4 h-4 text-snap" />
                    <span>{bg ? "Change Wallpaper Image" : "Upload Wallpaper Image"}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <MessageActionMenu
        message={contextMenuMsg}
        anchor={contextMenuAnchor}
        currentUserId={user?.id}
        onClose={() => {
          setContextMenuMsg(null);
          setContextMenuAnchor(null);
        }}
        onReply={(target: ManageableMessageLike) => {
          const full = msgs.find((row) => row.id === target.id);
          if (full) {
            setEditingMsg(null);
            setReplyTo(full);
            composerInputRef.current?.focus();
          }
        }}
        onCopy={(target: ManageableMessageLike) => {
          if (target.content) {
            void copyToClipboard(target.content, "Message");
          }
        }}
        onForward={(target: ManageableMessageLike) => {
          const full = msgs.find((row) => row.id === target.id);
          if (full) setForwardMsg(full);
        }}
        onEdit={(target: ManageableMessageLike) => {
          const full = msgs.find((row) => row.id === target.id);
          if (!full || !canEditMessage(full, user?.id)) {
            toast.error("The 5-minute edit window has expired.");
            return;
          }
          setReplyTo(null);
          setEditingMsg(full);
          setEditingText(full.content || "");
        }}
        onDeleteForEveryone={async (target: ManageableMessageLike) => {
          if (!user || !userId) return;
          const res = await deleteDmMessageForEveryone({
            messageId: target.id,
            peerId: userId,
            senderId: user.id,
            previousMediaUrl: target.media_url,
          });
          if (res.error) {
            toast.error(res.error);
            return;
          }
          setMsgs((prev) =>
            prev.map((row) =>
              row.id === target.id
                ? {
                    ...row,
                    content: null,
                    media_url: null,
                    media_type: null,
                    reply_snippet: null,
                    deleted_for_everyone_at: res.deletedAt || new Date().toISOString(),
                    deleted_for_everyone_by: user.id,
                  }
                : row,
            ),
          );
          if (editingMsg?.id === target.id) {
            setEditingMsg(null);
            setEditingText("");
          }
          window.dispatchEvent(
            new CustomEvent("flick:message-deleted-everyone", {
              detail: { id: target.id, deleted_for_everyone_at: res.deletedAt },
            }),
          );
          toast.success("Message deleted for everyone");
        }}
        onDeleteForMe={async (target: ManageableMessageLike) => {
          if (!user) return;
          deletedForMeRef.current.add(target.id);
          setMsgs((prev) => prev.filter((row) => row.id !== target.id));
          if (editingMsg?.id === target.id) {
            setEditingMsg(null);
            setEditingText("");
          }
          const res = await deleteDmMessageForMe({
            messageId: target.id,
            userId: user.id,
          });
          if (res.error) {
            toast.error(res.error);
          } else {
            toast.success("Deleted for you");
          }
          window.dispatchEvent(
            new CustomEvent("flick:message-deleted-me", { detail: { id: target.id } }),
          );
        }}
      />

      <ChatProfileSheet
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        peer={other}
        hasWallpaper={Boolean(bg)}
        onSetWallpaper={() => bgInputRef.current?.click()}
        onResetWallpaper={async () => {
          setBg(null);
          localStorage.removeItem(`flick:chat_bg:${userId}`);
          if (user && userId) {
            const { error } = await persistChatSettings(user.id, userId, { bg_url: null });
            if (error) {
              toast.error("Removed locally — cloud sync failed");
              return;
            }
          }
          toast.success("Wallpaper reset to default");
        }}
        onStartCall={(type) => handleStartCall(type)}
        onSearchInChat={() => setShowSearch(true)}
        onDeleted={() => {
          setMsgs([]);
        }}
      />

      <MicPermissionModal
        open={micModalOpen}
        errorInfo={micErrorInfo}
        onClose={() => setMicModalOpen(false)}
        onRetry={retryMicPermission}
      />

      <MediaViewerModal
        isOpen={Boolean(mediaModal)}
        onClose={() => setMediaModal(null)}
        mediaUrl={mediaModal?.url ?? null}
        mediaType={mediaModal?.type ?? "image"}
        senderName={mediaModal?.senderName}
        timestamp={mediaModal?.timestamp}
        onResendEdited={(editedFile) => {
          void uploadAndSend(editedFile, "image");
          toast.success("Edited image sent");
        }}
        onForward={
          mediaModal
            ? () => {
                setForwardMsg({
                  id: `media-${Date.now()}`,
                  sender_id: user?.id || "",
                  recipient_id: userId || "",
                  content: null,
                  media_url: mediaModal.url,
                  media_type: mediaModal.type,
                  created_at: mediaModal.timestamp || new Date().toISOString(),
                  read_at: null,
                  expires_at: null,
                  reply_to_id: null,
                  reply_snippet: null,
                });
              }
            : undefined
        }
      />

      <ForwardMessageModal
        message={
          forwardMsg
            ? {
                id: forwardMsg.id,
                content: forwardMsg.content,
                media_url: forwardMsg.media_url,
                media_type: forwardMsg.media_type,
              }
            : null
        }
        onClose={() => setForwardMsg(null)}
      />

      {watchingLiveModal && (
        <LiveWatchView
          session={watchingLiveModal}
          onClose={() => setWatchingLiveModal(null)}
        />
      )}
    </div>
  );
}

const FONT_OPTIONS: { id: string; label: string }[] = [
  { id: "system", label: "System default" },
  { id: "trebuchet", label: "Trebuchet MS" },
  { id: "comic", label: "Comic Sans MS" },
  { id: "georgia", label: "Georgia" },
  { id: "times", label: "Times New Roman" },
  { id: "courier", label: "Courier New" },
  { id: "verdana", label: "Verdana" },
  { id: "tahoma", label: "Tahoma" },
  { id: "arial", label: "Arial" },
  { id: "helvetica", label: "Helvetica" },
  { id: "palatino", label: "Palatino" },
  { id: "garamond", label: "Garamond" },
  { id: "impact", label: "Impact" },
  { id: "lucida", label: "Lucida Console" },
  { id: "monaco", label: "Monaco" },
  { id: "brush", label: "Brush Script MT" },
  { id: "copperplate", label: "Copperplate" },
];

const FONT_MAP: Record<string, string> = {
  system: "ui-sans-serif, system-ui, -apple-system, sans-serif",
  trebuchet: '"Trebuchet MS", sans-serif',
  comic: '"Comic Sans MS", "Comic Sans", cursive',
  georgia: "Georgia, serif",
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
  verdana: "Verdana, Geneva, sans-serif",
  tahoma: "Tahoma, Geneva, sans-serif",
  arial: "Arial, sans-serif",
  helvetica: "Helvetica, Arial, sans-serif",
  palatino: '"Palatino Linotype", Palatino, serif',
  garamond: "Garamond, serif",
  impact: "Impact, Charcoal, sans-serif",
  lucida: '"Lucida Console", Monaco, monospace',
  monaco: "Monaco, Consolas, monospace",
  brush: '"Brush Script MT", cursive',
  copperplate: 'Copperplate, "Copperplate Gothic Light", serif',
};

