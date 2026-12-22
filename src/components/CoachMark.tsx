import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, X } from "lucide-react";
import { useLocation } from "react-router-dom";

type Step = {
  id: string;
  match: (path: string) => boolean;
  target: string;
  title: string;
  body: string;
  badge: string;
};

const TOUR_VERSION = "v2";
const TOUR_DISMISSED_KEY = `flick:coach:${TOUR_VERSION}:done`;

const STEPS: Step[] = [
  {
    id: "create",
    match: (p) => p === "/",
    target: "coach-create",
    badge: "1 · Create & Go Live",
    title: "Post, film, or go live",
    body: "Share flicks, 24h stories, or launch a live broadcast in Flick Space from one button.",
  },
  {
    id: "explore",
    match: (p) => p === "/",
    target: "coach-explore",
    badge: "2 · Discover",
    title: "Explore creators & tags",
    body: "Search trending flicks, creators, live rooms, and community tags without leaving the feed.",
  },
  {
    id: "dm",
    match: (p) => p.startsWith("/messages"),
    target: "coach-dm",
    badge: "3 · Chats & Calls",
    title: "DMs & Calls in one place",
    body: "Pin chats, reply to messages, send voice notes, and check your full call history in the Calls tab.",
  },
  {
    id: "profile",
    match: (p) => p === "/profile",
    target: "coach-profile",
    badge: "4 · Themes & Profile",
    title: "Make Flick yours",
    body: "Pin a favorite post, check mutual followers, and switch between Classic and dark-green Studio in Settings.",
  },
];

function findVisibleTarget(target: string): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(`[data-coach="${target}"]`));
  return (
    candidates.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }) ?? null
  );
}

export function CoachMark() {
  const { pathname } = useLocation();
  const [activeStep, setActiveStep] = useState<Step | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (localStorage.getItem(TOUR_DISMISSED_KEY)) {
      setDismissed(true);
      setActiveStep(null);
      return;
    }

    const next = STEPS.find((s) => s.match(pathname) && !localStorage.getItem(`flick:coach:${TOUR_VERSION}:${s.id}`));
    if (!next) {
      setDismissed(true);
      setActiveStep(null);
      return;
    }

    const t = window.setTimeout(() => {
      const el = findVisibleTarget(next.target);
      if (!el) {
        setDismissed(true);
        return;
      }
      setActiveStep(next);
      setRect(el.getBoundingClientRect());
      setDismissed(false);
    }, 650);

    return () => window.clearTimeout(t);
  }, [pathname]);

  const closeCurrent = () => {
    if (activeStep) {
      localStorage.setItem(`flick:coach:${TOUR_VERSION}:${activeStep.id}`, "1");
    }
    const followUp = STEPS.find(
      (s) =>
        s.id !== activeStep?.id &&
        s.match(pathname) &&
        !localStorage.getItem(`flick:coach:${TOUR_VERSION}:${s.id}`),
    );
    if (followUp) {
      const el = findVisibleTarget(followUp.target);
      if (el) {
        setActiveStep(followUp);
        setRect(el.getBoundingClientRect());
        return;
      }
    }
    setDismissed(true);
    setActiveStep(null);
  };

  const skipTour = () => {
    localStorage.setItem(TOUR_DISMISSED_KEY, "1");
    setDismissed(true);
    setActiveStep(null);
  };

  const cardWidth = 300;
  const computedTop = rect
    ? rect.bottom + 180 < window.innerHeight
      ? rect.bottom + 14
      : Math.max(16, rect.top - 190)
    : 24;
  const computedLeft = rect
    ? Math.max(12, Math.min(rect.left, window.innerWidth - cardWidth - 12))
    : 16;

  return (
    <AnimatePresence>
      {!dismissed && activeStep && rect && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={closeCurrent}
          className="fixed inset-0 z-[60]"
          style={{
            background: `radial-gradient(circle at ${rect.left + rect.width / 2}px ${rect.top + rect.height / 2}px, transparent ${Math.max(rect.width, rect.height) * 0.7}px, oklch(0 0 0 / 0.76) ${Math.max(rect.width, rect.height) * 0.95}px)`,
          }}
        >
          <motion.div
            key={activeStep.id}
            initial={{ scale: 0.94, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 320, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
            className="absolute card-glass rounded-2xl p-4 shadow-2xl border border-snap/30"
            style={{ top: computedTop, left: computedLeft, width: cardWidth }}
          >
            <button
              type="button"
              onClick={skipTour}
              aria-label="Close tour"
              className="absolute top-3 right-3 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 mb-1.5 text-snap">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="text-[11px] font-bold uppercase tracking-wider">{activeStep.badge}</span>
            </div>
            <div className="font-display text-lg leading-tight text-foreground">{activeStep.title}</div>
            <p className="text-sm text-muted-foreground mt-1.5 leading-relaxed">{activeStep.body}</p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={closeCurrent}
                className="flex-1 py-2 rounded-full bg-snap text-snap-foreground font-bold text-xs cursor-pointer hover:brightness-105 transition"
              >
                Got it
              </button>
              <button
                type="button"
                onClick={skipTour}
                className="px-3.5 py-2 rounded-full bg-secondary text-muted-foreground hover:text-foreground font-semibold text-xs cursor-pointer transition"
              >
                Skip
              </button>
            </div>
          </motion.div>
          <motion.div
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: [1, 1.08, 1], opacity: 1 }}
            transition={{ repeat: Infinity, duration: 1.8 }}
            className="absolute border-2 border-snap rounded-2xl pointer-events-none"
            style={{
              top: rect.top - 6,
              left: rect.left - 6,
              width: rect.width + 12,
              height: rect.height + 12,
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}