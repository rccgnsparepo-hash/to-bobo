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
    sessionStorage.setItem("flick:intro", "1");
    window.setTimeout(() => {
      nav(session ? "/" : "/auth", { replace: true });
    }, 240);
  }, [loading, exiting, nav, session]);

  // Play soft intro cue on entry (gracefully ignored if browser blocks autoplay)
  useEffect(() => {
    if (soundEngine.isSoundEnabled()) {
      void playAudioCue("intro", 0.45);
    }
  }, []);

  // Brief, clean auto-launch (no countdown)
  useEffect(() => {
    if (loading) return;
    const t = window.setTimeout(() => {
      proceed();
    }, 1100);
    return () => window.clearTimeout(t);
  }, [loading, proceed]);

  return (
    <main
      onClick={proceed}
      className="fixed inset-0 z-[9999] bg-background text-foreground flex flex-col items-center justify-center p-6 select-none cursor-pointer"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.94, y: 8 }}
        animate={{ opacity: exiting ? 0 : 1, scale: exiting ? 1.04 : 1, y: exiting ? -8 : 0 }}
        transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col items-center text-center"
      >
        <div className="relative">
          <div className="absolute -inset-10 rounded-full bg-snap/15 blur-3xl pointer-events-none" />
          <h1 className="relative font-display text-6xl sm:text-7xl font-black tracking-tight text-foreground">
            flick<span className="text-snap">.</span>
          </h1>
        </div>

        <p className="mt-2.5 text-sm text-muted-foreground font-sans">
          Flicks, stories, live spaces &amp; calls.
        </p>

        <div className="mt-8 w-28 h-1 rounded-full bg-secondary overflow-hidden">
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: "0%" }}
            transition={{ duration: 1.0, ease: "easeInOut" }}
            className="h-full w-full bg-snap rounded-full"
          />
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            proceed();
          }}
          className="mt-8 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-snap transition"
        >
          <span>Continue</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </motion.div>
    </main>
  );
}