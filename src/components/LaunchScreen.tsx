import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "@/lib/auth";
import { soundEngine } from "@/lib/soundEngine";

const MIN_VISIBLE_MS = 1550;
const HARD_MAX_WAIT_MS = 2900;
const LAUNCH_SOUND_SRC = "/sounds/welcome-to-flick.mp3";

/**
 * Gentle synthesized startup chord fallback in case the bundled MP3 is blocked
 * or still decoding on a cold WebView launch.
 */
function playStartupChordFallback(): () => void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return () => {};
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.14, now + 0.08);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.05);
    master.connect(ctx.destination);

    // Warm rising F-major-9 brand chime
    const freqs = [349.23, 523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? "sine" : "triangle";
      osc.frequency.setValueAtTime(f, now + idx * 0.065);
      osc.connect(master);
      osc.start(now + idx * 0.065);
      osc.stop(now + 1.1);
    });

    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }

    return () => {
      try {
        void ctx.close();
      } catch {
        /* ignore */
      }
    };
  } catch {
    return () => {};
  }
}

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
  const [audioActive, setAudioActive] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopSynthRef = useRef<(() => void) | null>(null);
  const playedRef = useRef(false);

  const stopLaunchAudio = () => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        /* ignore */
      }
      audioRef.current = null;
    }
    if (stopSynthRef.current) {
      stopSynthRef.current();
      stopSynthRef.current = null;
    }
    setAudioActive(false);
  };

  useEffect(() => {
    const minTimer = window.setTimeout(() => setMinElapsed(true), MIN_VISIBLE_MS);
    const maxTimer = window.setTimeout(() => setHardTimeout(true), HARD_MAX_WAIT_MS);
    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, []);

  // Attempt bundled welcome sound immediately on launch, retrying once on first pointer gesture if autoplay blocked
  useEffect(() => {
    if (!soundEngine.isSoundEnabled()) return;

    const tryPlaySound = () => {
      if (playedRef.current) return;
      playedRef.current = true;
      try {
        const el = new Audio(LAUNCH_SOUND_SRC);
        el.volume = 0.72;
        el.preload = "auto";
        el.addEventListener("ended", () => setAudioActive(false), { once: true });
        audioRef.current = el;
        const p = el.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            setAudioActive(true);
          }).catch(() => {
            // Browser/WebView blocked autoplay — try lightweight chime fallback and allow gesture unlock
            playedRef.current = false;
            setAudioActive(false);
          });
        } else {
          setAudioActive(true);
        }
      } catch {
        stopSynthRef.current = playStartupChordFallback();
        setAudioActive(true);
      }
    };

    tryPlaySound();

    const onGestureUnlock = () => {
      if (!playedRef.current && !dismissed) {
        tryPlaySound();
      }
    };
    window.addEventListener("pointerdown", onGestureUnlock, { once: true, passive: true });
    window.addEventListener("touchstart", onGestureUnlock, { once: true, passive: true });

    return () => {
      window.removeEventListener("pointerdown", onGestureUnlock);
      window.removeEventListener("touchstart", onGestureUnlock);
      stopLaunchAudio();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (dismissed) {
      stopLaunchAudio();
      return;
    }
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
          exit={{ opacity: 0, scale: 1.03, filter: "blur(6px)" }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          onClick={() => {
            if (minElapsed || hardTimeout) {
              setDismissed(true);
            } else if (!audioActive && soundEngine.isSoundEnabled()) {
              playedRef.current = false;
              const el = new Audio(LAUNCH_SOUND_SRC);
              el.volume = 0.72;
              audioRef.current = el;
              void el.play().then(() => setAudioActive(true)).catch(() => {
                stopSynthRef.current = playStartupChordFallback();
                setAudioActive(true);
              });
            }
          }}
          className="fixed inset-0 z-[99999] flex flex-col items-center justify-center bg-[#050505] text-white select-none overflow-hidden"
        >
          {/* Subtle architectural radial vignette */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_44%,rgba(197,232,99,0.16)_0%,rgba(197,232,99,0.04)_34%,rgba(5,5,5,0)_68%)]"
          />

          {/* Subtle precision grid texture */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.045] bg-[linear-gradient(to_right,#ffffff_1px,transparent_1px),linear-gradient(to_bottom,#ffffff_1px,transparent_1px)] bg-[size:44px_44px]"
          />

          {/* Expanding pulse halo */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.45, scale: 0.55 }}
            animate={{ opacity: 0, scale: 1.9 }}
            transition={{ duration: 1.5, ease: [0.16, 1, 0.3, 1], repeat: Infinity, repeatDelay: 0.35 }}
            className="pointer-events-none absolute h-48 w-48 rounded-full border border-[#C5E863]/35"
          />

          {/* Center Brand Lockup */}
          <div className="relative flex flex-col items-center text-center px-6">
            {/* Orbital emblem */}
            <div className="relative mb-7 flex h-28 w-28 items-center justify-center">
              <motion.div
                aria-hidden="true"
                initial={{ rotate: 0, opacity: 0 }}
                animate={{ rotate: 360, opacity: 1 }}
                transition={{
                  rotate: { duration: 9, ease: "linear", repeat: Infinity },
                  opacity: { duration: 0.4 },
                }}
                className="absolute inset-0 rounded-[34px] border border-[#C5E863]/25"
              />
              <motion.div
                aria-hidden="true"
                initial={{ scale: 0.72, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
                className="relative flex h-[88px] w-[88px] items-center justify-center rounded-[28px] bg-gradient-to-br from-[#141711] via-[#0c0e0b] to-[#060606] ring-1 ring-[#C5E863]/35 shadow-[0_24px_64px_-12px_rgba(197,232,99,0.38),inset_0_1px_0_rgba(255,255,255,0.12)]"
              >
                <motion.img
                  src="/flick-logo.svg"
                  alt="Flick logo"
                  initial={{ scale: 0.78, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                  className="h-14 w-14 object-contain drop-shadow-[0_0_18px_rgba(197,232,99,0.5)]"
                  draggable={false}
                />
              </motion.div>
            </div>

            {/* Shimmering display wordmark */}
            <motion.h1
              initial={{ opacity: 0, y: 12, letterSpacing: "0.08em" }}
              animate={{ opacity: 1, y: 0, letterSpacing: "0.22em" }}
              transition={{ duration: 0.52, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="font-display text-[44px] sm:text-[56px] font-black uppercase tracking-[0.22em] leading-none bg-gradient-to-b from-white via-zinc-100 to-[#C5E863]/90 bg-clip-text text-transparent pl-[0.22em]"
            >
              FLICK
            </motion.h1>

            {/* Refined FARATECH signature */}
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.24, ease: "easeOut" }}
              className="mt-3.5 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 py-1 backdrop-blur-sm"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#C5E863] shadow-[0_0_8px_#C5E863]" />
              <span className="text-[10px] sm:text-[11px] font-medium uppercase tracking-[0.3em] text-zinc-400">
                by <span className="font-bold text-[#C5E863]">FARATECH</span>
              </span>
            </motion.div>

            {/* Subtle animated sound equalizer bars while welcome sound plays */}
            <div className="mt-7 flex h-4 items-center justify-center gap-1" aria-hidden="true">
              {[0.4, 0.85, 1, 0.65, 0.9, 0.5].map((peak, i) => (
                <motion.span
                  key={i}
                  initial={{ scaleY: 0.25, opacity: 0.35 }}
                  animate={
                    audioActive
                      ? { scaleY: [0.25, peak, 0.3], opacity: [0.55, 1, 0.55] }
                      : { scaleY: [0.25, 0.42, 0.25], opacity: [0.28, 0.5, 0.28] }
                  }
                  transition={{
                    duration: audioActive ? 0.55 + i * 0.06 : 1.4,
                    repeat: Infinity,
                    ease: "easeInOut",
                    delay: i * 0.08,
                  }}
                  className="h-full w-[3px] origin-center rounded-full bg-[#C5E863]"
                />
              ))}
            </div>
          </div>

          {/* Minimal slim progress track */}
          <div className="absolute bottom-14 sm:bottom-16 flex flex-col items-center gap-3">
            <div className="h-[2.5px] w-32 overflow-hidden rounded-full bg-white/[0.08]">
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: "0%" }}
                transition={{ duration: MIN_VISIBLE_MS / 1000, ease: [0.22, 1, 0.36, 1] }}
                className="h-full w-full rounded-full bg-gradient-to-r from-[#C5E863]/50 via-[#C5E863] to-white"
              />
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
