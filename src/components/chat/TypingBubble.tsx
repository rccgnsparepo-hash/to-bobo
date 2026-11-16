import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Avatar } from "@/components/Avatar";
import { type ActiveTyper, formatTypersLabel } from "@/lib/chat/typingPresenceService";

interface TypingBubbleProps {
  typers: ActiveTyper[];
  defaultAvatarUrl?: string | null;
  defaultName?: string;
}

export function TypingBubble({ typers, defaultAvatarUrl, defaultName }: TypingBubbleProps) {
  const isTyping = typers.length > 0;
  const firstTyper = typers[0];
  const avatarUrl = firstTyper?.avatar_url ?? defaultAvatarUrl;
  const displayName = firstTyper?.display_name ?? defaultName ?? "Someone";

  // Check prefers-reduced-motion
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia) {
      const media = window.matchMedia("(prefers-reduced-motion: reduce)");
      setReducedMotion(media.matches);
      const listener = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    }
  }, []);

  // Announce via aria-live once per typing session
  const [announcedText, setAnnouncedText] = useState("");
  const sessionAnnouncedRef = useRef(false);

  useEffect(() => {
    if (isTyping && !sessionAnnouncedRef.current) {
      sessionAnnouncedRef.current = true;
      const label = formatTypersLabel(typers) || `${displayName} is typing`;
      setAnnouncedText(label);
    } else if (!isTyping) {
      sessionAnnouncedRef.current = false;
      setAnnouncedText("");
    }
  }, [isTyping, typers, displayName]);

  const label = typers.length > 1 ? formatTypersLabel(typers) : null;

  return (
    <>
      {/* Screen reader announcement */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcedText}
      </div>

      <AnimatePresence>
        {isTyping && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96, transition: { duration: 0.2, ease: "easeOut" } }}
            transition={{
              duration: 0.15,
              ease: "easeOut",
            }}
            className="flex items-end gap-2 my-1.5 select-none"
            role="status"
            aria-label={label || `${displayName} is typing`}
          >
            {/* Peeking Avatar (28px) */}
            <div className="relative shrink-0 mb-0.5">
              <Avatar
                url={avatarUrl}
                name={displayName}
                size={28}
                className="ring-1 ring-white/10 shadow-sm"
              />
            </div>

            {/* Typing bubble: 18px border radius, rounded-bl-sm */}
            <div className="bg-secondary/95 border border-white/10 rounded-[18px] rounded-bl-sm px-3.5 py-2.5 flex items-center gap-1.5 shadow-md backdrop-blur-sm">
              {label ? (
                <span className="text-[11px] font-semibold text-snap tracking-tight mr-1">
                  {label}
                </span>
              ) : null}

              {reducedMotion ? (
                <span className="text-[11px] font-bold text-snap tracking-wider uppercase">
                  typing…
                </span>
              ) : (
                <div className="flex items-center gap-1 py-0.5 px-0.5">
                  <span
                    className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce"
                    style={{ animationDuration: "1.2s", animationDelay: "0ms" }}
                  />
                  <span
                    className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce"
                    style={{ animationDuration: "1.2s", animationDelay: "180ms" }}
                  />
                  <span
                    className="w-1.5 h-1.5 bg-snap rounded-full animate-bounce"
                    style={{ animationDuration: "1.2s", animationDelay: "360ms" }}
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
