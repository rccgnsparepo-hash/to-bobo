import { useState, useMemo, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Camera,
  ChevronUp,
  ChevronDown,
  MessageSquare,
  Mic,
  Pin,
  Radio,
  Reply,
  Send,
  Trash2,
  BellOff,
  Phone,
  PhoneMissed,
  Check,
  CheckCheck,
} from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { Avatar } from "@/components/Avatar";
import { triggerLightHaptic } from "@/lib/haptics";

export type DeckProfile = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
};

export type DeckConversationMeta = {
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

export type DeckDraft = {
  text?: string;
  hasVn?: boolean;
  vnDuration?: number;
  updatedAt: number;
};

type ChatDeckViewProps = {
  people: DeckProfile[];
  metaMap: Record<string, DeckConversationMeta>;
  draftsMap: Record<string, DeckDraft>;
  pinnedIds: string[];
  mutedSet: Set<string>;
  getIsTyping: (id: string) => boolean;
  getIsOnline: (id: string) => boolean;
  getIsLive: (id: string) => boolean;
  getLiveTitle: (id: string) => string | undefined;
  getRoomTitle: (id: string) => string | undefined;
  onOpenChat: (peerId: string) => void;
  onQuickCamera: (peerId: string) => void;
  onTogglePin: (peerId: string, name: string) => void;
  onDeleteThread: (peerId: string, name: string) => void;
};

const SPRING = { type: "spring" as const, stiffness: 430, damping: 30, mass: 0.78 };

export function ChatDeckView({
  people,
  metaMap,
  draftsMap,
  pinnedIds,
  mutedSet,
  getIsTyping,
  getIsOnline,
  getIsLive,
  getLiveTitle,
  getRoomTitle,
  onOpenChat,
  onQuickCamera,
  onTogglePin,
  onDeleteThread,
}: ChatDeckViewProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const wheelLockRef = useRef<number>(0);
  const didDragRef = useRef<boolean>(false);

  // Clamp index safely if conversations list changes
  useEffect(() => {
    if (people.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= people.length) {
      setActiveIndex(people.length - 1);
    }
  }, [people.length, activeIndex]);

  const unreadTotal = useMemo(
    () => people.reduce((acc, p) => acc + (metaMap[p.id]?.unreadCount || 0), 0),
    [people, metaMap]
  );

  const goNext = () => {
    if (people.length <= 1) return;
    void triggerLightHaptic();
    setDirection(1);
    setActiveIndex((prev) => (prev + 1) % people.length);
  };

  const goPrev = () => {
    if (people.length <= 1) return;
    void triggerLightHaptic();
    setDirection(-1);
    setActiveIndex((prev) => (prev - 1 + people.length) % people.length);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (people.length <= 1) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 260) return;
    if (Math.abs(e.deltaY) < 18) return;
    wheelLockRef.current = now;
    if (e.deltaY > 0) goNext();
    else goPrev();
  };

  if (people.length === 0) return null;

  // Build visible stack starting at activeIndex (max 4 layered cards)
  const stackCount = Math.min(people.length, 4);
  const visibleCards = Array.from({ length: stackCount }, (_, depth) => {
    const idx = (activeIndex + depth) % people.length;
    return { profile: people[idx], depth, listIndex: idx };
  });

  const activeProfile = visibleCards[0].profile;
  const activeMeta = metaMap[activeProfile.id];

  const renderStatusLine = (p: DeckProfile) => {
    const meta = metaMap[p.id];
    const isLive = getIsLive(p.id);
    const liveTitle = getLiveTitle(p.id);
    const roomTitle = getRoomTitle(p.id);
    const isTyping = getIsTyping(p.id);
    const draft = draftsMap[p.id];
    const hasUnread = Boolean(meta?.unreadCount && meta.unreadCount > 0);
    const isOnline = getIsOnline(p.id);

    if (isLive && liveTitle) {
      return (
        <div className="flex items-center gap-1.5 text-[14px] text-rose-400 font-bold truncate">
          <Radio className="w-4 h-4 animate-pulse shrink-0" />
          <span className="truncate">LIVE: {liveTitle}</span>
        </div>
      );
    }

    if (roomTitle) {
      return (
        <div className="flex items-center gap-1.5 text-[14px] text-purple-300 font-bold truncate">
          <Mic className="w-4 h-4 shrink-0 text-[#C5E863]" />
          <span className="truncate">In Room: {roomTitle}</span>
        </div>
      );
    }

    if (isTyping) {
      return (
        <div className="flex items-center gap-2 text-[14px] font-semibold text-snap">
          <span className="flex gap-1 items-center shrink-0">
            <span className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.1s]" />
            <span
              className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.1s]"
              style={{ animationDelay: "180ms" }}
            />
            <span
              className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce [animation-duration:1.1s]"
              style={{ animationDelay: "360ms" }}
            />
          </span>
          <span>typing…</span>
        </div>
      );
    }

    if (draft && (draft.text || draft.hasVn)) {
      return (
        <div className="flex items-center gap-1.5 text-[14px] text-amber-400 font-semibold truncate">
          <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
          <span className="truncate">
            {draft.hasVn ? "Draft: Voice note" : `Draft: ${draft.text}`}
          </span>
        </div>
      );
    }

    if (hasUnread) {
      return meta?.isCameraFlick ? (
        <div className="flex items-center gap-1.5 text-[14px] text-snap font-bold truncate">
          <Camera className="w-4 h-4 shrink-0" />
          <span className="truncate">New Flick</span>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 text-[14px] text-sky-400 font-bold truncate">
          <MessageSquare className="w-4 h-4 fill-sky-400/20 shrink-0" />
          <span className="truncate">{meta?.snippet ? meta.snippet : "New Chat"}</span>
        </div>
      );
    }

    if (meta?.isCallEvent) {
      return (
        <div
          className={`flex items-center gap-1.5 text-[14px] truncate ${
            meta.isMissedCall ? "text-rose-400 font-semibold" : "text-muted-foreground"
          }`}
        >
          {meta.isMissedCall ? (
            <PhoneMissed className="w-4 h-4 shrink-0" />
          ) : (
            <Phone className="w-4 h-4 shrink-0" />
          )}
          <span className="truncate">{meta.snippet}</span>
        </div>
      );
    }

    if (meta?.isMine) {
      const isOpened = Boolean(meta.isRead);
      return (
        <div className="flex items-center gap-1.5 text-[14px] font-semibold text-emerald-500 truncate">
          {isOpened ? (
            <CheckCheck className="w-4 h-4 shrink-0 text-emerald-500 stroke-[2.4]" />
          ) : meta.isCameraFlick ? (
            <Camera className="w-4 h-4 shrink-0 text-emerald-500" />
          ) : (
            <Check className="w-4 h-4 shrink-0 text-emerald-500 stroke-[2.4]" />
          )}
          <span className="truncate">
            {isOpened ? "Opened" : "Delivered"}
            {meta.snippet ? (
              <span className="font-normal text-muted-foreground"> · {meta.snippet}</span>
            ) : null}
          </span>
        </div>
      );
    }

    if (meta?.replySnippet) {
      return (
        <div className="flex items-center gap-1.5 text-[14px] text-muted-foreground truncate">
          <Reply className="w-3.5 h-3.5 text-snap shrink-0" />
          <span className="truncate italic">{meta.replySnippet}</span>
        </div>
      );
    }

    if (meta?.snippet) {
      return (
        <p className="text-[14px] leading-snug text-muted-foreground line-clamp-2">
          {meta.snippet}
        </p>
      );
    }

    return (
      <div className="flex items-center gap-2 text-[14px] text-muted-foreground/85 truncate">
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isOnline ? "bg-emerald-400" : "bg-muted-foreground/40"
          }`}
        />
        <span>{isOnline ? "Online now" : "Tap to start chatting"}</span>
      </div>
    );
  };

  const renderDeckCard = (p: DeckProfile, isTop: boolean) => {
    const meta = metaMap[p.id];
    const isPinned = pinnedIds.includes(p.id);
    const isMuted = mutedSet.has(p.id);
    const hasUnread = Boolean(meta?.unreadCount && meta.unreadCount > 0);
    const isLive = getIsLive(p.id);
    const roomTitle = getRoomTitle(p.id);
    const isOnline = getIsOnline(p.id);
    const isTyping = getIsTyping(p.id);

    return (
      <div
        className={`relative rounded-[28px] border backdrop-blur-2xl px-4 py-4 sm:px-5 sm:py-5 transition-colors ${
          hasUnread
            ? meta?.isCameraFlick
              ? "bg-card/95 border-snap/55 shadow-[0_20px_48px_-14px_rgba(197,232,99,0.28)]"
              : "bg-card/95 border-sky-400/55 shadow-[0_20px_48px_-14px_rgba(56,189,248,0.28)]"
            : isTop
              ? "bg-card/95 border-border/90 shadow-[0_18px_42px_-16px_rgba(0,0,0,0.42)]"
              : "bg-card/85 border-border/70 shadow-[0_12px_30px_-14px_rgba(0,0,0,0.35)]"
        }`}
      >
        <div className="flex items-center gap-3.5 sm:gap-4">
          {/* Larger iOS-style Avatar with Unread Count Badge */}
          <div className="relative shrink-0">
            <div
              className={
                isLive
                  ? "rounded-full p-0.5 bg-gradient-to-tr from-rose-500 to-amber-500"
                  : roomTitle
                    ? "rounded-full p-0.5 bg-gradient-to-tr from-purple-500 to-[#C5E863]"
                    : ""
              }
            >
              <Avatar url={p.avatar_url} name={p.display_name} size={56} ring={isTyping} />
            </div>

            {hasUnread ? (
              <span
                className={`absolute -top-1 -right-1 min-w-[24px] h-[24px] px-1.5 rounded-full text-[12px] font-extrabold grid place-items-center shadow-md ring-2 ring-card ${
                  meta?.isCameraFlick ? "bg-snap text-snap-foreground" : "bg-sky-400 text-slate-950"
                }`}
              >
                {meta.unreadCount > 99 ? "99+" : meta.unreadCount}
              </span>
            ) : isLive ? (
              <span className="absolute -top-1 -right-1 bg-rose-600 text-white font-extrabold text-[9px] px-1.5 py-0.5 rounded-full uppercase border border-background">
                LIVE
              </span>
            ) : isOnline ? (
              <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-400 ring-2 ring-card" />
            ) : null}
          </div>

          {/* Readable Name + Time + Message Body */}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`text-[16px] sm:text-[17px] leading-tight truncate ${
                    hasUnread ? "font-extrabold text-foreground" : "font-bold text-foreground"
                  }`}
                >
                  {p.display_name}
                </span>
                {isPinned && <Pin className="w-3.5 h-3.5 text-snap shrink-0 fill-snap/20" />}
                {isMuted && (
                  <span title="Muted" className="text-muted-foreground shrink-0">
                    <BellOff className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
              <span className="text-[12px] font-medium text-muted-foreground shrink-0 tabular-nums">
                {meta?.lastTime
                  ? formatDistanceToNowStrict(new Date(meta.lastTime), { addSuffix: false })
                  : ""}
              </span>
            </div>

            <div className="min-w-0">{renderStatusLine(p)}</div>
          </div>

          {/* Quick Camera Trigger */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void triggerLightHaptic();
              onQuickCamera(p.id);
            }}
            className="w-11 h-11 rounded-full bg-secondary/85 hover:bg-secondary text-foreground hover:text-snap grid place-items-center transition shrink-0 cursor-pointer"
            title={`Send Flick to ${p.display_name}`}
            aria-label={`Send Flick to ${p.display_name}`}
          >
            <Camera className="w-5 h-5" />
          </button>
        </div>

        {/* Bottom inline metadata / quick actions only on active card */}
        {isTop && (
          <div className="mt-3 pt-2.5 border-t border-border/50 flex items-center justify-between gap-2">
            <span className="text-[12px] text-muted-foreground truncate">@{p.handle}</span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePin(p.id, p.display_name);
                }}
                className={`p-1.5 rounded-full transition cursor-pointer ${
                  isPinned
                    ? "text-snap bg-snap/15"
                    : "text-muted-foreground hover:text-foreground hover:bg-secondary"
                }`}
                aria-label={isPinned ? "Unpin chat" : "Pin chat"}
                title={isPinned ? "Unpin chat" : "Pin chat"}
              >
                <Pin className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteThread(p.id, p.display_name);
                }}
                className="p-1.5 rounded-full text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                aria-label="Delete chat"
                title="Delete chat"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="px-3.5 py-4 flex-1 min-h-0 overflow-hidden flex flex-col justify-start select-none"
      onWheel={handleWheel}
    >
      {/* Top Deck Counter & Step Arrows (no Fan Out / Show All) */}
      <div className="flex items-center justify-between px-1 mb-4">
        <div className="flex items-baseline gap-2">
          <span className="text-[15px] font-extrabold text-foreground tabular-nums">
            {activeIndex + 1} / {people.length}
          </span>
          {unreadTotal > 0 && (
            <span className="text-[12px] font-bold text-snap">
              {unreadTotal} unread
            </span>
          )}
        </div>

        {people.length > 1 && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Previous chat"
              title="Previous chat (Swipe down)"
              className="w-9 h-9 rounded-full bg-secondary/85 hover:bg-secondary border border-border/70 grid place-items-center text-foreground transition active:scale-90 cursor-pointer"
            >
              <ChevronDown className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label="Next chat"
              title="Next chat (Swipe up)"
              className="w-9 h-9 rounded-full bg-secondary/85 hover:bg-secondary border border-border/70 grid place-items-center text-foreground transition active:scale-90 cursor-pointer"
            >
              <ChevronUp className="w-4.5 h-4.5" />
            </button>
          </div>
        )}
      </div>

      {/* Interactive Swipe-Up iPhone Notification Card Stack */}
      <div
        className="relative w-full touch-none"
        style={{
          paddingBottom: `${Math.max(0, stackCount - 1) * 20}px`,
        }}
      >
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          {[...visibleCards].reverse().map(({ profile: cardProfile, depth }) => {
            const isTop = depth === 0;
            const scale = 1 - depth * 0.045;
            const yOffset = depth * 18;
            const opacity = Math.max(0.55, 1 - depth * 0.14);

            return (
              <motion.div
                key={cardProfile.id}
                custom={direction}
                initial={
                  isTop
                    ? {
                        opacity: direction === 1 ? 0.92 : 0,
                        y: direction === 1 ? 26 : -140,
                        scale: direction === 1 ? 0.96 : 0.94,
                      }
                    : { opacity: Math.max(0.4, opacity - 0.1), y: yOffset + 12, scale: scale - 0.03 }
                }
                animate={{
                  opacity,
                  y: yOffset,
                  scale,
                  x: 0,
                }}
                exit={
                  isTop
                    ? {
                        opacity: 0,
                        y: direction === 1 ? -150 : 90,
                        scale: 0.92,
                        transition: { duration: 0.18, ease: "easeIn" },
                      }
                    : { opacity: 0, scale: 0.92, transition: { duration: 0.15 } }
                }
                transition={SPRING}
                style={{
                  position: isTop ? "relative" : "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  zIndex: 40 - depth,
                  transformOrigin: "center bottom",
                }}
                drag={isTop && people.length > 1 ? "y" : false}
                dragConstraints={{ top: -150, bottom: 110 }}
                dragElastic={{ top: 0.32, bottom: 0.28 }}
                onDragStart={() => {
                  didDragRef.current = true;
                }}
                onDragEnd={(_e, info) => {
                  window.setTimeout(() => {
                    didDragRef.current = false;
                  }, 120);
                  if (!isTop) return;
                  if (info.offset.y < -32 || info.velocity.y < -180) {
                    goNext();
                  } else if (info.offset.y > 36 || info.velocity.y > 200) {
                    goPrev();
                  }
                }}
                onClick={() => {
                  if (didDragRef.current) return;
                  void triggerLightHaptic();
                  if (isTop) {
                    onOpenChat(cardProfile.id);
                  } else {
                    const targetIdx = people.findIndex((x) => x.id === cardProfile.id);
                    if (targetIdx >= 0) {
                      setDirection(1);
                      setActiveIndex(targetIdx);
                    }
                  }
                }}
                className="cursor-pointer active:cursor-grabbing"
              >
                {renderDeckCard(cardProfile, isTop)}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Subtle swipe direction cue */}
      {people.length > 1 && (
        <p className="mt-4 text-center text-[13px] font-medium text-muted-foreground flex items-center justify-center gap-1.5">
          <ChevronUp className="w-4 h-4 text-snap animate-bounce" />
          <span>Swipe up for next · down for previous</span>
        </p>
      )}

      {/* Primary action to jump straight into the top chat */}
      <button
        type="button"
        onClick={() => {
          void triggerLightHaptic();
          onOpenChat(activeProfile.id);
        }}
        className="mt-4 w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-extrabold text-[15px] hover:brightness-105 active:scale-[0.98] transition cursor-pointer shadow-lg shadow-snap/20 truncate"
      >
        {activeMeta?.unreadCount ? `Reply to ${activeProfile.display_name}` : `Open chat with ${activeProfile.display_name}`}
      </button>

      {/* Live Preview of the next 3 cards sitting behind the deck (tap to bring forward) */}
      {people.length > 1 && (
        <div className="mt-5 space-y-2 overflow-y-auto no-scrollbar pb-2">
          {Array.from({ length: Math.min(people.length - 1, 3) }, (_, i) => {
            const p = people[(activeIndex + 1 + i) % people.length];
            const meta = metaMap[p.id];
            const hasUnread = Boolean(meta?.unreadCount && meta.unreadCount > 0);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  void triggerLightHaptic();
                  onOpenChat(p.id);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl border text-left transition cursor-pointer ${
                  hasUnread
                    ? "bg-card/90 border-snap/40 hover:bg-secondary/60"
                    : "bg-card/60 border-border/60 hover:bg-secondary/50"
                }`}
              >
                <Avatar url={p.avatar_url} name={p.display_name} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[14.5px] font-bold text-foreground truncate">
                      {p.display_name}
                    </span>
                    <span className="text-[11.5px] text-muted-foreground shrink-0">
                      {meta?.lastTime
                        ? formatDistanceToNowStrict(new Date(meta.lastTime), { addSuffix: false })
                        : ""}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-muted-foreground truncate">
                    {hasUnread
                      ? meta?.isCameraFlick
                        ? "New Flick"
                        : meta?.snippet || "New Chat"
                      : meta?.snippet || "Tap to open chat"}
                  </p>
                </div>
                {hasUnread && (
                  <span
                    className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-extrabold grid place-items-center shrink-0 ${
                      meta?.isCameraFlick ? "bg-snap text-snap-foreground" : "bg-sky-400 text-slate-950"
                    }`}
                  >
                    {meta.unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
