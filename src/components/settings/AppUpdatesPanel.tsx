import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
  DownloadCloud,
  Layers,
  HardDrive,
} from "lucide-react";
import { toast } from "sonner";
import { playSound } from "@/lib/soundEngine";

export function AppUpdatesPanel() {
  const [checking, setChecking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [swStatus, setSwStatus] = useState<"checking" | "active" | "update-ready" | "none">("checking");
  const [cacheCount, setCacheCount] = useState(0);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const inspectCachesAndSW = useCallback(async () => {
    try {
      if ("caches" in window) {
        const keys = await window.caches.keys();
        setCacheCount(keys.length);
      } else {
        setCacheCount(0);
      }
    } catch {
      setCacheCount(0);
    }

    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      setSwStatus("none");
      setWaitingWorker(null);
      return;
    }

    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      if (regs.length === 0) {
        setSwStatus("none");
        setWaitingWorker(null);
        return;
      }
      const waiting = regs.find((r) => Boolean(r.waiting))?.waiting ?? null;
      if (waiting) {
        setWaitingWorker(waiting);
        setSwStatus("update-ready");
      } else {
        setWaitingWorker(null);
        setSwStatus("active");
      }
    } catch {
      setSwStatus("none");
      setWaitingWorker(null);
    }
  }, []);

  useEffect(() => {
    void inspectCachesAndSW();
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [inspectCachesAndSW]);

  const handleCheckUpdates = async () => {
    setChecking(true);
    try {
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
        const waiting = regs.find((r) => Boolean(r.waiting))?.waiting ?? null;
        if (waiting) {
          setWaitingWorker(waiting);
          setSwStatus("update-ready");
          toast.success("A new version of Flick is ready to apply.");
        } else {
          setWaitingWorker(null);
          setSwStatus(regs.length > 0 ? "active" : "none");
          toast.success("Flick is up to date.");
        }
      } else {
        toast.success("You are running the latest web version of Flick.");
      }
      setLastChecked(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      );
      await inspectCachesAndSW();
    } catch {
      toast.error("Unable to check for updates right now.");
    } finally {
      setChecking(false);
    }
  };

  const applyWaitingUpdate = () => {
    if (waitingWorker) {
      waitingWorker.postMessage({ type: "SKIP_WAITING" });
      toast.success("Applying update and reloading Flick…");
      window.setTimeout(() => window.location.reload(), 400);
      return;
    }
    window.location.reload();
  };

  const handleClearCacheAndReload = async () => {
    setClearing(true);
    try {
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
      }
      try {
        playSound("auth_success");
      } catch {}
      toast.success("Cache cleared. Reloading fresh assets…");
      window.setTimeout(() => {
        window.location.reload();
      }, 350);
    } catch {
      toast.error("Could not clear browser cache.");
      setClearing(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 max-w-xl mx-auto space-y-5">
      {/* Real Connection & App Cache Status Card */}
      <div className="rounded-3xl border border-border bg-card/80 p-5 text-center relative overflow-hidden shadow-sm">
        <div className="w-16 h-16 rounded-3xl bg-snap/15 border border-snap/30 text-snap flex items-center justify-center mx-auto mb-3 shadow-inner">
          {swStatus === "update-ready" ? (
            <DownloadCloud className="w-8 h-8" />
          ) : (
            <RefreshCw className={`w-7 h-7 ${checking ? "animate-spin" : ""}`} />
          )}
        </div>

        <h3 className="font-display font-bold text-xl text-foreground">App Refresh</h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          Check for updates and refresh saved files without signing out.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border ${
              isOnline
                ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/25"
                : "bg-amber-500/15 text-amber-400 border-amber-500/25"
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? "Online" : "Offline"}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-secondary text-foreground text-xs font-semibold border border-border">
            <HardDrive className="w-3.5 h-3.5 text-snap" />
            <span>
              {cacheCount} {cacheCount === 1 ? "saved cache" : "saved caches"}
            </span>
          </span>
        </div>

        {lastChecked && (
          <p className="text-[11px] text-muted-foreground mt-2.5 font-mono">
            Last checked at {lastChecked}
          </p>
        )}
      </div>

      {/* Primary Action Buttons */}
      <div className="space-y-2.5">
        {swStatus === "update-ready" ? (
          <button
            type="button"
            onClick={applyWaitingUpdate}
            className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-105 transition shadow-lg shadow-snap/20"
          >
            <DownloadCloud className="w-4 h-4" />
            <span>Apply Update &amp; Reload</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={checking || clearing}
            onClick={() => void handleCheckUpdates()}
            className="w-full py-3.5 px-4 rounded-2xl bg-snap text-snap-foreground font-bold text-xs flex items-center justify-center gap-2 hover:brightness-105 transition disabled:opacity-50 shadow-lg shadow-snap/15"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
            <span>{checking ? "Checking for updates…" : "Check for updates"}</span>
          </button>
        )}

        <button
          type="button"
          disabled={clearing || checking}
          onClick={() => void handleClearCacheAndReload()}
          className="w-full py-3.5 px-4 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-foreground font-bold text-xs flex items-center justify-center gap-2 transition disabled:opacity-50"
        >
          <Trash2 className={`w-4 h-4 text-snap ${clearing ? "animate-pulse" : ""}`} />
          <span>{clearing ? "Clearing cache & reloading…" : "Clear saved cache & reload"}</span>
        </button>
      </div>

      {/* Honest Runtime Details */}
      <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2.5 text-xs">
        <h4 className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-snap" />
          <span>What this refreshes</span>
        </h4>
        <ul className="space-y-2 text-muted-foreground">
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>Loads the latest version of Flick if an update is waiting.</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>Clears saved temporary files if pages or icons look outdated.</span>
          </li>
          <li className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-snap mt-0.5 shrink-0" />
            <span>Keeps you signed in with your settings saved.</span>
          </li>
        </ul>
      </div>
    </div>
  );
}
