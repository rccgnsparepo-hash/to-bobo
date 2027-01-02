import { useEffect, useRef, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate } from "react-router-dom";
import {
  X,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Volume2,
  VolumeX,
  Pause,
  Play,
  Eye,
  ChevronUp,
  Maximize2,
  Smile,
  Heart,
  Send,
  Loader2,
  Pencil,
  Link2,
  Check,
  Music2,
} from "lucide-react";
import type { StoryGroup } from "./StoriesBar";
import { Avatar } from "./Avatar";
import { formatDistanceToNowStrict } from "date-fns";
import { StoryViewersOverlay } from "./StoryViewersOverlay";
import {
  getStoryViews,
  recordStoryView,
  addStoryReaction,
  toggleStoryReaction,
  getMyStoryReaction,
  listenStoryViews,
  type StoryViewsData,
} from "@/lib/storyViews";
import { useAuth } from "@/lib/auth";
import { syncReadStory } from "@/lib/native/notificationSync";
import { notify } from "@/lib/notify";
import { encodeStoryReplySnippet } from "@/lib/storyReply";
import { supabase } from "@/integrations/supabase/client";
import { sendDmBroadcast } from "@/lib/dmBroadcast";
import { toast } from "sonner";
import { decodeStoryCaption, encodeStoryCaption } from "@/lib/storyMeta";
import { useStoryThemePalette } from "@/lib/storyTheme";
import { buildAudiusStreamUrl } from "@/lib/music/audiusClient";

const DEFAULT_SEGMENT_DURATION_MS = 5500;
const QUICK_EMOJIS = ["😍", "😂", "😮"] as const;
const TRAY_EMOJIS = ["🔥", "❤️", "😂", "😍", "😮", "👏", "🙌", "✨", "💯", "🥳", "😭", "😎", "🤩", "🙏", "⚡", "👑"] as const;

