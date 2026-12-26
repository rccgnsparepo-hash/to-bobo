import { apiUrl } from "@/lib/apiBase";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  MapPin,
  Sparkles,
  X,
  ExternalLink,
  RefreshCw,
  Navigation,
  Music,
  Coffee,
  Flame,
  Loader2,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import {
  OPEN_NEARBY_EVENT,
  useUserLocation,
} from "@/lib/location/userLocation";
import { sendSmartNativeNotification } from "@/lib/notifications/smartPush";
import { toast } from "sonner";

interface GroundedPlace {
  name?: string;
  url: string;
  reviewSnippets?: string[];
}

interface NearbyResult {
  text: string;
  places: GroundedPlace[];
  headline: string;
  fetchedAt: string;
}

const PULSE_DISMISS_KEY = "flick:nearby_pulse_snooze_until";
const PULSE_LAST_FETCH_KEY = "flick:nearby_pulse_last_fetch";

const CATEGORY_PRESETS = [
  { id: "live concerts, music nights, festivals, and nightlife events", label: "Live Concerts", icon: Music },
  { id: "fun hangouts, pop-up markets, arcades, and bowling", label: "Fun Spots", icon: Flame },
  { id: "trendy cafes, rooftop lounges, and late-night food spots", label: "Cafes & Food", icon: Coffee },
];

function renderSimpleMarkdown(text: string) {
  const lines = text.split("\n");
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-2" />;
    if (trimmed.startsWith("### ")) {
      return (
        <h4 key={i} className="text-sm font-bold text-foreground mt-3 mb-1">
          {trimmed.slice(4)}
        </h4>
      );
    }
    if (trimmed.startsWith("## ") || trimmed.startsWith("# ")) {
      return (
        <h3 key={i} className="text-base font-bold text-foreground mt-3 mb-1">
          {trimmed.replace(/^#+\s*/, "")}
        </h3>
      );
    }
    const formatted = trimmed
      .replace(/^[-*]\s+/, "")
      .split(/(\*\*[^*]+\*\*)/g)
      .map((part, j) =>
        part.startsWith("**") && part.endsWith("**") ? (
          <strong key={j} className="font-semibold text-foreground">
            {part.slice(2, -2)}
          </strong>
        ) : (
          <span key={j}>{part}</span>
        ),
      );
    const isBullet = /^[-*]\s+/.test(trimmed);
    return (
      <p key={i} className={`text-sm text-muted-foreground leading-relaxed ${isBullet ? "pl-3 relative" : ""}`}>
        {isBullet && <span className="absolute left-0 text-snap">•</span>}
        {formatted}
      </p>
    );
  });
}

