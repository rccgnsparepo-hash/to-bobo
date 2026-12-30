import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "@/lib/auth";

const MIN_VISIBLE_MS = 1150;
const HARD_MAX_WAIT_MS = 2400;

/**
 * Permanent branded launch screen displayed on every app launch
 * (fresh install, relaunch, after process kill, update, offline, signed in or out).
 *
 * Intentionally has NO one-time localStorage gate. Always auto-dismisses once
 * auth restores (or at the hard safety timeout so offline launches never hang).
 */
export function LaunchScreen() {
  const { loading } = useAuth();
  const [minElapsed, setMinElapsed] = useState(false);
  const [hardTimeout, setHardTimeout] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const minTimer = window.setTimeout(() => setMinElapsed(true), MIN_VISIBLE_MS);
    const maxTimer = window.setTimeout(() => setHardTimeout(true), HARD_MAX_WAIT_MS);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  useEffect(() => {
    if (dismissed) return;
    if ((minElapsed && !loading) || hardTimeout) {
      setDismissed(true);
    }
  }, [dismissed, minElapsed, loading, hardTimeout]);

  return (
    <AnimatePresence>
      {!dismissed && (
        <motion.div
          key="flick-brand-launch"
          role="status"
          aria-label="Flick by Faratech"
          aria-live="polite"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.025 }}
          transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          onClick={() => {
            if (minElapsed || hardTimeout) setDismissed(true);
          }}
          className="fixed inset-0 z-[99999] flex flex-col items-center justify-center bg-[#0a0a0a] text-white select-none overflow-hidden"
        >
          {/* Subtle ambient lime glow */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.18, scale: 0.85 }}
            animate={{ opacity: [0.18, 0.32, 0.22], scale: [0.92, 1.06, 1] }}
            transition={{ duration: 1.8, ease: "easeOut" }}
            className="pointer-events-none absolute w-72 h-72 rounded-full bg-[#C5E863]/20 blur-[90px]"
          />

          {/* Center Brand Lockup */}
          <div className="relative flex flex-col items-center text-center px-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.82, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
              className="relative mb-5 flex h-20 w-20 items-center justify-center rounded-[24px] bg-white/[0.04] ring-1 ring-white/[0.08] shadow-[0_18px_50px_-12px_rgba(197,232,99,0.28)]"
            >
              <img
                src="/flick-logo.svg"
                alt="Flick logo"
                className="h-12 w-12 object-contain"
                draggable={false}
              />
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 10, letterSpacing: "0.08em" }}
              animate={{ opacity: 1, y: 0, letterSpacing: "0.14em" }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="font-display text-4xl sm:text-5xl font-black uppercase text-white tracking-[0.14em] leading-none"
            >
              FLICK
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.18, ease: "easeOut" }}
              className="mt-2.5 text-[11px] sm:text-xs font-medium uppercase tracking-[0.28em] text-zinc-400"
            >
              by <span className="font-semibold text-[#C5E863]">FARATECH</span>
            </motion.p>
          </div>

          {/* Subtle slim bottom loader */}
          <div className="absolute bottom-14 sm:bottom-16 flex flex-col items-center">
            <div className="h-[2px] w-24 overflow-hidden rounded-full bg-white/[0.08]">
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: "0%" }}
                transition={{ duration: 1.1, ease: [0.4, 0, 0.2, 1] }}
                className="h-full w-full rounded-full bg-[#C5E863]"
              />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
