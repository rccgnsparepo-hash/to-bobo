import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutGrid,
  SlidersHorizontal,
  X,
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import {
  DEFAULT_HOME_SHORTCUTS,
  HOME_SHORTCUT_CATALOG,
  HOME_SHORTCUTS_EVENT,
  MAX_HOME_SHORTCUTS,
  loadHomeShortcutIds,
  saveHomeShortcutIds,
  getShortcutById,
} from "@/lib/homeShortcuts";
import { openNearbyDiscovery } from "@/lib/location/userLocation";
import { triggerLightHaptic } from "@/lib/haptics";
import { toast } from "sonner";

export function HomeShortcutBar() {
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => loadHomeShortcutIds());
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    const sync = () => setPinnedIds(loadHomeShortcutIds());
    window.addEventListener(HOME_SHORTCUTS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(HOME_SHORTCUTS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const pinnedShortcuts = useMemo(
    () => pinnedIds.map(getShortcutById).filter((s): s is NonNullable<typeof s> => Boolean(s)),
    [pinnedIds],
  );

  const togglePin = (id: string) => {
    void triggerLightHaptic();
    if (pinnedIds.includes(id)) {
      if (pinnedIds.length <= 1) {
        toast.info("Keep at least one shortcut pinned on Home");
        return;
      }
      setPinnedIds(saveHomeShortcutIds(pinnedIds.filter((item) => item !== id)));
      return;
    }
    if (pinnedIds.length >= MAX_HOME_SHORTCUTS) {
      toast.info(`You can pin up to ${MAX_HOME_SHORTCUTS} shortcuts`);
      return;
    }
    setPinnedIds(saveHomeShortcutIds([...pinnedIds, id]));
  };

  const movePinned = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= pinnedIds.length) return;
    void triggerLightHaptic();
    const copy = [...pinnedIds];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setPinnedIds(saveHomeShortcutIds(copy));
  };

  const resetDefaults = () => {
    void triggerLightHaptic();
    setPinnedIds(saveHomeShortcutIds(DEFAULT_HOME_SHORTCUTS));
    toast.success("Shortcuts reset to defaults");
  };

  return (
    <>
      <section aria-label="Quick Hub shortcuts" className="px-4 sm:px-6 pt-2 pb-1">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <Link
            to="/hub"
            className="shrink-0 h-10 px-3 rounded-xl border border-snap/35 bg-snap/12 hover:bg-snap/20 text-snap flex items-center gap-1.5 text-xs font-bold transition active:scale-95"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Hub</span>
          </Link>

          {pinnedShortcuts.map((item) => {
            const Icon = item.icon;
            const cls =
              "shrink-0 h-10 pl-2 pr-3 rounded-xl border border-border/80 bg-card hover:border-snap/40 hover:bg-secondary/60 flex items-center gap-2 text-xs font-semibold text-foreground transition active:scale-95";
            const inner = (
              <>
                <span className={`w-6 h-6 rounded-lg border grid place-items-center shrink-0 ${item.tone}`}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="whitespace-nowrap">{item.shortLabel}</span>
              </>
            );
            return item.to ? (
              <Link key={item.id} to={item.to} className={cls}>
                {inner}
              </Link>
            ) : (
              <button
                key={item.id}
                type="button"
                onClick={() => openNearbyDiscovery()}
                className={cls}
              >
                {inner}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              void triggerLightHaptic();
              setEditing(true);
            }}
            className="shrink-0 h-10 px-2.5 rounded-xl border border-dashed border-border hover:border-snap/50 bg-secondary/40 hover:bg-secondary text-muted-foreground hover:text-foreground flex items-center gap-1.5 text-[11px] font-semibold transition active:scale-95"
            title="Customize Home shortcuts"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>
        </div>
      </section>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {editing && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[1100] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setEditing(false)}
              >
            <motion.div
              initial={{ y: 40, opacity: 0, scale: 0.98 }}
              animate={{ y: 0, opacity: 1, scale: 1 }}
              exit={{ y: 40, opacity: 0, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-border bg-card shadow-2xl overflow-hidden safe-area-bottom"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border/80">
                <div>
                  <h2 className="font-display text-lg font-bold text-foreground">
                    Customize Shortcuts
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Pin up to {MAX_HOME_SHORTCUTS} Hub tools to your Home bar ({pinnedIds.length}/{MAX_HOME_SHORTCUTS}).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="w-8 h-8 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground grid place-items-center transition"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
                {pinnedShortcuts.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Pinned Order
                      </span>
                      <button
                        type="button"
                        onClick={resetDefaults}
                        className="text-[11px] font-semibold text-muted-foreground hover:text-snap flex items-center gap-1 transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {pinnedShortcuts.map((item, idx) => {
                        const Icon = item.icon;
                        return (
                          <div
                            key={item.id}
                            className="flex items-center gap-3 rounded-xl border border-border bg-secondary/40 px-3 py-2"
                          >
                            <span className={`w-7 h-7 rounded-lg border grid place-items-center shrink-0 ${item.tone}`}>
                              <Icon className="w-3.5 h-3.5" />
                            </span>
                            <span className="text-xs font-semibold text-foreground flex-1 truncate">
                              {item.label}
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => movePinned(idx, -1)}
                                className="w-7 h-7 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground disabled:opacity-30 grid place-items-center"
                                aria-label={`Move ${item.label} earlier`}
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === pinnedShortcuts.length - 1}
                                onClick={() => movePinned(idx, 1)}
                                className="w-7 h-7 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground disabled:opacity-30 grid place-items-center"
                                aria-label={`Move ${item.label} later`}
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Available Hub Tools
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {HOME_SHORTCUT_CATALOG.map((item) => {
                      const Icon = item.icon;
                      const active = pinnedIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => togglePin(item.id)}
                          className={`text-left rounded-xl border p-2.5 flex items-center gap-2.5 transition active:scale-[0.98] ${
                            active
                              ? "border-snap/50 bg-snap/10"
                              : "border-border bg-card hover:bg-secondary/50"
                          }`}
                        >
                          <span className={`w-8 h-8 rounded-lg border grid place-items-center shrink-0 ${item.tone}`}>
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-foreground truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] text-muted-foreground truncate">
                              {item.description}
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border grid place-items-center shrink-0 ${
                              active
                                ? "bg-snap border-snap text-snap-foreground"
                                : "border-border bg-secondary/60 text-transparent"
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="px-5 py-3 border-t border-border/80 flex items-center justify-end gap-2 bg-card">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold active:scale-95 transition"
                >
                  Done
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body
    )}
    </>
  );
}
