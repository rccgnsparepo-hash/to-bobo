import { useState } from "react";
import { createPortal } from "react-dom";
import { Download, PlusSquare, Share, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { toast } from "sonner";

interface PWAInstallButtonProps {
  variant?: "sidebar" | "icon" | "row";
  className?: string;
}

export function PWAInstallButton({ variant = "sidebar", className = "" }: PWAInstallButtonProps) {
  const { showInstallUI, canPrompt, isIOS, installing, install } = usePWAInstall();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  if (!showInstallUI) return null;

  const handleClick = async () => {
    if (canPrompt) {
      const outcome = await install();
      if (outcome === "accepted") {
        toast.success("Flick installed on your device");
      }
      return;
    }
    if (isIOS) {
      setIosGuideOpen(true);
    }
  };

  return (
    <>
      {variant === "icon" && (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          aria-label="Install Flick"
          title="Install Flick"
          className={`w-9 h-9 rounded-full bg-snap/15 hover:bg-snap/25 border border-snap/40 text-snap grid place-items-center transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${className}`}
        >
          <Download className="w-4 h-4" />
        </button>
      )}

      {variant === "sidebar" && (
        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={installing}
          title="Install Flick app"
          aria-label="Install Flick app"
          className={`w-full flex items-center justify-center xl:justify-start gap-2 px-3 py-2 rounded-xl bg-snap/12 hover:bg-snap/20 border border-snap/35 text-xs font-semibold text-snap transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer ${className}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden xl:inline truncate">Install Flick</span>
        </button>
      )}

      {variant === "row" && (
        <div
          className={`rounded-2xl border border-snap/30 bg-snap/5 p-4 flex items-center justify-between gap-3 ${className}`}
        >
          <div>
            <div className="text-sm font-semibold">Install Flick App</div>
            <div className="text-xs text-muted-foreground">
              Add Flick to your home screen for quick launch and alerts
            </div>
          </div>
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleClick()}
            className="px-3.5 py-2 rounded-full bg-snap text-snap-foreground text-xs font-bold flex items-center gap-1.5 shrink-0 hover:opacity-90 transition"
          >
            <Download className="w-3.5 h-3.5" /> Install
          </button>
        </div>
      )}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {iosGuideOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setIosGuideOpen(false)}
                className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm grid place-items-center p-4"
              >
                <motion.div
                  initial={{ scale: 0.94, opacity: 0, y: 12 }}
                  animate={{ scale: 1, opacity: 1, y: 0 }}
                  exit={{ scale: 0.94, opacity: 0, y: 12 }}
                  transition={{ duration: 0.18 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-sm rounded-3xl border border-border bg-card p-6 space-y-4 shadow-2xl"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold">Install Flick on iPhone</h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Add Flick to your home screen in Safari
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIosGuideOpen(false)}
                      aria-label="Close"
                      className="w-8 h-8 rounded-full bg-secondary grid place-items-center text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <ol className="space-y-3 text-sm">
                    <li className="flex items-center gap-3 p-2.5 rounded-xl bg-secondary/50">
                      <span className="w-7 h-7 rounded-lg bg-snap/15 text-snap grid place-items-center shrink-0">
                        <Share className="w-4 h-4" />
                      </span>
                      <span>Tap the Share icon at the bottom of Safari</span>
                    </li>
                    <li className="flex items-center gap-3 p-2.5 rounded-xl bg-secondary/50">
                      <span className="w-7 h-7 rounded-lg bg-snap/15 text-snap grid place-items-center shrink-0">
                        <PlusSquare className="w-4 h-4" />
                      </span>
                      <span>Scroll down and select &ldquo;Add to Home Screen&rdquo;</span>
                    </li>
                  </ol>
                  <button
                    type="button"
                    onClick={() => setIosGuideOpen(false)}
                    className="w-full py-2.5 rounded-full bg-snap text-snap-foreground text-xs font-bold"
                  >
                    Got it
                  </button>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
