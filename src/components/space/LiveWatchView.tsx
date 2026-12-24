import { useState, useRef, useEffect } from "react";
import {
  Users,
  Heart,
  Send,
  X,
  Share2,
  Volume2,
  VolumeX,
  MessageSquare,
  Maximize2,
  Minimize2,
  Scan,
  LogOut,
  Loader2,
  Hand,
  Lock,
  MonitorUp,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { triggerLightHaptic } from "@/lib/haptics";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "@/components/Avatar";
import { WebRtcEngine } from "@/lib/space/webRtcEngine";
import { SpaceService } from "@/lib/space/spaceService";
import { getLiveShareUrl, shareOrCopyAppLink } from "@/lib/appLinks";
import type { LiveBroadcastSession, LiveChatMessage, LiveReaction } from "@/lib/space/types";

interface Props {
  session: LiveBroadcastSession;
  onClose: () => void;
}

export function LiveWatchView({ session, onClose }: Props) {
  const { user, profile } = useAuth();
  const [viewerCount, setViewerCount] = useState(Math.max(0, session.viewerCount || 0));
  const [likesCount, setLikesCount] = useState(session.likesCount || 0);
  const [isMuted, setIsMuted] = useState(false);
  const [fitMode, setFitMode] = useState<"contain" | "cover">("contain");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : false
  );
  const [unreadChat, setUnreadChat] = useState(0);
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [floatingReactions, setFloatingReactions] = useState<LiveReaction[]>([]);
  const [handRaised, setHandRaised] = useState(false);
  const [chatLocked, setChatLocked] = useState(false);
  const [hostSharingScreen, setHostSharingScreen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatOpenRef = useRef(chatOpen);
  const rtcEngineRef = useRef<WebRtcEngine | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnreadChat(0);
  }, [chatOpen]);

  useEffect(() => {
    if (chatOpen && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages, chatOpen]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!user) return;

    const engine = new WebRtcEngine(
      user.id,
      (remoteStream) => {
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
          void remoteVideoRef.current.play().catch(() => {});
        }
      },
      (state) => {
        if (state === "disconnected" || state === "failed") {
          toast("Reconnecting to live session…");
        }
      }
    );
    rtcEngineRef.current = engine;

    const chName = `space:live:${session.id}`;
    engine.initSignaling(`space:live:${session.id}:rtc`, false);

    const existing = supabase.getChannels().find((c) => c.topic === `realtime:${chName}`);
    if (existing) supabase.removeChannel(existing);

    const ch = supabase.channel(chName, {
      config: { broadcast: { self: true }, presence: { key: user.id } },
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
      .on("broadcast", { event: "live:status_changed" }, ({ payload }) => {
        if (payload?.status === "ended") {
          toast("This live session has ended.");
          onClose();
        }
      })
      .on("broadcast", { event: "moderation:chat_locked" }, ({ payload }) => {
        const locked = Boolean(payload?.locked);
        setChatLocked(locked);
        toast(locked ? "Host paused chat" : "Host reopened chat");
      })
      .on("broadcast", { event: "moderation:delete_msg" }, ({ payload }) => {
        if (payload?.messageId) {
          setChatMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
        }
      })
      .on("broadcast", { event: "moderation:clear_chat" }, () => {
        setChatMessages([]);
      })
      .on("broadcast", { event: "moderation:lower_hand" }, ({ payload }) => {
        if (payload?.userId === "all" || payload?.userId === user.id) {
          setHandRaised(false);
        }
      })
      .on("broadcast", { event: "moderation:remove_user" }, ({ payload }) => {
        if (payload?.userId === user.id) {
          toast.error("The host removed you from this session.");
          onClose();
        }
      })
      .on("broadcast", { event: "presenter:state" }, ({ payload }) => {
        setHostSharingScreen(Boolean(payload?.isScreenSharing));
      })
      .on("presence", { event: "sync" }, () => {
        const state = ch.presenceState() as Record<string, { userId?: string; isHost?: boolean }[]>;
        const nonHostViewers = Object.entries(state).filter(([key, metas]) => {
          const m = metas?.[0];
          return key !== session.hostId && m?.userId !== session.hostId && !m?.isHost;
        });
        setViewerCount(nonHostViewers.length);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await ch.track({
            userId: user.id,
            name: profile?.display_name || "Viewer",
            handle: profile?.handle || "viewer",
            avatar: profile?.avatar_url,
            isHost: false,
            onlineAt: Date.now(),
          });
        }
      });

    channelRef.current = ch;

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
  }, [session.id, user?.id, onClose, profile?.display_name]);

  const handleSendComment = () => {
    if (chatLocked) {
      toast.info("Chat is currently paused by the host.");
      return;
    }
    if (!chatInput.trim() || !channelRef.current || !user) return;
    const msg: LiveChatMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionId: session.id,
      userId: user.id,
      userName: profile?.display_name || "Viewer",
      userHandle: profile?.handle || "viewer",
      userAvatar: profile?.avatar_url,
      message: chatInput.trim(),
      timestamp: Date.now(),
      isHost: false,
    };
    void channelRef.current.send({
      type: "broadcast",
      event: "chat",
      payload: msg,
    });
    setChatInput("");
  };

  const handleToggleRaiseHand = () => {
    void triggerLightHaptic();
    if (!channelRef.current || !user) return;
    const next = !handRaised;
    setHandRaised(next);
    void channelRef.current.send({
      type: "broadcast",
      event: "hand_raise",
      payload: {
        userId: user.id,
        userName: profile?.display_name || "Viewer",
        userHandle: profile?.handle || "viewer",
        userAvatar: profile?.avatar_url,
        raised: next,
        timestamp: Date.now(),
      },
    });
    toast(next ? "Hand raised — host notified" : "Hand lowered");
  };

  const handleSendReaction = (emoji: string) => {
    void triggerLightHaptic();
    if (!channelRef.current || !user) return;
    const reaction: LiveReaction = {
      id: `react_${Date.now()}_${Math.random()}`,
      emoji,
      userId: user.id,
      timestamp: Date.now(),
    };
    void channelRef.current.send({
      type: "broadcast",
      event: "reaction",
      payload: reaction,
    });
    SpaceService.incrementLiveLikes(session.id);
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageRef.current) {
        await stageRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      /* fullscreen unavailable */
    }
  };

  const handleShare = async () => {
    await shareOrCopyAppLink({
      title: session.title,
      text: `Watch ${session.hostName} live on Flick`,
      url: getLiveShareUrl(session.id),
      copiedMessage: "Live link copied!",
    });
  };

  const handleLeave = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onClose();
  };

  return (
    <div
      ref={stageRef}
      className="fixed inset-0 z-50 bg-[#070709] text-white flex flex-col select-none overflow-hidden"
    >
      {/* Top Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-5 bg-[#0a0b0e]/95 border-b border-white/10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar url={session.hostAvatar} name={session.hostName} size={32} ring />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-sm font-bold truncate">{session.title}</span>
              <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold text-[10px] shrink-0">
                LIVE
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 truncate">
              {session.hostName} · @{session.hostHandle}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/5 text-xs text-zinc-300 border border-white/10 mr-1">
            <Users className="w-3.5 h-3.5" />
            <span>{viewerCount}</span>
            <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500 ml-1" />
            <span>{likesCount}</span>
          </div>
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
            onClick={handleLeave}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-rose-600 grid place-items-center transition"
            title="Leave"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Meeting Area */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Video Stage */}
        <div className="flex-1 min-w-0 min-h-0 relative bg-black flex items-center justify-center overflow-hidden p-0 sm:p-3">
          <div className="relative w-full h-full flex items-center justify-center rounded-none sm:rounded-2xl overflow-hidden bg-[#0b0c10] sm:border sm:border-white/10">
            <video
              ref={remoteVideoRef}
              playsInline
              autoPlay
              muted={isMuted}
              onLoadedMetadata={() => setHasVideoFrame(true)}
              onPlaying={() => setHasVideoFrame(true)}
              className={`w-full h-full ${
                fitMode === "contain" ? "object-contain" : "object-cover"
              }`}
            />

            {!hasVideoFrame && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0e0f14]">
                <Avatar url={session.hostAvatar} name={session.hostName} size={84} ring />
                <div className="flex items-center gap-2 text-xs text-zinc-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  <span>Connecting to {session.hostName}…</span>
                </div>
              </div>
            )}

            {hostSharingScreen && (
              <div className="absolute top-3 left-3 sm:left-4 px-2.5 py-1 rounded-lg bg-emerald-500 text-black text-[11px] font-bold flex items-center gap-1.5 shadow-lg">
                <MonitorUp className="w-3.5 h-3.5" />
                <span>{session.hostName} is sharing screen</span>
              </div>
            )}

            {/* Mobile count pill */}
            <div className={`sm:hidden absolute ${hostSharingScreen ? "top-12" : "top-3"} left-3 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md text-[11px] border border-white/10`}>
              <Users className="w-3 h-3" />
              <span>{viewerCount}</span>
              <Heart className="w-3 h-3 fill-rose-500 text-rose-500 ml-1" />
              <span>{likesCount}</span>
            </div>

            {/* Floating Reactions */}
            <div className="absolute bottom-6 right-4 z-20 pointer-events-none flex flex-col items-center gap-1.5">
              <AnimatePresence>
                {floatingReactions.slice(-8).map((r) => (
                  <motion.div
                    key={r.id}
                    initial={{ opacity: 1, y: 0, scale: 0.85 }}
                    animate={{ opacity: 0, y: -90, scale: 1.4 }}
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

        {/* Toggleable Live Chat Sidebar */}
        <AnimatePresence>
          {chatOpen && (
            <motion.aside
              initial={{ x: 320, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 320, opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="fixed md:relative right-0 top-14 bottom-[72px] md:top-0 md:bottom-0 w-full max-w-xs sm:w-80 lg:w-96 bg-[#0e0f12] border-l border-white/10 flex flex-col z-30 shrink-0"
            >
              <div className="h-12 px-4 border-b border-white/10 flex items-center justify-between shrink-0">
                <span className="text-sm font-bold">Live Chat</span>
                <button
                  type="button"
                  onClick={() => setChatOpen(false)}
                  className="w-7 h-7 rounded-lg hover:bg-white/10 grid place-items-center text-zinc-400 hover:text-white transition"
                  aria-label="Close chat"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div
                ref={chatScrollRef}
                className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5"
              >
                {chatMessages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-6 text-zinc-500">
                    <MessageSquare className="w-7 h-7 mb-2 opacity-60" />
                    <p className="text-xs">Say hello or ask a question.</p>
                  </div>
                ) : (
                  chatMessages.map((msg) => (
                    <div key={msg.id} className="flex items-start gap-2 text-xs">
                      <Avatar url={msg.userAvatar} name={msg.userName} size={26} />
                      <div className="min-w-0 flex-1 bg-white/5 border border-white/5 rounded-xl px-2.5 py-1.5">
                        <div className="flex items-center gap-1.5">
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
                        <p className="text-zinc-200 break-words mt-0.5 leading-snug">
                          {msg.message}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="p-3 border-t border-white/10 flex items-center gap-2 shrink-0">
                {chatLocked ? (
                  <div className="flex-1 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center justify-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Chat paused by host</span>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSendComment();
                      }}
                      placeholder="Write a message..."
                      className="flex-1 bg-white/10 border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={handleSendComment}
                      className="w-9 h-9 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black grid place-items-center transition shrink-0"
                      aria-label="Send message"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom Zoom-Style Controls */}
      <footer className="shrink-0 min-h-[72px] px-3 sm:px-6 py-2.5 bg-[#0a0b0e] border-t border-white/10 flex items-center justify-center gap-2 sm:gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => setIsMuted((m) => !m)}
          className={`flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[70px] px-2.5 py-2 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
            isMuted
              ? "bg-rose-600 hover:bg-rose-500 text-white"
              : "bg-white/10 hover:bg-white/15 text-white"
          }`}
        >
          {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
          <span>{isMuted ? "Unmute" : "Sound"}</span>
        </button>

        <div className="flex items-center gap-1.5 bg-white/5 border border-white/10 rounded-xl px-2 py-1.5">
          {["❤️", "🔥", "👏", "💯"].map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleSendReaction(emoji)}
              className="w-8 h-8 rounded-lg hover:bg-white/15 grid place-items-center text-base transition active:scale-125"
              title={`Send ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={handleToggleRaiseHand}
          className={`flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[70px] px-2.5 py-2 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
            handRaised
              ? "bg-amber-400 text-black hover:bg-amber-300"
              : "bg-white/10 hover:bg-white/15 text-white"
          }`}
        >
          <Hand className="w-5 h-5" />
          <span>{handRaised ? "Lower" : "Hand"}</span>
        </button>

        <button
          type="button"
          onClick={handleShare}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[70px] px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-[10px] font-semibold transition active:scale-95"
        >
          <Share2 className="w-5 h-5" />
          <span>Share</span>
        </button>

        <button
          type="button"
          onClick={() => setChatOpen((o) => !o)}
          className={`relative flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[70px] px-2.5 py-2 rounded-xl text-[10px] font-semibold transition active:scale-95 ${
            chatOpen
              ? "bg-emerald-500 text-black hover:bg-emerald-400"
              : "bg-white/10 hover:bg-white/15 text-white"
          }`}
        >
          {!chatOpen && unreadChat > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold grid place-items-center">
              {unreadChat > 99 ? "99+" : unreadChat}
            </span>
          )}
          <MessageSquare className="w-5 h-5" />
          <span>Chat</span>
        </button>

        <button
          type="button"
          onClick={handleLeave}
          className="flex flex-col items-center justify-center gap-1 min-w-[56px] sm:min-w-[70px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold transition active:scale-95"
        >
          <LogOut className="w-5 h-5" />
          <span>Leave</span>
        </button>
      </footer>
    </div>
  );
}
