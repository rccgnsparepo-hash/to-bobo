import { useRef, useState, type ReactNode } from "react";
import { Reply } from "lucide-react";
import { triggerLightHaptic } from "@/lib/haptics";

export interface SwipeToReplyBubbleProps {
  /** Direction the user swipes to trigger a reply: "right" for incoming, "left" for outgoing. */
  direction: "left" | "right";
  onReply: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

const AXIS_LOCK_PX = 10;
const AXIS_RATIO = 1.3;
const REPLY_THRESHOLD_PX = 56;
const MAX_OFFSET_PX = 82;

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "button, a, input, textarea, select, audio, video, [role='slider'], [data-no-swipe]"
    )
  );
}

/**
 * Tactile horizontal swipe-to-reply wrapper for chat message bubbles.
 * - Preserves vertical scrolling by locking horizontally only after clear horizontal intent.
 * - Avoids conflicts with long-press menus, media playback, and interactive buttons.
 * - Fires light haptic feedback when crossing the reply threshold.
 */
export function SwipeToReplyBubble({
  direction,
  onReply,
  disabled = false,
  className = "",
  children,
}: SwipeToReplyBubbleProps) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const activePointerIdRef = useRef<number | null>(null);
  const lockRef = useRef<"none" | "horizontal" | "vertical">("none");
  const triggeredRef = useRef(false);
  const offsetRef = useRef(0);

  const sign = direction === "right" ? 1 : -1;

  const reset = () => {
    activePointerIdRef.current = null;
    lockRef.current = "none";
    triggeredRef.current = false;
    offsetRef.current = 0;
    setDragging(false);
    setOffset(0);
  };

  const applyDelta = (rawDx: number, rawDy: number) => {
    if (lockRef.current === "vertical") return;

    if (lockRef.current === "none") {
      const absX = Math.abs(rawDx);
      const absY = Math.abs(rawDy);
      if (absX < AXIS_LOCK_PX && absY < AXIS_LOCK_PX) return;

      if (absY >= absX || absX < absY * AXIS_RATIO) {
        lockRef.current = "vertical";
        return;
      }

      // Only lock horizontal when swiping in the configured reply direction
      if (rawDx * sign <= 0) {
        lockRef.current = "vertical";
        return;
      }

      lockRef.current = "horizontal";
      setDragging(true);
    }

    const directional = Math.max(0, rawDx * sign);
    // Smooth rubber-band damping past the reply threshold
    const clamped =
      directional <= REPLY_THRESHOLD_PX
        ? directional
        : REPLY_THRESHOLD_PX + (directional - REPLY_THRESHOLD_PX) * 0.35;
    const bounded = Math.min(MAX_OFFSET_PX, clamped);

    offsetRef.current = bounded;
    setOffset(bounded * sign);

    if (bounded >= REPLY_THRESHOLD_PX && !triggeredRef.current) {
      triggeredRef.current = true;
      try {
        triggerLightHaptic();
      } catch {
        /* ignore unsupported haptic devices */
      }
    } else if (bounded < REPLY_THRESHOLD_PX * 0.85 && triggeredRef.current) {
      triggeredRef.current = false;
    }
  };

  const commit = () => {
    const shouldReply = lockRef.current === "horizontal" && offsetRef.current >= REPLY_THRESHOLD_PX;
    reset();
    if (shouldReply && !disabled) {
      onReply();
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (disabled || e.touches.length !== 1 || isInteractiveTarget(e.target)) return;
    const t = e.touches[0];
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    lockRef.current = "none";
    triggeredRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (disabled || e.touches.length !== 1 || lockRef.current === "vertical") return;
    const t = e.touches[0];
    applyDelta(t.clientX - startXRef.current, t.clientY - startYRef.current);
  };

  const handleTouchEnd = () => {
    if (disabled) return;
    commit();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Let touch events drive mobile WebViews for rock-solid scroll coexistence.
    if (e.pointerType === "touch" || disabled || e.button !== 0 || isInteractiveTarget(e.target)) {
      return;
    }
    activePointerIdRef.current = e.pointerId;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    lockRef.current = "none";
    triggeredRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId || disabled) return;
    applyDelta(e.clientX - startXRef.current, e.clientY - startYRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    commit();
  };

  const absOffset = Math.abs(offset);
  const progress = Math.min(1, absOffset / REPLY_THRESHOLD_PX);
  const ready = absOffset >= REPLY_THRESHOLD_PX;

  return (
    <div
      className={`relative w-full select-none sm:select-auto ${className}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={reset}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={reset}
    >
      {/* Reply indicator badge revealed behind the bubble */}
      {absOffset > 4 && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-0 flex items-center justify-center w-9 h-9 rounded-full border transition-colors duration-150 ${
            direction === "right" ? "left-1.5" : "right-1.5"
          } ${
            ready
              ? "bg-snap text-snap-foreground border-snap shadow-md shadow-snap/30"
              : "bg-secondary/90 text-muted-foreground border-border"
          }`}
          style={{
            opacity: Math.max(0.25, progress),
            transform: `translateY(-50%) scale(${0.65 + progress * 0.4})`,
          }}
        >
          <Reply className="w-4 h-4 stroke-[2.3]" />
        </div>
      )}

      {/* Draggable bubble row */}
      <div
        className={`relative z-10 w-full flex flex-col ${
          direction === "left" ? "items-end" : "items-start"
        }`}
        style={{
          transform: offset !== 0 ? `translate3d(${offset}px, 0, 0)` : undefined,
          transition: dragging ? "none" : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
          willChange: dragging ? "transform" : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
}