export function StoryViewer({
  groups,
  startIndex,
  startSegmentId,
  onClose,
}: {
  groups: StoryGroup[] | null;
  startIndex: number;
  startSegmentId?: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const palette = useStoryThemePalette();
  const resolveInitialSegIndex = useCallback(
    (gs: StoryGroup[] | null, gIdx: number, segId?: string) => {
      if (!gs || !segId) return 0;
      const idx = gs[gIdx]?.segments.findIndex((s) => s.id === segId) ?? -1;
      return idx >= 0 ? idx : 0;
    },
    [],
  );

  const [gi, setGi] = useState(startIndex);
  const [si, setSi] = useState(() => resolveInitialSegIndex(groups, startIndex, startSegmentId));
  const [progress, setProgress] = useState(0); // 0 to 1
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [tapEffect, setTapEffect] = useState<"left" | "right" | null>(null);
  const [showViewersOverlay, setShowViewersOverlay] = useState(false);
  const [floatingEmojis, setFloatingEmojis] = useState<{ id: string; emoji: string }[]>([]);
  const [fitMode, setFitMode] = useState<"fullscreen" | "cinema" | "fit" | "mobile">("fullscreen");
  const [replyText, setReplyText] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [replyFocused, setReplyFocused] = useState(false);
  const [showEmojiTray, setShowEmojiTray] = useState(false);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [captionOverrides, setCaptionOverrides] = useState<Record<string, string | null>>({});
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [savingCaption, setSavingCaption] = useState(false);
  const replyInputRef = useRef<HTMLInputElement | null>(null);
  const captionInputRef = useRef<HTMLInputElement | null>(null);

  const cycleFitMode = () => {
    setFitMode((prev) => {
      if (prev === "fullscreen") return "cinema";
      if (prev === "cinema") return "fit";
      if (prev === "fit") return "mobile";
      return "fullscreen";
    });
  };

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const pausedAtProgressRef = useRef<number>(0);
  const pressTimerRef = useRef<number | null>(null);
  const isLongPressRef = useRef(false);
  const touchStartYRef = useRef<number>(0);

  useEffect(() => {
    setGi(startIndex);
    setSi(resolveInitialSegIndex(groups, startIndex, startSegmentId));
    setProgress(0);
    pausedAtProgressRef.current = 0;
    setShowViewersOverlay(false);
    setEditingCaption(false);
  }, [startIndex, startSegmentId, groups, resolveInitialSegIndex]);

  const group = groups?.[gi];
  const seg = group?.segments[si];
  const isVideo = seg?.media_type === "video";
  const authorId = seg?.author_id || group?.author?.id;
  const isOwner = Boolean(user?.id && authorId && user.id === authorId);
  const currentCaption = seg
    ? Object.prototype.hasOwnProperty.call(captionOverrides, seg.id)
      ? captionOverrides[seg.id]
      : seg.caption
    : null;
  const decodedMeta = decodeStoryCaption(currentCaption);
  const cleanCaption = decodedMeta.caption;
  const storyMusic = decodedMeta.music;
  const storyMusicAudioRef = useRef<HTMLAudioElement | null>(null);

  // Story views data for the active segment (real viewers only, never includes author or stale decoy views)
  const [viewsData, setViewsData] = useState<StoryViewsData>(() =>
    seg ? getStoryViews(seg.id, authorId, seg.created_at) : { totalCount: 0, viewers: [], reactions: {} }
  );

  // Sync and record story views in real-time
  useEffect(() => {
    if (!seg || !group) return;
    const currentAuthorId = seg?.author_id || group.author?.id;
    const current = getStoryViews(seg.id, currentAuthorId, seg.created_at);
    setViewsData(current);

    // If viewer is the OWNER (author), sync real views from remote Supabase
    if (isOwner && currentAuthorId) {
      void import("@/lib/storyViews").then(({ syncStoryViewsFromRemote }) => {
        syncStoryViewsFromRemote(seg.id, currentAuthorId, seg.created_at).then((remoteData) => {
          setViewsData(remoteData);
        });
      });
    }

    // Automatically sync read state & dismiss matching active Android notification for this story
    if (user?.id) {
      void syncReadStory(seg.id, user.id);
    }

    // If viewer is ANOTHER user (not author), record their real view with timestamp
    if (user && profile && currentAuthorId && user.id !== currentAuthorId) {
      void recordStoryView(
        seg.id,
        {
          id: user.id,
          handle: profile.handle,
          display_name: profile.display_name,
          avatar_url: profile.avatar_url,
        },
        currentAuthorId,
        seg.created_at
      ).then((updated) => {
        setViewsData(updated);
      });
    }

    const unsub = listenStoryViews(
      seg.id,
      (fresh) => {
        const cleanViewers = currentAuthorId
          ? fresh.viewers.filter((v) => v.id !== currentAuthorId)
          : fresh.viewers;
        setViewsData({
          ...fresh,
          totalCount: cleanViewers.length,
          viewers: cleanViewers,
        });
      },
      currentAuthorId,
      seg.created_at
    );

    return () => unsub();
  }, [seg?.id, seg?.author_id, seg?.created_at, group?.author?.id, isOwner, user?.id, profile]);

  // Pause when viewers overlay, reply input, caption editor, or emoji tray is active
  const interactionPaused = showViewersOverlay || replyFocused || showEmojiTray || editingCaption;
  useEffect(() => {
    if (interactionPaused) {
      setIsPaused(true);
      if (videoRef.current) videoRef.current.pause();
    } else {
      setIsPaused(false);
      if (videoRef.current) videoRef.current.play().catch(() => {});
    }
  }, [interactionPaused]);

  // Reset inline reply draft & caption editor when switching segments
  useEffect(() => {
    setReplyText("");
    setShowEmojiTray(false);
    setEditingCaption(false);
  }, [seg?.id]);

  // Play inline story background music when story has an attached track
  useEffect(() => {
    if (storyMusicAudioRef.current) {
      storyMusicAudioRef.current.pause();
      storyMusicAudioRef.current.src = "";
      storyMusicAudioRef.current = null;
    }
    if (!storyMusic || isPaused || isMuted || showViewersOverlay) return;

    const src = storyMusic.streamUrl || buildAudiusStreamUrl(storyMusic.id);
    const audio = new Audio(src);
    audio.volume = 0.72;
    audio.loop = true;
    storyMusicAudioRef.current = audio;
    audio.play().catch(() => {});

    return () => {
      audio.pause();
      audio.src = "";
      if (storyMusicAudioRef.current === audio) {
        storyMusicAudioRef.current = null;
      }
    };
  }, [seg?.id, storyMusic?.id, isPaused, isMuted, showViewersOverlay]);

  // Navigation handlers
  const advance = useCallback(() => {
    if (!groups || !group || showViewersOverlay) return;
    if (si + 1 < group.segments.length) {
      setSi((prev) => prev + 1);
      setProgress(0);
      pausedAtProgressRef.current = 0;
    } else if (gi + 1 < groups.length) {
      setGi((prev) => prev + 1);
      setSi(0);
      setProgress(0);
      pausedAtProgressRef.current = 0;
    } else {
      onClose();
    }
  }, [groups, group, si, gi, onClose, showViewersOverlay]);

  const back = useCallback(() => {
    if (!groups || showViewersOverlay) return;
    if (progress > 0.2) {
      setProgress(0);
      pausedAtProgressRef.current = 0;
      startTimeRef.current = performance.now();
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }
      return;
    }

    if (si > 0) {
      setSi((prev) => prev - 1);
      setProgress(0);
      pausedAtProgressRef.current = 0;
    } else if (gi > 0) {
      const prevGroup = groups[gi - 1];
      setGi((prev) => prev - 1);
      setSi(prevGroup.segments.length - 1);
      setProgress(0);
      pausedAtProgressRef.current = 0;
    } else {
      setProgress(0);
      pausedAtProgressRef.current = 0;
      startTimeRef.current = performance.now();
    }
  }, [groups, si, gi, progress, showViewersOverlay]);

  // Main progress and timer loop
  useEffect(() => {
    if (!seg || showViewersOverlay) return;

    if (isVideo) {
      return;
    }

    const duration = DEFAULT_SEGMENT_DURATION_MS;

    if (isPaused) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }

    startTimeRef.current = performance.now() - pausedAtProgressRef.current * duration;

    const tick = () => {
      const now = performance.now();
      const elapsed = now - startTimeRef.current;
      const currentFrac = Math.min(elapsed / duration, 1);
      setProgress(currentFrac);
      pausedAtProgressRef.current = currentFrac;

      if (currentFrac >= 1) {
        advance();
      } else {
        animFrameRef.current = requestAnimationFrame(tick);
      }
    };

    animFrameRef.current = requestAnimationFrame(tick);

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [seg, isPaused, isVideo, advance, showViewersOverlay]);

  // Video time update handler
  const handleVideoTimeUpdate = () => {
    if (!videoRef.current || showViewersOverlay) return;
    const dur = videoRef.current.duration;
    const cur = videoRef.current.currentTime;
    if (dur && dur > 0) {
      const frac = cur / dur;
      setProgress(frac);
      pausedAtProgressRef.current = frac;
    }
  };

  // Keyboard navigation (disabled while typing a story reply)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if (e.key === "Escape") {
        if (editingCaption) setEditingCaption(false);
        else if (showEmojiTray) setShowEmojiTray(false);
        else if (showViewersOverlay) setShowViewersOverlay(false);
        else if (replyFocused) replyInputRef.current?.blur();
        else onClose();
        return;
      }
      if (isTyping) return;
      if (e.key === "ArrowRight" && !showViewersOverlay) {
        advance();
        showTapFeedback("right");
      } else if (e.key === "ArrowLeft" && !showViewersOverlay) {
        back();
        showTapFeedback("left");
      } else if (e.key === "ArrowUp") {
        setShowViewersOverlay(true);
      } else if (e.key === "ArrowDown") {
        setShowViewersOverlay(false);
      } else if ((e.key === " " || e.key === "Spacebar") && !showViewersOverlay) {
        e.preventDefault();
        setIsPaused((p) => !p);
      }
    };
    if (groups) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [groups, advance, back, onClose, showViewersOverlay, showEmojiTray, replyFocused, editingCaption]);

  const showTapFeedback = (side: "left" | "right") => {
    setTapEffect(side);
    window.setTimeout(() => setTapEffect(null), 320);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (showViewersOverlay) return;
    touchStartYRef.current = e.clientY;
    isLongPressRef.current = false;
    pressTimerRef.current = window.setTimeout(() => {
      isLongPressRef.current = true;
      setIsPaused(true);
      if (videoRef.current) videoRef.current.pause();
    }, 220);
  };

  const handlePointerUp = (side: "left" | "right", e: React.PointerEvent) => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    if (showViewersOverlay) return;

    const deltaY = e.clientY - touchStartYRef.current;
    // Swipe down to dismiss story
    if (deltaY > 90) {
      onClose();
      return;
    }
    // Swipe up to open viewers overlay!
    if (deltaY < -60) {
      setShowViewersOverlay(true);
      return;
    }

    if (isLongPressRef.current) {
      isLongPressRef.current = false;
      setIsPaused(false);
      if (videoRef.current) videoRef.current.play().catch(() => {});
    } else {
      showTapFeedback(side);
      if (side === "left") {
        back();
      } else {
        advance();
      }
    }
  };

  const handlePointerCancel = () => {
    if (pressTimerRef.current) clearTimeout(pressTimerRef.current);
    isLongPressRef.current = false;
    if (!showViewersOverlay) {
      setIsPaused(false);
      if (videoRef.current) videoRef.current.play().catch(() => {});
    }
  };

  const handleQuickReaction = async (emoji: string) => {
    if (!seg) return;
    const currentAuthorId = seg?.author_id || group?.author?.id;
    // STRICT RULE: An author can NEVER react to their own story!
    if (isOwner || (user && currentAuthorId && user.id === currentAuthorId)) {
      return;
    }
    if (!user?.id) {
      toast.error("Please sign in to react to stories");
      return;
    }

    const actor = {
      id: user.id,
      handle: profile?.handle || "user",
      display_name: profile?.display_name || profile?.handle || "Flick User",
      avatar_url: profile?.avatar_url || null,
    };

    const updated = await addStoryReaction(seg.id, actor, emoji, currentAuthorId);
    const cleanViewers = currentAuthorId
      ? updated.viewers.filter((v) => v.id !== currentAuthorId && !v.id.startsWith("u-"))
      : updated.viewers.filter((v) => !v.id.startsWith("u-"));
    setViewsData({
      ...updated,
      totalCount: cleanViewers.length,
      viewers: cleanViewers,
    });
    if (emoji === "❤️") {
      setLikedIds((prev) => {
        const next = new Set(prev);
        next.add(seg.id);
        return next;
      });
    }

    // Floating reaction animation
    const id = `float-${Date.now()}-${Math.random()}`;
    setFloatingEmojis((prev) => [...prev, { id, emoji }]);
    setTimeout(() => {
      setFloatingEmojis((prev) => prev.filter((item) => item.id !== id));
    }, 1400);
  };

  const handleCopyStoryLink = () => {
    if (!seg) return;
    const origin =
      typeof window !== "undefined" && window.location.origin.startsWith("http")
        ? window.location.origin
        : "https://itzflick.vercel.app";
    const url = `${origin}/?story=${encodeURIComponent(seg.id)}`;
    void navigator.clipboard
      ?.writeText(url)
      .then(() => toast.success("Story link copied!"))
      .catch(() => toast.error("Could not copy link"));
  };

  const handleOpenCaptionEditor = () => {
    if (!seg || !isOwner) return;
    setCaptionDraft(cleanCaption || "");
    setEditingCaption(true);
    window.setTimeout(() => captionInputRef.current?.focus(), 60);
  };

  const handleSaveCaption = async (e?: React.FormEvent, clear = false) => {
    e?.preventDefault();
    if (!seg || !user || !isOwner || savingCaption) return;
    const rawText = clear ? "" : captionDraft.trim();
    const nextCaption = encodeStoryCaption({
      caption: rawText,
      music: decodedMeta.music,
      audience: decodedMeta.audience,
      excludedIds: decodedMeta.excludedIds,
    });
    setSavingCaption(true);
    try {
      const { error } = await supabase
        .from("stories")
        .update({ caption: nextCaption })
        .eq("id", seg.id)
        .eq("author_id", user.id);

      if (error) {
        toast.error(error.message || "Couldn't update story caption");
        return;
      }

      setCaptionOverrides((prev) => ({ ...prev, [seg.id]: nextCaption }));
      setEditingCaption(false);
      window.dispatchEvent(new Event("flick:feed-refresh"));
      toast.success(rawText ? "Caption updated" : "Caption removed");
    } catch (err) {
      toast.error((err as Error)?.message || "Couldn't update story caption");
    } finally {
      setSavingCaption(false);
    }
  };

  const handleSendStoryReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || !seg || !authorId || isOwner || sendingReply) return;
    if (!user) {
      toast.error("Please sign in to reply to stories");
      return;
    }
    setSendingReply(true);
    try {
      const replySnippet = encodeStoryReplySnippet({
        storyId: seg.id,
        authorHandle: group?.author.handle || "",
        thumbUrl: seg.image_url || null,
        caption: cleanCaption || (storyMusic ? `♪ ${storyMusic.title}` : "Story"),
      });

      const { data, error } = await supabase
        .from("messages")
        .insert({
          sender_id: user.id,
          recipient_id: authorId,
          content: trimmed,
          reply_snippet: replySnippet,
        })
        .select("*")
        .single();

      if (error) {
        toast.error(error.message || "Couldn't send reply. Please try again.");
        return;
      }

      const senderTag = profile?.handle ? `@${profile.handle}` : profile?.display_name || "Someone";
      void notify({
        kind: "message",
        title: `${senderTag} replied to your story`,
        message: trimmed.slice(0, 120),
        actor: {
          id: user.id,
          display_name: profile?.display_name || "User",
          handle: profile?.handle || "user",
          avatar_url: profile?.avatar_url,
        },
        data: { recipient_id: authorId, senderId: user.id, story_id: seg.id },
        recipients: [authorId],
        url: `/messages/${user.id}?story=${encodeURIComponent(seg.id)}`,
        dedupe_id: `story-reply:${user.id}:${data.id}`,
      });

      void sendDmBroadcast(authorId, "new-message", {
        id: data.id,
        sender_id: user.id,
        recipient_id: authorId,
        content: trimmed,
        reply_snippet: replySnippet,
        media_type: null,
        media_url: null,
        senderName: profile?.display_name || profile?.handle || "Someone",
        senderHandle: profile?.handle || "user",
        senderAvatar: profile?.avatar_url,
      });

      setReplyText("");
      setShowEmojiTray(false);
      replyInputRef.current?.blur();
      toast.success(`Reply sent to @${group?.author.handle}`, {
        action: {
          label: "Open chat",
          onClick: () => {
            onClose();
            navigate(`/messages/${authorId}`);
          },
        },
      });
    } catch (err) {
      toast.error((err as Error)?.message || "Couldn't send reply");
    } finally {
      setSendingReply(false);
    }
  };

  const handleToggleHeart = async () => {
    if (!seg || isOwner) return;
    if (!user?.id) {
      toast.error("Please sign in to like stories");
      return;
    }
    const currentAuthorId = seg?.author_id || group?.author?.id;
    const wasLiked = likedIds.has(seg.id);
    // Optimistic toggle
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (wasLiked) next.delete(seg.id);
      else next.add(seg.id);
      return next;
    });

    const actor = {
      id: user.id,
      handle: profile?.handle || "user",
      display_name: profile?.display_name || profile?.handle || "Flick User",
      avatar_url: profile?.avatar_url || null,
    };
    const { data, activeEmoji } = await toggleStoryReaction(
      seg.id,
      actor,
      "❤️",
      currentAuthorId,
      { toggleOffIfSame: true },
    );
    const cleanViewers = currentAuthorId
      ? data.viewers.filter((v) => v.id !== currentAuthorId && !v.id.startsWith("u-"))
      : data.viewers.filter((v) => !v.id.startsWith("u-"));
    setViewsData({ ...data, totalCount: cleanViewers.length, viewers: cleanViewers });
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (activeEmoji === "❤️") next.add(seg.id);
      else next.delete(seg.id);
      return next;
    });

    if (activeEmoji === "❤️") {
      const id = `float-${Date.now()}-${Math.random()}`;
      setFloatingEmojis((prev) => [...prev, { id, emoji: "❤️" }]);
      setTimeout(() => {
        setFloatingEmojis((prev) => prev.filter((item) => item.id !== id));
      }, 1400);
    }
  };

  // Hydrate persisted heart reaction state when changing story segments
  useEffect(() => {
    if (!seg?.id || !user?.id || isOwner) return;
    let cancelled = false;
    void getMyStoryReaction(seg.id, user.id).then((emoji) => {
      if (cancelled || !emoji) return;
      if (emoji === "❤️") {
        setLikedIds((prev) => {
          if (prev.has(seg.id)) return prev;
          const next = new Set(prev);
          next.add(seg.id);
          return next;
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [seg?.id, user?.id, isOwner]);

  if (!groups || !group || !seg) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-[9999] flex items-center justify-center p-0 md:p-6 select-none overflow-hidden"
        style={palette.backdropStyle}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
      >
        <div
          aria-hidden
          className="absolute inset-0 pointer-events-none bg-black/55 md:bg-black/60 backdrop-blur-2xl"
        />
        {/* Desktop floating close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close story"
          className="hidden md:flex absolute top-6 right-8 w-11 h-11 rounded-full backdrop-blur-xl items-center justify-center transition z-50 shadow-2xl cursor-pointer"
          style={{
            backgroundColor: palette.pillBg,
            color: palette.pillText,
            border: `1px solid ${palette.pillBorder}`,
          }}
        >
          <X className="w-5 h-5" />
        </button>

        {/* Central Responsive Smartphone / Cinema / Fullscreen Story Stage */}
        <motion.div
          initial={{ scale: 0.96, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.94, opacity: 0 }}
          transition={{ duration: 0.22 }}
          className={`relative w-full h-[100dvh] transition-all duration-300 overflow-hidden bg-black shadow-[0_0_60px_rgba(0,0,0,0.8)] flex flex-col ${
            fitMode === "fullscreen"
              ? "md:h-[100dvh] md:max-w-none md:rounded-none border-0"
              : fitMode === "cinema"
                ? "md:h-[95vh] md:max-w-[1020px] lg:max-w-[1180px] md:rounded-3xl border-0 md:border md:border-white/15"
                : fitMode === "fit"
                  ? "md:h-[92vh] md:max-h-[920px] md:max-w-[620px] lg:max-w-[720px] md:rounded-3xl border-0 md:border md:border-white/15"
                  : "md:h-[90vh] md:max-h-[850px] md:max-w-[420px] md:rounded-3xl border-0 md:border md:border-white/15"
          }`}
        >
          {/* Top Segment Progress Bars */}
          <div className="absolute top-2.5 inset-x-3 flex items-center gap-1.5 z-40 pointer-events-none">
            {group.segments.map((s, i) => {
              const isPast = i < si;
              const isCurrent = i === si;
              const fillPercent = isPast ? 100 : isCurrent ? progress * 100 : 0;

              return (
                <div
                  key={`${group.author.id}-${s.id}-${i}`}
                  className="flex-1 h-1.5 rounded-full bg-white/25 backdrop-blur-sm overflow-hidden relative"
                >
                  <div
                    className="h-full rounded-full transition-[width] ease-linear"
                    style={{
                      ...palette.progressFillStyle,
                      width: `${fillPercent}%`,
                      transitionDuration: isCurrent ? "70ms" : "0ms",
                    }}
                  />
                </div>
              );
            })}
          </div>

          {/* Top Header: Back, Author, timestamp, controls */}
          <div className="absolute top-6 inset-x-3 sm:inset-x-5 mt-2 flex items-center justify-between z-40 pointer-events-none">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back"
                className="pointer-events-auto w-9 h-9 rounded-full bg-black/35 hover:bg-black/60 backdrop-blur-md text-white flex items-center justify-center transition shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <Avatar url={group.author.avatar_url} name={group.author.display_name} size={42} />
              <div className="text-white drop-shadow-md min-w-0">
                <div className="text-[15px] font-bold leading-tight flex items-center gap-1.5 truncate">
                  <span className="truncate">{group.author.display_name || `@${group.author.handle}`}</span>
                  {group.segments.length > 1 && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-white/20 text-white/90 font-semibold shrink-0">
                      {si + 1}/{group.segments.length}
                    </span>
                  )}
                </div>
                <div className="text-[12px] text-white/80">
                  {formatDistanceToNowStrict(new Date(seg.created_at))} ago
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pointer-events-auto shrink-0">
              {/* Screen Fit Mode Toggle (Responsive for Laptops & Desktop) */}
              <button
                type="button"
                onClick={cycleFitMode}
                title={`Screen Fit: ${fitMode.toUpperCase()} (Click to toggle)`}
                className="hidden sm:flex h-9 px-3 rounded-full bg-black/40 backdrop-blur-md text-white/85 hover:text-white items-center gap-1.5 text-[11px] font-bold transition border border-white/15 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="capitalize">
                  {fitMode === "fullscreen" ? "Full" : fitMode === "cinema" ? "Cinema" : fitMode}
                </span>
              </button>

              {/* Copy deep link */}
              <button
                type="button"
                onClick={handleCopyStoryLink}
                title="Copy story link"
                aria-label="Copy story link"
                className="w-9 h-9 rounded-full bg-black/40 backdrop-blur-md text-white/90 hover:text-white flex items-center justify-center transition border border-white/15 cursor-pointer"
              >
                <Link2 className="w-4 h-4" style={{ color: palette.accentHex }} />
              </button>

              {/* Pause indicator / button */}
              <button
                type="button"
                onClick={() => setIsPaused((p) => !p)}
                title={isPaused ? "Play story" : "Pause story"}
                className="w-9 h-9 rounded-full bg-black/40 backdrop-blur-md text-white/90 hover:text-white flex items-center justify-center transition border border-white/15 cursor-pointer"
              >
                {isPaused ? <Play className="w-4.5 h-4.5 fill-current ml-0.5" /> : <Pause className="w-4.5 h-4.5" />}
              </button>

              {/* Mute button (for videos or stories with music) */}
              {(isVideo || Boolean(storyMusic)) && (
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  title={isMuted ? "Unmute" : "Mute"}
                  className="w-9 h-9 rounded-full bg-black/40 backdrop-blur-md text-white/90 hover:text-white flex items-center justify-center transition border border-white/15 cursor-pointer"
                >
                  {isMuted ? <VolumeX className="w-4.5 h-4.5 text-red-400" /> : <Volume2 className="w-4.5 h-4.5" />}
                </button>
              )}

              {/* Close Button */}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close story viewer"
                className="md:hidden w-9 h-9 rounded-full bg-black/40 backdrop-blur-md text-white/90 hover:text-white flex items-center justify-center transition border border-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Media Content Surface with theme-graded ambient blur backdrop */}
          <div className="absolute inset-0 grid place-items-center overflow-hidden" style={palette.backdropStyle}>
            {/* Blurred ambient background matching the current story */}
            {!isVideo && (
              <img
                src={seg.image_url}
                alt=""
                aria-hidden
                className="absolute inset-0 w-full h-full object-cover blur-3xl opacity-55 scale-110 pointer-events-none select-none"
              />
            )}
            <div className="absolute top-0 inset-x-0 h-36 pointer-events-none z-[1]" style={palette.topScrimStyle} />
            <div className="absolute bottom-0 inset-x-0 h-48 pointer-events-none z-[1]" style={palette.bottomScrimStyle} />

            {isVideo ? (
              <video
                ref={videoRef}
                key={seg.id}
                src={seg.image_url}
                autoPlay
                playsInline
                muted={isMuted}
                onTimeUpdate={handleVideoTimeUpdate}
                onEnded={advance}
                className="relative z-10 w-full h-full object-contain pointer-events-none max-h-full"
              />
            ) : (
              <img
                key={seg.id}
                src={seg.image_url}
                alt={seg.caption || "Story image"}
                className="relative z-10 w-full h-full object-contain pointer-events-none select-none max-h-full"
                draggable={false}
              />
            )}

            {/* Story Music Pill (tappable deep-link to Flick Music track) */}
            {storyMusic && (
              <div className="absolute top-20 left-3 sm:left-5 z-40 pointer-events-auto">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                    navigate(`/music/track/${encodeURIComponent(storyMusic.id)}`);
                  }}
                  className="px-3 py-1.5 rounded-full backdrop-blur-xl text-xs flex items-center gap-2 max-w-[260px] shadow-xl transition cursor-pointer"
                  style={{
                    backgroundColor: palette.pillBg,
                    color: palette.pillText,
                    border: `1px solid ${palette.pillBorder}`,
                  }}
                >
                  <Music2
                    className={`w-3.5 h-3.5 shrink-0 ${!isPaused && !isMuted ? "animate-pulse" : ""}`}
                    style={{ color: palette.accentHex }}
                  />
                  <span className="truncate font-semibold">
                    {storyMusic.title} · {storyMusic.artist}
                  </span>
                </button>
              </div>
            )}

            {/* Story Caption Overlay with clickable @mentions */}
            {cleanCaption && !editingCaption && (
              <div className="absolute bottom-24 inset-x-0 text-center text-base md:text-lg font-semibold px-6 drop-shadow-xl z-40 pointer-events-none">
                <span
                  className="inline-block max-w-[92%] px-4 py-2 rounded-2xl backdrop-blur-md break-words pointer-events-auto"
                  style={{
                    backgroundColor: palette.surfaceBg,
                    color: palette.surfaceText,
                    border: `1px solid ${palette.surfaceBorder}`,
                  }}
                >
                  {cleanCaption.split(/(@[a-zA-Z0-9._-]{2,32})/g).map((part, idx) =>
                    part.startsWith("@") ? (
                      <button
                        key={idx}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClose();
                          navigate(`/u/${encodeURIComponent(part.slice(1))}`);
                        }}
                        className="hover:underline font-bold cursor-pointer"
                        style={{ color: palette.accentHex }}
                      >
                        {part}
                      </button>
                    ) : (
                      <span key={idx}>{part}</span>
                    )
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Interactive Navigation Zones (Left & Right Sides) */}
          <div className="absolute inset-0 z-30 flex">
            {/* LEFT INTERACTIVE AREA (Previous Story Segment) */}
            <div
              role="button"
              tabIndex={0}
              aria-label="Previous story segment"
              onPointerDown={handlePointerDown}
              onPointerUp={(e) => handlePointerUp("left", e)}
              onPointerCancel={handlePointerCancel}
              className="w-2/5 h-full relative cursor-pointer group focus:outline-none flex items-center"
            >
              <div className="hidden md:flex absolute left-5 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/20 items-center justify-center text-white shadow-xl transition pointer-events-none">
                <ChevronLeft className="w-6 h-6 -ml-0.5" />
              </div>
            </div>

            {/* RIGHT INTERACTIVE AREA (Next Story Segment) */}
            <div
              role="button"
              tabIndex={0}
              aria-label="Next story segment"
              onPointerDown={handlePointerDown}
              onPointerUp={(e) => handlePointerUp("right", e)}
              onPointerCancel={handlePointerCancel}
              className="w-3/5 h-full relative cursor-pointer group focus:outline-none flex items-center justify-end"
            >
              <div className="hidden md:flex absolute right-5 w-11 h-11 rounded-full bg-black/45 hover:bg-black/70 backdrop-blur-md border border-white/20 items-center justify-center text-white shadow-xl transition pointer-events-none">
                <ChevronRight className="w-6 h-6 ml-0.5" />
              </div>
            </div>
          </div>

          {/* Quick Emoji Tray (toggled by Smile button in reply bar) */}
          <AnimatePresence>
            {!isOwner && showEmojiTray && (
              <motion.div
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                className="absolute bottom-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-24px)] max-w-md backdrop-blur-2xl rounded-3xl p-3 shadow-2xl"
                style={{
                  backgroundColor: palette.surfaceBg,
                  border: `1px solid ${palette.surfaceBorder}`,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="grid grid-cols-8 gap-1.5">
                  {TRAY_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        void handleQuickReaction(emoji);
                        setShowEmojiTray(false);
                      }}
                      className="h-10 rounded-xl hover:bg-white/15 active:scale-90 flex items-center justify-center text-2xl transition cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* BOTTOM INTERACTIVE BAR: Owner Viewers Pill OR Interactive Reply & Reaction Bar */}
          <div
            className="absolute bottom-3 inset-x-3 sm:inset-x-6 z-40 pointer-events-auto flex items-center justify-center gap-2.5"
            style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}
            onClick={(e) => e.stopPropagation()}
          >
            {isOwner ? (
              editingCaption ? (
                <form
                  onSubmit={(e) => void handleSaveCaption(e)}
                  className="w-full max-w-lg rounded-2xl backdrop-blur-2xl p-2.5 flex items-center gap-2 shadow-2xl"
                  style={{
                    backgroundColor: palette.surfaceBg,
                    color: palette.surfaceText,
                    border: `1px solid ${palette.surfaceBorder}`,
                  }}
                >
                  <input
                    ref={captionInputRef}
                    type="text"
                    value={captionDraft}
                    onChange={(e) => setCaptionDraft(e.target.value)}
                    placeholder="Add or edit caption..."
                    maxLength={220}
                    className="flex-1 min-w-0 bg-transparent px-2 text-sm focus:outline-none select-text placeholder:text-current placeholder:opacity-60"
                    style={{ color: palette.surfaceText }}
                  />
                  {cleanCaption && (
                    <button
                      type="button"
                      disabled={savingCaption}
                      onClick={() => void handleSaveCaption(undefined, true)}
                      className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-rose-500 hover:bg-rose-500/15 transition shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingCaption}
                    onClick={() => setEditingCaption(false)}
                    className="w-8 h-8 rounded-full opacity-75 hover:opacity-100 hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
                    aria-label="Cancel editing caption"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <button
                    type="submit"
                    disabled={savingCaption}
                    className="px-3.5 py-1.5 rounded-full text-xs font-extrabold flex items-center gap-1 shrink-0 disabled:opacity-60 cursor-pointer"
                    style={palette.ctaStyle}
                  >
                    {savingCaption ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    )}
                    <span>Save</span>
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2">
                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.96 }}
                    type="button"
                    onClick={() => setShowViewersOverlay(true)}
                    className="backdrop-blur-xl rounded-full py-2 px-4 flex items-center gap-2.5 shadow-xl group transition cursor-pointer"
                    style={{
                      backgroundColor: palette.pillBg,
                      color: palette.pillText,
                      border: `1px solid ${palette.pillBorder}`,
                    }}
                    title="View story viewers and analytics"
                  >
                    <div className="flex -space-x-2 shrink-0">
                      {viewsData.viewers.slice(0, 3).map((v, idx) => (
                        <div
                          key={v.id || idx}
                          className="w-7 h-7 rounded-full border-2 border-black overflow-hidden bg-secondary relative"
                        >
                          <Avatar url={v.avatar_url} name={v.display_name} size={28} />
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Eye className="w-4 h-4" style={{ color: palette.accentHex }} />
                      <span className="text-[14px] font-bold leading-none whitespace-nowrap">
                        {viewsData.totalCount} {viewsData.totalCount === 1 ? "view" : "views"}
                      </span>
                      <ChevronUp className="w-4 h-4 opacity-70 group-hover:opacity-100 transition-transform group-hover:-translate-y-0.5" />
                    </div>
                  </motion.button>

                  <motion.button
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={handleOpenCaptionEditor}
                    className="h-11 px-4 rounded-full backdrop-blur-xl text-xs font-bold flex items-center gap-1.5 shadow-xl transition cursor-pointer whitespace-nowrap"
                    style={{
                      backgroundColor: palette.pillBg,
                      color: palette.pillText,
                      border: `1px solid ${palette.pillBorder}`,
                    }}
                    title="Edit story caption"
                  >
                    <Pencil className="w-3.5 h-3.5" style={{ color: palette.accentHex }} />
                    <span>{cleanCaption ? "Edit caption" : "Add caption"}</span>
                  </motion.button>
                </div>
              )
            ) : (
              <div className="w-full max-w-2xl flex flex-col gap-2">
                {/* Mobile quick emoji reactions strip */}
                {!replyText.trim() && !replyFocused && !showEmojiTray && (
                  <div
                    className="flex sm:hidden items-center justify-center gap-1.5 px-2 py-1 rounded-full backdrop-blur-xl w-fit mx-auto shadow-lg"
                    style={{
                      backgroundColor: palette.pillBg,
                      border: `1px solid ${palette.pillBorder}`,
                    }}
                  >
                    {["🔥", "❤️", "😂", "😍", "😮", "👏"].map((emoji) => (
                      <motion.button
                        key={emoji}
                        whileTap={{ scale: 0.78 }}
                        type="button"
                        onClick={() => handleQuickReaction(emoji)}
                        className="w-9 h-9 rounded-full active:bg-white/20 flex items-center justify-center text-[22px] leading-none transition cursor-pointer"
                        aria-label={`React ${emoji}`}
                      >
                        {emoji}
                      </motion.button>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={handleSendStoryReply}
                  className="w-full flex items-center gap-2"
                >
                  {/* Emoji tray trigger */}
                  <button
                    type="button"
                    onClick={() => setShowEmojiTray((v) => !v)}
                    aria-label="Choose emoji reaction"
                    className="w-11 h-11 rounded-full backdrop-blur-xl flex items-center justify-center transition shrink-0 cursor-pointer"
                    style={
                      showEmojiTray
                        ? palette.ctaStyle
                        : {
                            backgroundColor: palette.pillBg,
                            color: palette.pillText,
                            border: `1px solid ${palette.pillBorder}`,
                          }
                    }
                  >
                    <Smile className="w-5 h-5" />
                  </button>

                  {/* Reply input pill with quick reactions inside on larger screens */}
                  <div
                    className="flex-1 min-w-0 h-11 rounded-full backdrop-blur-xl flex items-center gap-1.5 pl-4 pr-2 transition"
                    style={{
                      backgroundColor: palette.pillBg,
                      color: palette.pillText,
                      border: `1px solid ${palette.pillBorder}`,
                    }}
                  >
                    <input
                      ref={replyInputRef}
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onFocus={() => setReplyFocused(true)}
                      onBlur={() => setReplyFocused(false)}
                      placeholder="Reply to story..."
                      className="flex-1 min-w-0 bg-transparent text-[15.5px] focus:outline-none placeholder:text-current placeholder:opacity-65"
                      style={{ color: palette.pillText }}
                    />

                    {replyText.trim() ? (
                      <button
                        type="submit"
                        disabled={sendingReply}
                        aria-label="Send reply"
                        className="w-8 h-8 rounded-full flex items-center justify-center hover:brightness-105 active:scale-90 transition shrink-0 cursor-pointer disabled:opacity-60"
                        style={palette.ctaStyle}
                      >
                        {sendingReply ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4 stroke-[2.5]" />
                        )}
                      </button>
                    ) : (
                      <div className="hidden sm:flex items-center gap-0.5 shrink-0">
                        {QUICK_EMOJIS.map((emoji) => (
                          <motion.button
                            key={emoji}
                            whileHover={{ scale: 1.25 }}
                            whileTap={{ scale: 0.85 }}
                            type="button"
                            onClick={() => handleQuickReaction(emoji)}
                            className="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center text-lg transition cursor-pointer"
                            title={`React ${emoji}`}
                          >
                            {emoji}
                          </motion.button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Heart / Like button */}
                  <motion.button
                    whileTap={{ scale: 0.82 }}
                    type="button"
                    onClick={handleToggleHeart}
                    aria-label="Love this story"
                    className={`w-11 h-11 rounded-full backdrop-blur-xl border flex items-center justify-center transition shrink-0 cursor-pointer ${
                      likedIds.has(seg.id)
                        ? "bg-rose-500/25 border-rose-400/60 text-rose-400"
                        : "bg-black/50 hover:bg-black/70 border-white/25 text-white"
                    }`}
                  >
                    <Heart className={`w-5 h-5 ${likedIds.has(seg.id) ? "fill-rose-500 text-rose-500" : ""}`} />
                  </motion.button>
                </form>
              </div>
            )}
          </div>

          {/* Floating Emoji Reaction Particles */}
          <div className="absolute inset-0 pointer-events-none z-50 overflow-hidden">
            <AnimatePresence>
              {floatingEmojis.map(({ id, emoji }, idx) => {
                const drift = ((idx % 5) - 2) * 32;
                return (
                  <motion.div
                    key={id}
                    initial={{ opacity: 1, scale: 0.7, y: 0, x: drift * 0.4 }}
                    animate={{
                      opacity: 0,
                      scale: 2.1,
                      y: -260 - (idx % 3) * 40,
                      x: drift * 1.4,
                    }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 1.15, ease: "easeOut" }}
                    className="absolute bottom-28 left-1/2 -ml-5 text-4xl drop-shadow-2xl"
                  >
                    {emoji}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>

          {/* Tap Feedback Ripples / Indicators */}
          <AnimatePresence>
            {tapEffect === "left" && (
              <motion.div
                initial={{ opacity: 0.8, scale: 0.8, x: 20 }}
                animate={{ opacity: 0, scale: 1.4, x: -10 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28 }}
                className="absolute left-6 top-1/2 -translate-y-1/2 z-40 pointer-events-none w-14 h-14 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30"
              >
                <ChevronLeft className="w-8 h-8" />
              </motion.div>
            )}
            {tapEffect === "right" && (
              <motion.div
                initial={{ opacity: 0.8, scale: 0.8, x: -20 }}
                animate={{ opacity: 0, scale: 1.4, x: 10 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.28 }}
                className="absolute right-6 top-1/2 -translate-y-1/2 z-40 pointer-events-none w-14 h-14 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30"
              >
                <ChevronRight className="w-8 h-8" />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Paused Indicator Overlay */}
          <AnimatePresence>
            {isPaused && !showViewersOverlay && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="absolute top-20 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/15 text-white/90 text-xs font-semibold flex items-center gap-1.5 pointer-events-none"
              >
                <Pause className="w-3.5 h-3.5 fill-current" /> Paused
              </motion.div>
            )}
          </AnimatePresence>

          {/* Story Viewers Overlay Drawer */}
          <StoryViewersOverlay
            open={showViewersOverlay}
            onClose={() => setShowViewersOverlay(false)}
            viewsData={viewsData}
            storyCaption={cleanCaption}
            storyMediaUrl={seg.image_url}
            storyCreatedAt={seg.created_at}
            storyAuthorId={group?.author?.id}
          />
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
