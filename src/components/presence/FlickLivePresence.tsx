import { motion, AnimatePresence } from "framer-motion";
import { Mic } from "lucide-react";

export type FlickPresenceMode = "idle" | "online" | "reading" | "typing" | "recording" | "navigating";

interface FlickLivePresenceProps {
  mode: FlickPresenceMode;
  name?: string;
  avatarUrl?: string | null;
  /** Optional extra participants when showing group typing */
  extraNames?: string[];
  compact?: boolean;
  className?: string;
}

/**
 * Lightweight animated Flick live presence indicator (SVG + Framer Motion).
 * Zero AI image generation and minimal battery usage.
 */
export function FlickLivePresence({
  mode,
  name = "Someone",
  avatarUrl,
  extraNames = [],
  compact = false,
  className = "",
}: FlickLivePresenceProps) {
  const firstName = name.trim().split(/\s+/)[0] || "Someone";
  const label =
    mode === "typing"
      ? extraNames.length === 1
        ? `${firstName} & ${extraNames[0].split(/\s+/)[0]} are typing`
        : extraNames.length > 1
          ? `${firstName} + ${extraNames.length} typing`
          : `${firstName} is typing`
      : mode === "recording"
        ? `${firstName} is recording`
        : mode === "reading"
          ? `${firstName} is here`
          : mode === "navigating"
            ? `${firstName} is browsing`
            : mode === "online"
              ? "Active now"
              : "";

  const avatarSize = compact ? 22 : 28;

  return (
    <AnimatePresence mode="wait">
      {mode !== "idle" && (
        <motion.div
          key={mode}
          initial={{ opacity: 0, y: 4, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 4, scale: 0.96 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={`inline-flex items-center gap-2 min-w-0 ${className}`}
        >
          {/* Animated Flick character / avatar badge */}
          <div className="relative shrink-0" style={{ width: avatarSize + 6, height: avatarSize + 4 }}>
            {/* Reading / peeking motion */}
            {mode === "reading" && (
              <motion.div
                animate={{ y: [2, -1.5, 2], rotate: [-2, 2, -2] }}
                transition={{ duration: 2.8, repeat: Infinity, ease: "easeInOut" }}
                className="relative flex items-center justify-center rounded-full overflow-hidden ring-2 ring-emerald-400/70 bg-secondary"
                style={{ width: avatarSize, height: avatarSize }}
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt={firstName} className="w-full h-full object-cover" />
                ) : (
                  <span className="text-[10px] font-bold text-foreground">
                    {firstName.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </motion.div>
            )}

            {/* Typing avatar holding mini glowing phone + animated cloud */}
            {mode === "typing" && (
              <motion.div
                animate={{ y: [0, -2, 0] }}
                transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
                className="relative"
              >
                <div
                  className="rounded-full overflow-hidden ring-2 ring-[#C5E863] bg-secondary flex items-center justify-center shadow-[0_0_12px_rgba(197,232,99,0.4)]"
                  style={{ width: avatarSize, height: avatarSize }}
                >
                  {avatarUrl ? (
                    <img src={avatarUrl} alt={firstName} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] font-bold text-foreground">
                      {firstName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </div>
                {/* Mini stylized glowing phone SVG */}
                <motion.svg
                  viewBox="0 0 12 16"
                  className="absolute -bottom-0.5 -right-0.5 w-3 h-3.5 drop-shadow"
                  animate={{ rotate: [-6, 6, -6] }}
                  transition={{ duration: 0.7, repeat: Infinity, ease: "easeInOut" }}
                >
                  <rect x="2" y="1" width="8" height="14" rx="2" fill="#0a0a0a" stroke="#C5E863" strokeWidth="1.5" />
                  <rect x="4" y="3.5" width="4" height="8" rx="0.8" fill="#C5E863" opacity="0.85" />
                </motion.svg>
              </motion.div>
            )}

            {/* Recording voice pulse */}
            {mode === "recording" && (
              <div className="relative flex items-center justify-center" style={{ width: avatarSize, height: avatarSize }}>
                <motion.span
                  animate={{ scale: [1, 1.55], opacity: [0.65, 0] }}
                  transition={{ duration: 1.1, repeat: Infinity, ease: "easeOut" }}
                  className="absolute inset-0 rounded-full bg-rose-500/50"
                />
                <div className="relative w-full h-full rounded-full bg-rose-500 text-white flex items-center justify-center shadow">
                  <Mic className="w-3 h-3" />
                </div>
              </div>
            )}

            {/* Online soft emerald glow */}
            {mode === "online" && (
              <div className="relative flex items-center justify-center" style={{ width: avatarSize, height: avatarSize }}>
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
                <motion.span
                  animate={{ scale: [1, 2], opacity: [0.55, 0] }}
                  transition={{ duration: 2, repeat: Infinity, ease: "easeOut" }}
                  className="absolute w-2.5 h-2.5 rounded-full bg-emerald-400"
                />
              </div>
            )}

            {/* Navigating gentle float */}
            {mode === "navigating" && (
              <motion.div
                animate={{ x: [-1.5, 1.5, -1.5] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
                className="w-5 h-5 rounded-full bg-sky-400/20 border border-sky-400/60 flex items-center justify-center"
              >
                <span className="w-2 h-2 rounded-full bg-sky-400" />
              </motion.div>
            )}
          </div>

          {/* Speech/typing cloud bubble with moving dots */}
          {mode === "typing" ? (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#C5E863]/15 border border-[#C5E863]/40 px-2.5 py-0.5 text-[11px] font-semibold text-[#C5E863] min-w-0">
              <span className="truncate max-w-[160px]">{label}</span>
              <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                {[0, 0.16, 0.32].map((delay, i) => (
                  <motion.span
                    key={i}
                    animate={{ y: [0, -2.5, 0], opacity: [0.45, 1, 0.45] }}
                    transition={{ duration: 0.75, repeat: Infinity, delay, ease: "easeInOut" }}
                    className="w-1 h-1 rounded-full bg-[#C5E863]"
                  />
                ))}
              </span>
            </div>
          ) : (
            <span
              className={`text-[11px] font-medium truncate ${
                mode === "recording"
                  ? "text-rose-400"
                  : mode === "reading" || mode === "online"
                    ? "text-emerald-400"
                    : "text-sky-400"
              }`}
            >
              {label}
            </span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