export function NearbyPulseManager() {
  const { user } = useAuth();
  const { location, loading: locLoading, enableOrRefresh } = useUserLocation(user?.id);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [category, setCategory] = useState(CATEGORY_PRESETS[0].id);
  const [result, setResult] = useState<NearbyResult | null>(null);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pulseAlert, setPulseAlert] = useState<NearbyResult | null>(null);

  const fetchNearby = async (
    lat: number,
    lng: number,
    city?: string,
    selectedCategory = category,
    silent = false,
  ): Promise<NearbyResult | null> => {
    if (!silent) {
      setFetching(true);
      setError(null);
    }
    try {
      const res = await fetch(apiUrl("/api/osint/nearby"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: lat, longitude: lng, city, category: selectedCategory }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 429 || res.status === 400 || res.status === 403 || res.status === 503) {
          try {
            localStorage.setItem(PULSE_DISMISS_KEY, String(Date.now() + 12 * 60 * 60 * 1000));
            localStorage.setItem(PULSE_LAST_FETCH_KEY, String(Date.now() + 12 * 60 * 60 * 1000));
          } catch {}
        }
        if (!silent) setError(data?.error || "Could not fetch live nearby spots.");
        return null;
      }
      const parsed: NearbyResult = {
        text: data.text || "",
        places: Array.isArray(data.places) ? data.places : [],
        headline: data.headline || "Something fun is happening around you",
        fetchedAt: data.fetchedAt || new Date().toISOString(),
      };
      setResult(parsed);
      return parsed;
    } catch {
      if (!silent) setError("Network issue while checking live nearby spots.");
      return null;
    } finally {
      if (!silent) setFetching(false);
    }
  };

  // Allow any screen (Profile location badge, Explore, etc.) to open Nearby Live Discovery
  useEffect(() => {
    const onOpen = (e: Event) => {
      const cat = (e as CustomEvent<{ category?: string }>).detail?.category;
      if (cat) setCategory(cat);
      setDrawerOpen(true);
      if (location) {
        void fetchNearby(location.latitude, location.longitude, location.city, cat || category);
      }
    };
    window.addEventListener(OPEN_NEARBY_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_NEARBY_EVENT, onOpen);
  }, [location, category]);

  // Gentle opt-in background pulse: once per 6 hours when user has live location enabled
  useEffect(() => {
    if (!user || !location) return;
    try {
      const snoozeUntil = Number(localStorage.getItem(PULSE_DISMISS_KEY) || "0");
      const lastFetch = Number(localStorage.getItem(PULSE_LAST_FETCH_KEY) || "0");
      if (Date.now() < snoozeUntil || Date.now() - lastFetch < 6 * 60 * 60 * 1000) return;
    } catch {}

    const timer = window.setTimeout(async () => {
      try {
        localStorage.setItem(PULSE_LAST_FETCH_KEY, String(Date.now()));
      } catch {}
      const live = await fetchNearby(
        location.latitude,
        location.longitude,
        location.city,
        CATEGORY_PRESETS[0].id,
        true,
      );
      if (live && live.places.length > 0) {
        setPulseAlert(live);
        // Send a single calm native alert if backgrounded
        if (document.hidden) {
          void sendSmartNativeNotification({
            kind: "system",
            title: `Around you in ${location.city || "your area"}`,
            body: `${live.headline} — tap if interested?`,
            tag: "nearby-pulse",
            groupKey: "nearby-pulse",
            url: "/explore",
            urgency: "low",
          });
        }
      }
    }, 6500);

    return () => window.clearTimeout(timer);
  }, [user?.id, location?.latitude, location?.longitude]);

  const handleEnableLocation = async () => {
    try {
      const loc = await enableOrRefresh();
      toast.success(`Location set to ${loc.label}`);
      void fetchNearby(loc.latitude, loc.longitude, loc.city, category);
    } catch (err) {
      toast.error((err as Error).message || "Could not enable location");
    }
  };

  const handleDismissPulse = () => {
    setPulseAlert(null);
    try {
      localStorage.setItem(PULSE_DISMISS_KEY, String(Date.now() + 12 * 60 * 60 * 1000));
    } catch {}
  };

  const handleInterestedPulse = () => {
    if (pulseAlert) setResult(pulseAlert);
    setPulseAlert(null);
    setDrawerOpen(true);
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      {/* Interactive "Something around you — Interested? Yes / No" prompt */}
      <AnimatePresence>
        {pulseAlert && !drawerOpen && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.96 }}
            className="fixed bottom-24 xl:bottom-6 right-4 left-4 sm:left-auto sm:w-[360px] z-[95] rounded-2xl bg-card border border-snap/40 shadow-2xl p-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-wider text-snap">
                  Around you{location?.city ? ` · ${location.city}` : ""}
                </p>
                <p className="text-sm font-semibold text-foreground mt-0.5 leading-snug">
                  {pulseAlert.headline}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Live spots & concerts nearby. Interested?
                </p>
                <div className="flex items-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={handleInterestedPulse}
                    className="flex-1 h-9 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:opacity-95 transition cursor-pointer"
                  >
                    Yes, show me
                  </button>
                  <button
                    type="button"
                    onClick={handleDismissPulse}
                    className="h-9 px-4 rounded-xl bg-secondary border border-border text-xs font-semibold text-muted-foreground hover:text-foreground transition cursor-pointer"
                  >
                    No
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full Nearby Live Discovery Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setDrawerOpen(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ type: "spring", damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-xl max-h-[86dvh] bg-card border border-border rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-bold text-foreground truncate">Around You Live</h2>
                    <p className="text-xs text-muted-foreground truncate">
                      {location ? location.label : "Powered by OpenStreetMap · No API key"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close nearby discovery"
                  className="w-8 h-8 rounded-full bg-secondary hover:bg-accent grid place-items-center text-muted-foreground hover:text-foreground transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {!location ? (
                  <div className="rounded-2xl border border-border bg-secondary/40 p-6 text-center space-y-3">
                    <Navigation className="w-8 h-8 text-snap mx-auto" />
                    <h3 className="text-base font-bold text-foreground">Share your live location</h3>
                    <p className="text-xs text-muted-foreground max-w-xs mx-auto leading-relaxed">
                      Display your city next to your Flick profile and discover live concerts, hangouts, and fun places around you.
                    </p>
                    <button
                      type="button"
                      onClick={handleEnableLocation}
                      disabled={locLoading}
                      className="h-10 px-5 rounded-xl bg-snap text-snap-foreground text-sm font-bold inline-flex items-center gap-2 hover:opacity-95 transition cursor-pointer disabled:opacity-60"
                    >
                      {locLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                      <span>{locLoading ? "Finding location…" : "Enable live location"}</span>
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Category Switcher */}
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                      {CATEGORY_PRESETS.map((preset) => {
                        const Icon = preset.icon;
                        const active = category === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setCategory(preset.id);
                              void fetchNearby(location.latitude, location.longitude, location.city, preset.id);
                            }}
                            className={`shrink-0 h-9 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                              active
                                ? "bg-snap text-snap-foreground border-snap"
                                : "bg-secondary/60 border-border text-foreground hover:bg-secondary"
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          void fetchNearby(location.latitude, location.longitude, location.city, category)
                        }
                        title="Refresh nearby results"
                        className="shrink-0 h-9 px-3 rounded-xl bg-secondary border border-border text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-medium cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${fetching ? "animate-spin" : ""}`} />
                        <span>Refresh</span>
                      </button>
                    </div>

                    {fetching && (
                      <div className="py-10 text-center space-y-2">
                        <Loader2 className="w-6 h-6 animate-spin text-snap mx-auto" />
                        <p className="text-xs text-muted-foreground">Scanning live spots near {location.label}…</p>
                      </div>
                    )}

                    {!fetching && error && (
                      <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-foreground">
                        {error}
                      </div>
                    )}

                    {!fetching && !error && result && (
                      <div className="space-y-4">
                        {/* Clickable Google Maps Places */}
                        {result.places.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                              Nearby Places ({result.places.length})
                            </p>
                            <div className="grid grid-cols-1 gap-2">
                              {result.places.map((place) => (
                                <a
                                  key={place.url}
                                  href={place.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-2xl border border-border bg-secondary/40 hover:bg-secondary p-3.5 transition block group"
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="text-sm font-semibold text-foreground group-hover:text-snap transition truncate">
                                        {place.name || "Open on Map"}
                                      </p>
                                      {place.reviewSnippets && place.reviewSnippets.length > 0 && (
                                        <p className="text-xs text-muted-foreground mt-1 line-clamp-2 italic">
                                          “{place.reviewSnippets[0]}”
                                        </p>
                                      )}
                                    </div>
                                    <ExternalLink className="w-4 h-4 text-muted-foreground group-hover:text-snap shrink-0 mt-0.5" />
                                  </div>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Grounded Markdown Guide */}
                        {result.text && (
                          <div className="rounded-2xl border border-border bg-background/60 p-4 space-y-1">
                            {renderSimpleMarkdown(result.text)}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
