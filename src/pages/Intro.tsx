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
    window.setTimeout(() => {
      nav(session ? "/" : "/auth", { replace: true });
    }, 240);
  }, [loading, exiting, nav, session]);

  useEffect(() => {
    if (soundEngine.isSoundEnabled()) {
      void playAudioCue("intro", 0.65);
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    const t = window.setTimeout(() => {
      proceed();
    }, 1500);
    return () => window.clearTimeout(t);
  }, [loading, proceed]);

  return (
    <main
      onClick={proceed}
      className="fixed inset-0 z-[9999] bg-[#050505] text-white flex flex-col items-center justify-center p-6 select-none cursor-pointer overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_44%,rgba(197,232,99,0.16)_0%,rgba(197,232,99,0.04)_34%,rgba(5,5,5,0)_68%)]"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.9, y: 10 }}
        animate={{ opacity: exiting ? 0 : 1, scale: exiting ? 1.04 : 1, y: exiting ? -8 : 0 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex flex-col items-center text-center"
      >
        <div className="mb-6 flex h-[88px] w-[88px] items-center justify-center rounded-[28px] bg-gradient-to-br from-[#141711] via-[#0c0e0b] to-[#060606] ring-1 ring-[#C5E863]/35 shadow-[0_24px_64px_-12px_rgba(197,232,99,0.38)]">
          <img
            src="/flick-logo.svg"
            alt="Flick logo"
            className="h-14 w-14 object-contain drop-shadow-[0_0_18px_rgba(197,232,99,0.5)]"
          />
        </div>

        <h1 className="font-display text-[44px] sm:text-[56px] font-black uppercase tracking-[0.22em] leading-none bg-gradient-to-b from-white via-zinc-100 to-[#C5E863]/90 bg-clip-text text-transparent pl-[0.22em]">
          FLICK
        </h1>

        <div className="mt-3.5 inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-3.5 py-1">
          <span className="h-1.5 w-1.5 rounded-full bg-[#C5E863] shadow-[0_0_8px_#C5E863]" />
          <span className="text-[10px] sm:text-[11px] font-medium uppercase tracking-[0.3em] text-zinc-400">
            by <span className="font-bold text-[#C5E863]">FARATECH</span>
          </span>
        </div>

        <div className="mt-9 w-32 h-[2.5px] rounded-full bg-white/[0.08] overflow-hidden">
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: "0%" }}
            transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
            className="h-full w-full bg-gradient-to-r from-[#C5E863]/50 via-[#C5E863] to-white rounded-full"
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