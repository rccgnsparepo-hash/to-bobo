import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { useAuth } from "@/lib/auth";
import { ArrowRight } from "lucide-react";
import { playAudioCue } from "@/lib/audioAssets";
import { soundEngine } from "@/lib/soundEngine";

export default function IntroPage() {
  const nav = useNavigate();
  const { session, loading } = useAuth();
  const [exiting, setExiting] = useState(false);

  const proceed = useCallback(() => {
    if (loading || exiting) return;
    setExiting(true);
    if (soundEngine.isSoundEnabled()) {
      void playAudioCue("startup", 0.55);
    }
    window.setTimeout(() => {
      nav(session ? "/" : "/auth", { replace: true });
    }, 240);
  }, [loading, exiting, nav, session]);

  useEffect(() => {
    if (soundEngine.isSoundEnabled()) {
      void playAudioCue("intro", 0.45);
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    const t = window.setTimeout(() => {
      proceed();
    }, 1150);
    return () => window.clearTimeout(t);
  }, [loading, proceed]);

  return (
    <main
      onClick={proceed}
      className="fixed inset-0 z-[9999] bg-[#0a0a0a] text-white flex flex-col items-center justify-center p-6 select-none cursor-pointer overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-72 h-72 rounded-full bg-[#C5E863]/20 blur-[90px]"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 8 }}
        animate={{ opacity: exiting ? 0 : 1, scale: exiting ? 1.04 : 1, y: exiting ? -8 : 0 }}
        transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex flex-col items-center text-center"
      >
        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-[24px] bg-white/[0.04] ring-1 ring-white/[0.08] shadow-[0_18px_50px_-12px_rgba(197,232,99,0.28)]">
          <img src="/flick-logo.svg" alt="Flick logo" className="h-12 w-12 object-contain" />
        </div>

        <h1 className="font-display text-4xl sm:text-5xl font-black uppercase tracking-[0.14em] text-white leading-none">
          FLICK
        </h1>

        <p className="mt-2.5 text-[11px] sm:text-xs font-medium uppercase tracking-[0.28em] text-zinc-400">
          by <span className="font-semibold text-[#C5E863]">FARATECH</span>
        </p>

        <div className="mt-8 w-24 h-[2px] rounded-full bg-white/[0.08] overflow-hidden">
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: "0%" }}
            transition={{ duration: 1.05, ease: "easeInOut" }}
            className="h-full w-full bg-[#C5E863] rounded-full"
          />
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            proceed();
          }}
          className="mt-8 inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-[#C5E863] transition"
        >
          <span>Continue</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </motion.div>
    </main>
  );
}