import { useState, useRef, useEffect, useCallback } from "react";
import {
  Radio,
  Video,
  VideoOff,
  Mic,
  MicOff,
  SwitchCamera,
  Share2,
  Users,
  Heart,
  MessageSquare,
  Send,
  MonitorUp,
  MonitorOff,
  Eye,
  LogOut,
  Maximize2,
  Minimize2,
  Scan,
  Sparkles,
  X,
  Hand,
  Shield,
  Lock,
  Unlock,
  Trash2,
  UserX,
  CheckCheck,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { triggerLightHaptic, triggerMediumHaptic } from "@/lib/haptics";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "@/components/Avatar";
import { WebRtcEngine } from "@/lib/space/webRtcEngine";
import { SpaceService } from "@/lib/space/spaceService";
import { getLiveShareUrl, shareOrCopyAppLink } from "@/lib/appLinks";
import type { LiveBroadcastSession, LiveChatMessage, LiveReaction } from "@/lib/space/types";

interface Props {
  onJoinAsViewer: (session: LiveBroadcastSession) => void;
  onRequestGoLiveModal: () => void;
}

export function LiveBroadcastView({ onJoinAsViewer, onRequestGoLiveModal }: Props) {
  const { user, profile } = useAuth();
  const [activeSessions, setActiveSessions] = useState<LiveBroadcastSession[]>(() =>
    SpaceService.getLiveSessions().filter((s) => s.status === "live" || s.status === "starting")
  );

  // Active broadcaster state
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  const [currentSession, setCurrentSession] = useState<LiveBroadcastSession | null>(null);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [micActive, setMicActive] = useState(true);
  const [camActive, setCamActive] = useState(true);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [fitMode, setFitMode] = useState<"contain" | "cover">("contain");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [unreadChat, setUnreadChat] = useState(0);
  const [viewerCount, setViewerCount] = useState(0);
  const [likesCount, setLikesCount] = useState(0);

  // Live chat & reactions
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [floatingReactions, setFloatingReactions] = useState<LiveReaction[]>([]);

  // Hand-raise & Host Moderation state
  const [sidebarTab, setSidebarTab] = useState<"chat" | "people">("chat");
  const [raisedHands, setRaisedHands] = useState<
    { userId: string; userName: string; userHandle: string; userAvatar?: string | null; at: number }[]
  >([]);
  const [participants, setParticipants] = useState<
    { userId: string; name: string; handle?: string; avatar?: string | null; isHost?: boolean }[]
  >([]);
  const [chatLocked, setChatLocked] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatOpenRef = useRef(chatOpen);
  const rtcEngineRef = useRef<WebRtcEngine | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnreadChat(0);
  }, [chatOpen]);

  // Ensure the active MediaStream stays bound whenever the live stage mounts/updates
  const attachPreviewStream = useCallback((stream: MediaStream | null) => {
    activeStreamRef.current = stream;
    const videoEl = videoPreviewRef.current;
    if (!videoEl) return;
    if (videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    }
    if (stream) {
      void videoEl.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (isBroadcasting && videoPreviewRef.current && activeStreamRef.current) {
      attachPreviewStream(activeStreamRef.current);
    }
  }, [isBroadcasting, camActive, isScreenSharing, attachPreviewStream]);

  // Keep chat scrolled to latest message
  useEffect(() => {
    if (chatOpen && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages, chatOpen]);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const subscribeLiveChannel = useCallback(
    (session: LiveBroadcastSession, currentUserId: string) => {
      const chName = `space:live:${session.id}`;
      const existing = supabase.getChannels().find((c) => c.topic === `realtime:${chName}`);
      if (existing) supabase.removeChannel(existing);

      const ch = supabase.channel(chName, {
        config: { broadcast: { self: true }, presence: { key: currentUserId } },
      });

      ch.on("broadcast", { event: "chat" }, ({ payload }) => {
        if (!payload) return;
        setChatMessages((prev) => [...prev.slice(-80), payload as LiveChatMessage]);
        if (!chatOpenRef.current) {
          setUnreadChat((c) => c + 1);
        }
      })
        .on("broadcast", { event: "reaction" }, ({ payload }) => {
          if (!payload) return;
          setLikesCount((prev) => prev + 1);
          setFloatingReactions((prev) => [...prev.slice(-15), payload as LiveReaction]);
        })
        .on("broadcast", { event: "hand_raise" }, ({ payload }) => {
          if (!payload?.userId) return;
          const p = payload as {
            userId: string;
            userName: string;
            userHandle: string;
            userAvatar?: string | null;
            raised: boolean;
            timestamp?: number;
          };
          setRaisedHands((prev) => {
            if (!p.raised) return prev.filter((h) => h.userId !== p.userId);
            if (prev.some((h) => h.userId === p.userId)) return prev;
            toast(`${p.userName} raised their hand`);
            return [
              ...prev,
              {
                userId: p.userId,
                userName: p.userName,
                userHandle: p.userHandle,
                userAvatar: p.userAvatar,
                at: p.timestamp || Date.now(),
              },
            ];
          });
        })
        .on("broadcast", { event: "moderation:delete_msg" }, ({ payload }) => {
          if (payload?.messageId) {
            setChatMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
          }
        })
        .on("broadcast", { event: "moderation:clear_chat" }, () => {
          setChatMessages([]);
        })
        .on("presence", { event: "sync" }, () => {
          const state = ch.presenceState() as Record<
            string,
            { userId?: string; name?: string; handle?: string; avatar?: string | null; isHost?: boolean }[]
          >;
          const list = Object.entries(state).map(([key, metas]) => {
            const m = metas?.[0] || {};
            return {
              userId: m.userId || key,
              name: m.name || "Viewer",
              handle: m.handle,
              avatar: m.avatar,
              isHost: Boolean(m.isHost),
            };
          });
          setParticipants(list);
          // STRICT RULE: Host NEVER counts as a viewer watching their own live stream
          const realViewers = list.filter((p) => !p.isHost && p.userId !== session.hostId);
          setViewerCount(realViewers.length);
        })
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED") {
            await ch.track({
              userId: currentUserId,
              name: profile?.display_name || "Host",
              handle: profile?.handle || "host",
              avatar: profile?.avatar_url,
              isHost: true,
              onlineAt: Date.now(),
            });
            SpaceService.updateLiveStatus(session.id, "live");
          }
        });

      channelRef.current = ch;
    },
    [profile?.display_name]
  );

  const handleStartBroadcast = useCallback(
    async (
      title: string,
      category: LiveBroadcastSession["category"],
      visibility: LiveBroadcastSession["visibility"]
    ) => {
      if (!user) {
        toast.error("Please sign in to go live");
        return;
      }

      try {
        void triggerMediumHaptic();
        const session = SpaceService.createLiveSession({
          hostId: user.id,
          hostName: profile?.display_name || "Creator",
          hostHandle: profile?.handle || "creator",
          hostAvatar: profile?.avatar_url,
          title: title.trim() || "Live on Flick Space",
          category,
          visibility,
          allowComments: true,
          allowGuestInvites: true,
        });

        setChatMessages([]);
        setRaisedHands([]);
        setChatLocked(false);
        setSidebarTab("chat");
        setUnreadChat(0);
        setLikesCount(0);
        setViewerCount(0);
        setIsScreenSharing(false);
        setFitMode("contain");
        setCurrentSession(session);
        setIsBroadcasting(true);

        const engine = new WebRtcEngine(user.id);
        rtcEngineRef.current = engine;
        const stream = await engine.startLocalMedia(camActive, micActive, facingMode);
        attachPreviewStream(stream);

        engine.initSignaling(`space:live:${session.id}:rtc`, true);
        subscribeLiveChannel(session, user.id);
        toast.success("You're live now");
      } catch (err) {
        toast.error(`Couldn't start live: ${(err as Error).message}`);
        setIsBroadcasting(false);
        setCurrentSession(null);
      }
    },
    [user, profile, camActive, micActive, facingMode, attachPreviewStream, subscribeLiveChannel]
  );

  // Sync active sessions & listen for GoLiveModal start trigger
  useEffect(() => {
    const handleSync = () => {
      setActiveSessions(
        SpaceService.getLiveSessions().filter((s) => s.status === "live" || s.status === "starting")
      );
    };
    window.addEventListener("flick:space-live-updated", handleSync);

    const handleExternalStart = (e: Event) => {
      const custom = e as CustomEvent<{
        title: string;
        category: LiveBroadcastSession["category"];
        visibility: LiveBroadcastSession["visibility"];
      }>;
      if (custom.detail) {
        void handleStartBroadcast(
          custom.detail.title,
          custom.detail.category,
          custom.detail.visibility
        );
      }
    };
    window.addEventListener("flick:start-broadcast", handleExternalStart);

    return () => {
      window.removeEventListener("flick:space-live-updated", handleSync);
      window.removeEventListener("flick:start-broadcast", handleExternalStart);
    };
  }, [handleStartBroadcast]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (rtcEngineRef.current) {
        rtcEngineRef.current.close();
        rtcEngineRef.current = null;
      }
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, []);

  const handleResumeBroadcast = async (session: LiveBroadcastSession) => {
    if (!user) return;
    try {
      void triggerMediumHaptic();
      setCurrentSession(session);
      setIsBroadcasting(true);
      setIsScreenSharing(false);
      setFitMode("contain");
      setViewerCount(Math.max(0, session.viewerCount || 0));
      setLikesCount(session.likesCount || 0);

      if (rtcEngineRef.current) rtcEngineRef.current.close();
      if (channelRef.current) supabase.removeChannel(channelRef.current);

      const engine = new WebRtcEngine(user.id);
      rtcEngineRef.current = engine;
      const stream = await engine.startLocalMedia(camActive, micActive, facingMode);
      attachPreviewStream(stream);

      engine.initSignaling(`space:live:${session.id}:rtc`, true);
      subscribeLiveChannel(session, user.id);
      toast.success("Back live");
    } catch (err) {
      toast.error(`Couldn't rejoin: ${(err as Error).message}`);
      setIsBroadcasting(false);
      setCurrentSession(null);
    }
  };

  const handleEndBroadcast = () => {
    if (!currentSession) return;
    void triggerMediumHaptic();

    if (channelRef.current) {
      void channelRef.current.send({
        type: "broadcast",
        event: "live:status_changed",
        payload: { status: "ended" },
      });
    }

    SpaceService.updateLiveStatus(currentSession.id, "ended");

    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    if (rtcEngineRef.current) {
      rtcEngineRef.current.close();
      rtcEngineRef.current = null;
    }
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }

    activeStreamRef.current = null;
    setIsScreenSharing(false);
    setIsBroadcasting(false);
    setCurrentSession(null);
    toast("Live session ended");
  };

  const handleFlipCamera = async () => {
    if (isScreenSharing) return;
    void triggerLightHaptic();
    const nextMode = facingMode === "user" ? "environment" : "user";
    setFacingMode(nextMode);
    if (rtcEngineRef.current) {
      try {
        const stream = await rtcEngineRef.current.switchCamera(nextMode);
        attachPreviewStream(stream);
        toast(`Switched to ${nextMode === "user" ? "front" : "rear"} camera`);
      } catch {
        toast.error("Could not switch camera");
      }
    }
  };

  const handleToggleMic = () => {
    void triggerLightHaptic();
    const next = !micActive;
    setMicActive(next);
    rtcEngineRef.current?.toggleMic(next);
  };

  const handleToggleCam = () => {
    void triggerLightHaptic();
    const next = !camActive;
    setCamActive(next);
    rtcEngineRef.current?.toggleCam(next);
  };

  const handleToggleScreenShare = async () => {
    if (!rtcEngineRef.current) return;
    void triggerLightHaptic();

    if (isScreenSharing) {
      const camStream = await rtcEngineRef.current.stopScreenShare();
      setIsScreenSharing(false);
      setFitMode("contain");
      attachPreviewStream(camStream);
      void channelRef.current?.send({
        type: "broadcast",
        event: "presenter:state",
        payload: { isScreenSharing: false },
      });
      toast("Returned to camera");
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      toast.error("Screen sharing isn't supported on this browser or device.");
      return;
    }

    try {
      const screenStream = await rtcEngineRef.current.startScreenShare(() => {
        void (async () => {
          const restored = await rtcEngineRef.current?.stopScreenShare();
          setIsScreenSharing(false);
          attachPreviewStream(restored || null);
          void channelRef.current?.send({
            type: "broadcast",
            event: "presenter:state",
            payload: { isScreenSharing: false },
          });
        })();
      });
      setIsScreenSharing(true);
      setFitMode("contain");
      attachPreviewStream(screenStream);
      void channelRef.current?.send({
        type: "broadcast",
        event: "presenter:state",
        payload: { isScreenSharing: true },
      });
      toast.success("Sharing your screen");
    } catch (err) {
      const name = (err as DOMException)?.name;
      if (name !== "NotAllowedError" && name !== "AbortError") {
        toast.error((err as Error).message || "Could not start screen sharing");
      }
    }
  };

  const handleToggleChatLock = () => {
    void triggerLightHaptic();
    const next = !chatLocked;
    setChatLocked(next);
    void channelRef.current?.send({
      type: "broadcast",
      event: "moderation:chat_locked",
      payload: { locked: next },
    });
    toast(next ? "Chat paused for viewers" : "Chat reopened for viewers");
  };

  const handleDeleteChatMessage = (messageId: string) => {
    void triggerLightHaptic();
    setChatMessages((prev) => prev.filter((m) => m.id !== messageId));
    void channelRef.current?.send({
      type: "broadcast",
      event: "moderation:delete_msg",
      payload: { messageId },
    });
  };

  const handleClearChat = () => {
    void triggerLightHaptic();
    setChatMessages([]);
    void channelRef.current?.send({
      type: "broadcast",
      event: "moderation:clear_chat",
      payload: {},
    });
    toast("Chat cleared");
  };

  const handleLowerHand = (targetUserId: string | "all") => {
    void triggerLightHaptic();
    if (targetUserId === "all") {
      setRaisedHands([]);
    } else {
      setRaisedHands((prev) => prev.filter((h) => h.userId !== targetUserId));
    }
    void channelRef.current?.send({
      type: "broadcast",
      event: "moderation:lower_hand",
      payload: { userId: targetUserId },
    });
  };

  const handleRemoveParticipant = (targetUserId: string, name: string) => {
    void triggerMediumHaptic();
    setRaisedHands((prev) => prev.filter((h) => h.userId !== targetUserId));
    setParticipants((prev) => prev.filter((p) => p.userId !== targetUserId));
    void channelRef.current?.send({
      type: "broadcast",
      event: "moderation:remove_user",
      payload: { userId: targetUserId },
    });
    toast(`Removed ${name} from the room`);
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageRef.current) {
        await stageRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      /* fullscreen not supported */
    }
  };

  const handleShareLive = async () => {
    if (!currentSession) return;
    await shareOrCopyAppLink({
      title: currentSession.title,
      text: `Join ${currentSession.hostName} live on Flick`,
      url: getLiveShareUrl(currentSession.id),
      copiedMessage: "Live link copied!",
    });
  };

  const handleSendHostComment = () => {
    if (!chatInput.trim() || !channelRef.current || !user) return;
    const msg: LiveChatMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionId: currentSession?.id || "",
      userId: user.id,
      userName: profile?.display_name || "Host",
      userHandle: profile?.handle || "host",
      userAvatar: profile?.avatar_url,
      message: chatInput.trim(),
      timestamp: Date.now(),
      isHost: true,
    };
    void channelRef.current.send({
      type: "broadcast",
      event: "chat",
      payload: msg,
    });
    setChatInput("");
  };

  // Full-screen Zoom-style Meeting / Class Stage when actively live
  if (isBroadcasting && currentSession) {
    const showVideoFeed = isScreenSharing || camActive;
    const shouldMirror = !isScreenSharing && facingMode === "user";

    return (
      <div
        ref={stageRef}
        className="fixed inset-0 z-50 bg-[#070709] text-white flex flex-col select-none overflow-hidden"
      >
        {/* Top Bar */}
        <header className="shrink-0 h-14 px-3 sm:px-5 bg-[#0a0b0e]/95 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2.5 py-1 rounded-full bg-rose-600 text-white font-bold text-[11px] flex items-center gap-1.5 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              LIVE
            </span>
            <h2 className="font-display font-bold text-sm sm:text-base truncate">
              {currentSession.title}
            </h2>
            <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-300 shrink-0 pl-2 border-l border-white/15">
              <span className="flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {viewerCount}
              </span>
              <span className="flex items-center gap-1">
                <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500" />
                {likesCount}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFitMode((m) => (m === "contain" ? "cover" : "contain"))}
              className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 transition"
              title={fitMode === "contain" ? "Fill screen" : "Fit full frame"}
            >
              <Scan className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{fitMode === "contain" ? "Fit" : "Fill"}</span>
            </button>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/15 grid place-items-center transition"
              title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleEndBroadcast}
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              End Live
            </button>
          </div>
        </header>

        {/* Main Meeting Area: Full Widescreen Video + Toggleable Chat Sidebar */}
        <div className="flex-1 min-h-0 flex relative overflow-hidden">
          {/* Video Stage */}
          <div className="flex-1 min-w-0 min-h-0 relative bg-black flex items-center justify-center overflow-hidden p-0 sm:p-3">
            <div className="relative w-full h-full flex items-center justify-center rounded-none sm:rounded-2xl overflow-hidden bg-[#0b0c10] sm:border sm:border-white/10">
              <video
                ref={videoPreviewRef}
                playsInline
                autoPlay
                muted
                className={`w-full h-full transition-all ${
                  fitMode === "contain" ? "object-contain" : "object-cover"
                } ${shouldMirror ? "scale-x-[-1]" : ""} ${showVideoFeed ? "opacity-100" : "opacity-0"}`}
              />

              {!showVideoFeed && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0e0f14]">
                  <Avatar
                    url={profile?.avatar_url}
                    name={profile?.display_name || "Host"}
                    size={96}
                    ring
                  />
                  <div className="text-center">
                    <p className="font-bold text-base text-white">
                      {profile?.display_name || "Host"}
                    </p>
                    <p className="text-xs text-zinc-400">Camera is off</p>
                  </div>
                </div>
              )}

              {/* Subtle presenter tag */}
              <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-md text-xs font-medium text-white flex items-center gap-1.5 border border-white/10">
                {!micActive && <MicOff className="w-3.5 h-3.5 text-rose-400" />}
                <span className="truncate max-w-[180px]">
                  {isScreenSharing ? "Presenting your screen" : profile?.display_name || "You"}
                </span>
              </div>

              {/* Mobile stats badge */}
              <div className="sm:hidden absolute top-3 left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md text-[11px] border border-white/10">
                <Users className="w-3 h-3" />
                <span>{viewerCount}</span>
                <Heart className="w-3 h-3 fill-rose-500 text-rose-500 ml-1" />
                <span>{likesCount}</span>
              </div>

              {/* Floating Reactions */}
              <div className="absolute bottom-14 right-4 z-20 pointer-events-none flex flex-col items-center gap-1.5">
                <AnimatePresence>
                  {floatingReactions.slice(-6).map((r) => (
                    <motion.div
                      key={r.id}
                      initial={{ opacity: 1, y: 0, scale: 0.85 }}
                      animate={{ opacity: 0, y: -90, scale: 1.35 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 1.4, ease: "easeOut" }}
                      className="text-2xl"
                    >
                      {r.emoji}
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>
          </div>

          {/* Toggleable Live Chat Sidebar (Docked on desktop, overlay drawer on mobile) */}
          <AnimatePresence>
            {chatOpen && (
              <motion.aside
                initial={{ x: 320, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: 320, opacity: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="fixed md:relative right-0 top-14 bottom-[72px] md:top-0 md:bottom-0 w-full max-w-xs sm:w-80 lg:w-96 bg-[#0e0f12] border-l border-white/10 flex flex-col z-30 shrink-0"
              >
                <div className="h-12 px-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                  <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setSidebarTab("chat")}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition ${
                        sidebarTab === "chat"
                          ? "bg-white/15 text-white"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarTab("people")}
                      className={`relative px-2.5 py-1 rounded-lg text-xs font-bold transition inline-flex items-center gap-1 ${
                        sidebarTab === "people"
                          ? "bg-white/15 text-white"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      <Shield className="w-3 h-3 text-emerald-400" />
                      <span>Host ({viewerCount})</span>
                      {raisedHands.length > 0 && (
                        <span className="ml-0.5 px-1.5 rounded-full bg-amber-400 text-black text-[10px] font-black">
                          {raisedHands.length}
                        </span>
                      )}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setChatOpen(false)}
                    className="w-7 h-7 rounded-lg hover:bg-white/10 grid place-items-center text-zinc-400 hover:text-white transition"
                    aria-label="Close panel"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {sidebarTab === "chat" ? (
                  <>
                    {/* Quick Host Chat Controls */}
                    <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 bg-white/[0.02] shrink-0">
                      <button
                        type="button"
                        onClick={handleToggleChatLock}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition ${
                          chatLocked
                            ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                            : "bg-white/5 text-zinc-300 hover:bg-white/10 border border-white/10"
                        }`}
                      >
                        {chatLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        <span>{chatLocked ? "Chat locked" : "Lock chat"}</span>
                      </button>
                      {chatMessages.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearChat}
                          className="text-[11px] font-semibold text-zinc-400 hover:text-rose-400 transition inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      )}
                    </div>

                    <div
                      ref={chatScrollRef}
                      className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5"
                    >
                      {chatMessages.length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-500">
                          <MessageSquare className="w-7 h-7 mb-2 opacity-60" />
                          <p className="text-xs">Messages from viewers will appear here.</p>
                        </div>
                      ) : (
                        chatMessages.map((msg) => (
                          <div key={msg.id} className="group flex items-start gap-2 text-xs">
                            <Avatar url={msg.userAvatar} name={msg.userName} size={26} />
                            <div className="min-w-0 flex-1 bg-white/5 border border-white/5 rounded-xl px-2.5 py-1.5">
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`font-bold truncate ${
                                      msg.isHost ? "text-emerald-400" : "text-zinc-200"
                                    }`}
                                  >
                                    {msg.userName}
                                  </span>
                                  {msg.isHost && (
                                    <span className="text-[10px] font-semibold text-emerald-400">
                                      Host
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteChatMessage(msg.id)}
                                  className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-rose-500/20 text-zinc-500 hover:text-rose-400 transition shrink-0"
                                  title="Delete message"
                                  aria-label="Delete message"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                              <p className="text-zinc-200 break-words mt-0.5 leading-snug">
                                {msg.message}
                              </p>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="p-3 border-t border-white/10 flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleSendHostComment();
                        }}
                        placeholder="Send a message..."
                        className="flex-1 bg-white/10 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={handleSendHostComment}
                        className="w-9 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black grid place-items-center transition shrink-0"
                        aria-label="Send message"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
                    {/* Raised Hands Queue */}
                    <section className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                          <Hand className="w-3.5 h-3.5" />
                          <span>Raised Hands ({raisedHands.length})</span>
                        </h4>
                        {raisedHands.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleLowerHand("all")}
                            className="text-[10px] font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1"
                          >
                            <CheckCheck className="w-3 h-3" />
                            <span>Lower all</span>
                          </button>
                        )}
                      </div>
                      {raisedHands.length === 0 ? (
                        <p className="text-xs text-zinc-500 bg-white/[0.03] rounded-xl p-3 border border-white/5">
                          No hands raised right now.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {raisedHands.map((h) => (
                            <div
                              key={h.userId}
                              className="flex items-center justify-between gap-2 p-2 rounded-xl bg-amber-500/10 border border-amber-500/25"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Avatar url={h.userAvatar} name={h.userName} size={28} />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">
                                    {h.userName}
                                  </div>
                                  <div className="text-[10px] text-amber-300 truncate">
                                    @{h.userHandle}
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleLowerHand(h.userId)}
                                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white shrink-0"
                              >
                                Lower
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* Participants & Remove Controls */}
                    <section className="space-y-2">
                      <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5" />
                        <span>In Room ({participants.length || viewerCount})</span>
                      </h4>
                      <div className="space-y-1.5">
                        {participants.map((p) => (
                          <div
                            key={p.userId}
                            className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white/[0.04] border border-white/5"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Avatar url={p.avatar} name={p.name} size={28} />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-white truncate">
                                  {p.name}
                                </div>
                                <div className="text-[10px] text-zinc-400 truncate">
                                  {p.isHost ? "Host" : p.handle ? `@${p.handle}` : "Viewer"}
                                </div>
                              </div>
                            </div>
                            {!p.isHost && p.userId !== user?.id && (
                              <button
                                type="button"
                                onClick={() => handleRemoveParticipant(p.userId, p.name)}
                                className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white transition shrink-0"
                                title={`Remove ${p.name}`}
                                aria-label={`Remove ${p.name}`}
                              >
                                <UserX className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                )}
              </motion.aside>
            )}
          </AnimatePresence>
        </div>

        {/* Bottom Zoom-Style Meeting Controls */}
        <footer className="shrink-0 min-h-[72px] px-3 sm:px-6 py-2.5 bg-[#0a0b0e] border-t border-white/10 flex items-center justify-center gap-2 sm:gap-3 flex-wrap">
          <ControlButton
            onClick={handleToggleMic}
            active={micActive}
            danger={!micActive}
            icon={micActive ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            label={micActive ? "Mute" : "Unmute"}
          />
          <ControlButton
            onClick={handleToggleCam}
            active={camActive}
            danger={!camActive}
            icon={camActive ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            label={camActive ? "Stop Video" : "Start Video"}
          />
          <ControlButton
            onClick={handleToggleScreenShare}
            highlight={isScreenSharing}
            icon={isScreenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
            label={isScreenSharing ? "Stop Share" : "Share Screen"}
          />
          {!isScreenSharing && (
            <ControlButton
              onClick={handleFlipCamera}
              icon={<SwitchCamera className="w-5 h-5" />}
              label="Flip"
            />
          )}
          <ControlButton
            onClick={handleShareLive}
            icon={<Share2 className="w-5 h-5" />}
            label="Invite"
          />
          <ControlButton
            onClick={() => {
              setChatOpen(true);
              setSidebarTab("people");
            }}
            highlight={chatOpen && sidebarTab === "people"}
            badge={raisedHands.length > 0 ? raisedHands.length : undefined}
            icon={<Hand className="w-5 h-5" />}
            label="Hands"
          />
          <ControlButton
            onClick={() => {
              if (chatOpen && sidebarTab === "chat") setChatOpen(false);
              else {
                setChatOpen(true);
                setSidebarTab("chat");
              }
            }}
            highlight={chatOpen && sidebarTab === "chat"}
            badge={!chatOpen && unreadChat > 0 ? unreadChat : undefined}
            icon={<MessageSquare className="w-5 h-5" />}
            label="Chat"
          />
          <button
            type="button"
            onClick={handleEndBroadcast}
            className="sm:hidden flex flex-col items-center justify-center gap-1 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold transition"
          >
            <LogOut className="w-5 h-5" />
            <span>End</span>
          </button>
        </footer>
      </div>
    );
  }

  // Regular Live Directory & Start Broadcast Launchpad
  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      <div className="flex-1 w-full h-full overflow-y-auto no-scrollbar p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
        {/* Hero Banner */}
        <div className="relative rounded-3xl overflow-hidden bg-gradient-to-r from-emerald-950/70 via-zinc-900 to-zinc-950 border border-emerald-500/25 p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-xl">
          <div className="space-y-2 text-center sm:text-left max-w-xl">
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-white tracking-tight">
              Host live classes &amp; shows
            </h2>
            <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
              Go live in full widescreen, share your screen for lessons or presentations, and talk with everyone watching in one place.
            </p>
          </div>

          <button
            type="button"
            onClick={onRequestGoLiveModal}
            className="py-3 px-6 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm shadow-lg shadow-emerald-500/20 active:scale-95 transition flex items-center gap-2 shrink-0"
          >
            <Radio className="w-4 h-4" />
            <span>Go Live</span>
          </button>
        </div>

        {/* Active Live Broadcasts Grid */}
        <div className="space-y-4">
          {activeSessions.find((s) => s.hostId === user?.id) && (
            <div className="rounded-2xl p-4 bg-gradient-to-r from-rose-950/80 via-zinc-900 to-zinc-950 border border-rose-500/40 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
              <div className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-rose-500 animate-pulse shrink-0" />
                <div>
                  <p className="text-xs font-bold text-white">
                    Your live session is open:{" "}
                    <span className="text-rose-400">
                      &ldquo;{activeSessions.find((s) => s.hostId === user?.id)?.title}&rdquo;
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {activeSessions.find((s) => s.hostId === user?.id)?.viewerCount || 0} watching
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => {
                    const mine = activeSessions.find((s) => s.hostId === user?.id);
                    if (mine) void handleResumeBroadcast(mine);
                  }}
                  className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5"
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>Rejoin Studio</span>
                </button>
                <button
                  onClick={() => {
                    const mine = activeSessions.find((s) => s.hostId === user?.id);
                    if (mine) {
                      SpaceService.updateLiveStatus(mine.id, "ended");
                      toast("Live session ended");
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground text-xs font-semibold transition"
                >
                  End
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              <h3 className="font-display font-bold text-lg text-foreground">Live Now</h3>
            </div>
            <span className="text-xs text-muted-foreground">{activeSessions.length} active</span>
          </div>

          {activeSessions.length === 0 ? (
            <div className="py-16 text-center space-y-3 rounded-3xl bg-card border border-border p-8 max-w-md mx-auto">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-500 grid place-items-center mx-auto">
                <Radio className="w-7 h-7" />
              </div>
              <h4 className="font-display font-bold text-base text-foreground">
                Nothing live right now
              </h4>
              <p className="text-xs text-muted-foreground">
                Start a full-screen class, talk, or live show whenever you&apos;re ready.
              </p>
              <button
                type="button"
                onClick={onRequestGoLiveModal}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs active:scale-95 transition"
              >
                Start Live
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {activeSessions.map((session) => {
                const isMyBroadcast = user?.id === session.hostId;
                return (
                  <div
                    key={session.id}
                    className={`group rounded-3xl overflow-hidden transition flex flex-col justify-between ${
                      isMyBroadcast
                        ? "bg-rose-950/20 border-2 border-rose-500/60 shadow-lg"
                        : "bg-card border border-border shadow-sm hover:shadow-md"
                    }`}
                  >
                    <div className="relative aspect-video w-full bg-zinc-950 overflow-hidden flex items-center justify-center">
                      <div className="w-16 h-16 rounded-full bg-rose-500/20 text-rose-500 grid place-items-center">
                        <Radio className="w-8 h-8" />
                      </div>

                      <div className="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                          LIVE
                        </span>
                        {isMyBroadcast && (
                          <span className="px-2.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center gap-1">
                            <Sparkles className="w-2.5 h-2.5" />
                            YOURS
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px]">
                          {session.category}
                        </span>
                      </div>

                      <div className="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-md text-white text-[10px] flex items-center gap-1">
                        <Users className="w-3 h-3 text-zinc-300" />
                        <span>{session.viewerCount}</span>
                      </div>

                      <div className="absolute bottom-3 inset-x-3 text-white">
                        <h4 className="font-display font-bold text-sm truncate drop-shadow-sm">
                          {session.title}
                        </h4>
                      </div>
                    </div>

                    <div className="p-4 space-y-3">
                      <div className="flex items-center gap-2.5">
                        <Avatar
                          url={session.hostAvatar}
                          name={session.hostName}
                          size={36}
                          ring
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs text-foreground truncate flex items-center gap-1">
                            <span>{session.hostName}</span>
                            {isMyBroadcast && (
                              <span className="text-[10px] text-rose-400 font-semibold">(You)</span>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            @{session.hostHandle}
                          </div>
                        </div>
                      </div>

                      {isMyBroadcast ? (
                        <button
                          type="button"
                          onClick={() => void handleResumeBroadcast(session)}
                          className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs active:scale-95 transition flex items-center justify-center gap-1.5"
                        >
                          <Radio className="w-3.5 h-3.5" />
                          <span>Rejoin Studio</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onJoinAsViewer(session)}
                          className="w-full py-2.5 rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 font-bold text-xs active:scale-95 transition flex items-center justify-center gap-1.5 hover:opacity-90"
                        >
                          <Eye className="w-3.5 h-3.5 text-emerald-500" />
                          <span>Join Live</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ControlButton({
  icon,
  label,
  onClick,
  danger,
  highlight,
  badge,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  highlight?: boolean;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[72px] px-2.5 py-2 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
        danger
          ? "bg-rose-600 hover:bg-rose-500 text-white"
          : highlight
          ? "bg-emerald-500 text-black hover:bg-emerald-400"
          : "bg-white/10 hover:bg-white/15 text-white"
      }`}
    >
      {badge !== undefined && badge > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold grid place-items-center">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {icon}
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}
