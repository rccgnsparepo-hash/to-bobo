import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Fingerprint,
  FileCode2,
  Search,
  MapPin,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Trash2,
  GitBranch,
  Globe,
  Clock,
  Server,
  Bookmark,
  Pin,
  Play,
  Plus,
} from "lucide-react";
import type { PostRow } from "@/components/PostCard";
import { Avatar } from "@/components/Avatar";
import {
  FYOP_CACHE_KEY,
  getExtensionStats,
  mergeAndSaveFyopCache,
  runFyopSearch,
  type FyopIndexedPost,
} from "@/lib/fyop/fyopEngine";
import {
  addFyopWatchItem,
  loadFyopWatchlist,
  removeFyopWatchItem,
  updateFyopWatchItem,
  WATCHLIST_EVENT,
  type FyopWatchItem,
} from "@/lib/fyop/watchlists";
import { FyopCrossPostGraph } from "@/components/explore/FyopCrossPostGraph";
import { FyopForensicsLab } from "@/components/explore/FyopForensicsLab";
import { compareTexts } from "@/lib/fyop/osintAlgorithms";
import { apiUrl } from "@/lib/apiBase";
import { openNearbyDiscovery } from "@/lib/location/userLocation";
import { toast } from "sonner";

interface FyopPanelProps {
  posts: PostRow[];
  initialQuery?: string;
}

interface OsintSourceItem {
  title: string;
  url: string;
  host: string;
  source: string;
  publishedAt: string | null;
  observedAt: string;
  snippet: string;
  relevanceScore?: number;
  confidence?: "HIGH" | "MEDIUM" | "LOW";
  evidence?: string[];
}

interface OsintDiscoveryResult {
  engine: string;
  aiUsed: boolean;
  searxngConfigured: boolean;
  observedAt: string;
  sources: OsintSourceItem[];
  earliestObserved: { label: string; at: string } | null;
  matchedInternalCount: number;
}

const SOCIAL_LAUNCHERS = [
  { label: "DuckDuckGo", build: (q: string) => `https://duckduckgo.com/?q=${q}` },
  { label: "Wayback", build: (q: string) => `https://web.archive.org/web/*/${q}` },
  { label: "OpenStreetMap", build: (q: string) => `https://www.openstreetmap.org/search?query=${q}` },
  { label: "Reddit", build: (q: string) => `https://duckduckgo.com/?q=site:reddit.com+${q}` },
  { label: "X", build: (q: string) => `https://duckduckgo.com/?q=site:x.com+${q}` },
  { label: "Instagram", build: (q: string) => `https://duckduckgo.com/?q=site:instagram.com+${q}` },
  { label: "YouTube", build: (q: string) => `https://www.youtube.com/results?search_query=${q}` },
];

function safeExternalHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function correlateSources(
  query: string,
  sources: OsintSourceItem[],
  internalIndex: FyopIndexedPost[],
): OsintDiscoveryResult["sources"] {
  return sources
    .map((s) => {
      const hay = `${s.title} ${s.snippet} ${s.host}`.trim();
      const sim = compareTexts(query, hay);
      const internalHits = internalIndex.filter((p) => {
        if (!p.content) return false;
        return compareTexts(s.title, p.content).score >= 45;
      }).length;
      const evidence = [...sim.evidence];
      if (internalHits > 0) evidence.push(`${internalHits} local Flick index overlap`);
      return {
        ...s,
        relevanceScore: sim.score,
        confidence: sim.confidence,
        evidence,
      };
    })
    .sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0));
}

export function FyopPanel({ posts, initialQuery = "" }: FyopPanelProps) {
  const [index, setIndex] = useState<FyopIndexedPost[]>(() => mergeAndSaveFyopCache(posts));
  const [patternQuery, setPatternQuery] = useState(initialQuery);
  const [selectedExt, setSelectedExt] = useState<string | null>(null);

  // Simple zero-AI web lookup state
  const [webLoading, setWebLoading] = useState(false);
  const [webResult, setWebResult] = useState<OsintDiscoveryResult | null>(null);
  const [webError, setWebError] = useState<string | null>(null);
  const [watchlist, setWatchlist] = useState<FyopWatchItem[]>(() => loadFyopWatchlist());
  const [showGraph, setShowGraph] = useState(true);

  useEffect(() => {
    setIndex(mergeAndSaveFyopCache(posts));
  }, [posts]);

  useEffect(() => {
    const sync = () => setWatchlist(loadFyopWatchlist());
    window.addEventListener(WATCHLIST_EVENT, sync);
    return () => window.removeEventListener(WATCHLIST_EVENT, sync);
  }, []);

  const extStats = useMemo(() => getExtensionStats(index), [index]);
  const results = useMemo(
    () => runFyopSearch(index, patternQuery, selectedExt),
    [index, patternQuery, selectedExt]
  );

  // Extract real host + posting hour telemetry from cached corpus
  const hostStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of index) {
      if (p.mediaHost) map.set(p.mediaHost, (map.get(p.mediaHost) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([host, count]) => ({ host, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [index]);

  const peakHour = useMemo(() => {
    const buckets = new Array(24).fill(0);
    for (const p of index) {
      if (p.hourBucket >= 0 && p.hourBucket < 24) buckets[p.hourBucket] += 1;
    }
    let best = -1;
    let bestCount = 0;
    buckets.forEach((c, h) => {
      if (c > bestCount) {
        bestCount = c;
        best = h;
      }
    });
    if (best < 0) return null;
    const label = `${String(best).padStart(2, "0")}:00`;
    return { label, count: bestCount };
  }, [index]);

  const handleClearCache = () => {
    try {
      localStorage.removeItem(FYOP_CACHE_KEY);
    } catch {}
    setIndex(mergeAndSaveFyopCache(posts));
    toast.success("FYOP intelligence cache rebuilt from live feed");
  };

  const runOsintDiscovery = async (q: string, watchItemId?: string) => {
    setWebLoading(true);
    setWebError(null);
    setWebResult(null);
    try {
      const res = await fetch(apiUrl("/api/osint/discover"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q, rssFeeds: [] }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setWebError(data?.error || "Could not run deterministic OSINT discovery right now.");
        return;
      }
      const rawSources: OsintSourceItem[] = Array.isArray(data.sources) ? data.sources : [];
      const correlated = correlateSources(q, rawSources, index);
      const dated = [
        ...correlated
          .filter((s) => s.publishedAt)
          .map((s) => ({ label: s.host || s.title, at: s.publishedAt as string })),
        ...results.posts
          .filter((m) => m.post.createdAt)
          .map((m) => ({ label: `@${m.post.authorHandle}`, at: m.post.createdAt })),
      ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

      const built: OsintDiscoveryResult = {
        engine: String(data.engine || "deterministic-open-source-osint"),
        aiUsed: Boolean(data.aiUsed),
        searxngConfigured: Boolean(data.searxngConfigured),
        observedAt: String(data.observedAt || new Date().toISOString()),
        sources: correlated,
        earliestObserved: dated[0] ?? null,
        matchedInternalCount: results.posts.length,
      };
      setWebResult(built);

      if (watchItemId) {
        updateFyopWatchItem(watchItemId, {
          lastSummary: `${correlated.length} open-source hits · ${built.searxngConfigured ? "SearXNG + public feeds" : "public index"} (zero AI)`,
          lastSourceCount: correlated.length,
          lastRunAt: new Date().toISOString(),
        });
      }
    } catch {
      setWebError("Network issue while contacting deterministic OSINT middleware.");
    } finally {
      setWebLoading(false);
    }
  };

  const handleDeepPatternScan = async () => {
    const q = patternQuery.trim();
    if (!q) {
      toast.info("Type a name, caption, topic, or link to search the web");
      return;
    }
    await runOsintDiscovery(q);
  };

  const handleSaveCurrentToWatchlist = () => {
    const q = patternQuery.trim();
    if (!q) {
      toast.info("Type a name, #tag, host, or clue first to save it to your Watchlist");
      return;
    }
    const type = q.startsWith("@") ? "person" : q.startsWith("#") ? "hashtag" : q.includes(".") && !q.includes(" ") ? "host" : "query";
    addFyopWatchItem({
      type,
      label: q,
      query: q,
      tags: selectedExt ? [`.${selectedExt}`] : [],
      lastSummary: webResult
        ? `${webResult.sources.length} deterministic OSINT hits (zero AI)`
        : undefined,
      lastSourceCount: webResult?.sources.length,
    });
    toast.success(`Saved “${q}” to FYOP Watchlist`);
  };

  const handleRunWatchItem = (item: FyopWatchItem) => {
    setPatternQuery(item.query);
    void runOsintDiscovery(item.query, item.id);
  };

  const encodedQuery = encodeURIComponent(patternQuery.trim() || "flick");

  return (
    <div className="pt-4 space-y-5">
      {/* FYOP OSINT Engine Header */}
      <div className="rounded-2xl border border-snap/30 bg-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-snap/15 border border-snap/30 text-snap grid place-items-center shrink-0">
                <Fingerprint className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-foreground leading-tight">
                  Find Where It’s From
                </h2>
                <p className="text-xs text-muted-foreground">
                  Free web lookup · No AI · Private
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed pt-1">
              Search a caption, name, quote, or photo to see where else it shows up across Flick and the web.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openNearbyDiscovery()}
              className="h-9 px-3 rounded-xl bg-secondary hover:bg-accent border border-border text-xs font-semibold text-foreground inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-snap" />
              <span>Around You</span>
            </button>
            <button
              type="button"
              onClick={handleClearCache}
              title="Rebuild pattern cache"
              className="h-9 w-9 rounded-xl bg-secondary hover:bg-accent border border-border grid place-items-center text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Search Input + Deep Intel Scan */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={patternQuery}
              onChange={(e) => setPatternQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleDeepPatternScan();
              }}
              placeholder="Search a name, @handle, quote, or #tag…"
              className="w-full h-10 rounded-xl bg-secondary/70 border border-border pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-snap/40"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSaveCurrentToWatchlist}
              title="Save search"
              className="h-10 px-3 rounded-xl bg-secondary hover:bg-accent border border-border text-xs font-semibold text-foreground inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5 text-snap" />
              <span className="hidden sm:inline">Save</span>
            </button>
            <button
              type="button"
              onClick={handleDeepPatternScan}
              disabled={webLoading}
              className="h-10 px-4 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition shrink-0 cursor-pointer disabled:opacity-60"
            >
              {webLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>Search Web</span>
            </button>
          </div>
        </div>

        {/* Cross-Platform Search Links */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] font-medium text-muted-foreground mr-1">
            Search on:
          </span>
          {SOCIAL_LAUNCHERS.map((s) => (
            <a
              key={s.label}
              href={s.build(encodedQuery)}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-secondary/70 hover:bg-accent border border-border text-[11px] font-semibold text-foreground hover:text-snap inline-flex items-center gap-1 transition"
            >
              <span>{s.label}</span>
              <ExternalLink className="w-2.5 h-2.5 opacity-70" />
            </a>
          ))}
        </div>

        {/* File Extension Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
          <button
            type="button"
            onClick={() => setSelectedExt(null)}
            className={`shrink-0 px-3 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
              selectedExt === null
                ? "bg-foreground text-background border-foreground"
                : "bg-secondary/60 border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            All ({index.length})
          </button>
          {extStats.map(({ ext, count }) => (
            <button
              key={ext}
              type="button"
              onClick={() => setSelectedExt(selectedExt === ext ? null : ext)}
              className={`shrink-0 px-3 py-1 rounded-full font-mono text-[11px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
                selectedExt === ext
                  ? "bg-snap text-snap-foreground border-snap"
                  : "bg-secondary/60 border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <FileCode2 className="w-3 h-3" />
              <span>.{ext}</span>
              <span className="opacity-70">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Animated Pattern Signal Graph & Telemetry Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="rounded-2xl border border-border bg-card p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-snap/15 text-snap grid place-items-center shrink-0">
            <GitBranch className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase text-muted-foreground">Active Graph</div>
            <div className="text-sm font-bold text-foreground truncate">
              {results.people.length} people · {results.posts.length} nodes
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-card p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 grid place-items-center shrink-0">
            <Server className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase text-muted-foreground">Top Media Host</div>
            <div className="text-sm font-mono font-bold text-foreground truncate">
              {hostStats[0]?.host || "internal"}
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-card p-3.5 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-400 grid place-items-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-mono uppercase text-muted-foreground">Peak Posting Hour</div>
            <div className="text-sm font-mono font-bold text-foreground truncate">
              {peakHour ? `${peakHour.label} (${peakHour.count})` : "Analyzing…"}
            </div>
          </div>
        </div>
      </div>

      {/* Photo / Text Lookup Lab */}
      <FyopForensicsLab index={index} />

      {/* Saved Watchlists & Repeatable Investigation Dossiers */}
      <section className="rounded-2xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-snap" />
            <h3 className="text-sm font-bold text-foreground">
              Saved Watchlists &amp; Dossiers ({watchlist.length})
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGraph((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-secondary hover:bg-accent border border-border text-[11px] font-semibold text-foreground cursor-pointer"
            >
              {showGraph ? "Hide Graph" : "Show Graph"}
            </button>
            <button
              type="button"
              onClick={handleSaveCurrentToWatchlist}
              className="px-2.5 py-1 rounded-lg bg-snap/15 border border-snap/40 text-snap text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> Track Clue
            </button>
          </div>
        </div>
        {watchlist.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Pin a clue, @handle, #hashtag, host, or post Data Tree dossier to re-run open-web investigations anytime.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {watchlist.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border bg-secondary/35 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-snap/15 text-snap font-bold">
                        {item.type}
                      </span>
                      <span className="text-xs font-bold text-foreground truncate">{item.label}</span>
                    </div>
                    {item.lastSummary && (
                      <p className="text-[11px] text-muted-foreground line-clamp-2 mt-1">{item.lastSummary}</p>
                    )}
                    {item.lastRunAt && (
                      <p className="text-[10px] font-mono text-muted-foreground mt-1">
                        Last run {new Date(item.lastRunAt).toLocaleDateString()}
                        {typeof item.lastSourceCount === "number" ? ` · ${item.lastSourceCount} sources` : ""}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateFyopWatchItem(item.id, { pinned: !item.pinned })}
                      title={item.pinned ? "Unpin" : "Pin"}
                      className={`p-1 rounded hover:bg-secondary cursor-pointer ${item.pinned ? "text-snap" : "text-muted-foreground"}`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunWatchItem(item)}
                      title="Re-run dossier scan"
                      className="p-1 rounded hover:bg-snap/20 text-snap cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeFyopWatchItem(item.id)}
                      title="Remove"
                      className="p-1 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                {item.postId && (
                  <Link
                    to={`/post/${item.postId}`}
                    className="text-[11px] font-semibold text-snap hover:underline inline-block"
                  >
                    Open source flick →
                  </Link>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Interactive Cross-Post Correlation Graph */}
      {showGraph && (
        <FyopCrossPostGraph
          index={index}
          onSelectToken={(tok) => setPatternQuery(tok)}
        />
      )}

      {/* Deterministic Zero-AI Open-Source Discovery Results */}
      {(webLoading || webError || webResult) && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-snap/40 bg-card p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-snap">
              <Globe className="w-3.5 h-3.5" />
              <span>Web Matches</span>
            </div>
            {webResult && (
              <span className="text-[11px] text-muted-foreground">
                {webResult.sources.length} found
              </span>
            )}
          </div>
          {webLoading && (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-2 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-snap" />
              Looking across Reddit, archives, news &amp; public pages for “{patternQuery}”…
            </p>
          )}
          {webError && <p className="text-xs text-destructive">{webError}</p>}
          {webResult && (
            <>

              {webResult.earliestObserved && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <strong className="font-semibold">Earliest observed record:</strong>{" "}
                  {new Date(webResult.earliestObserved.at).toLocaleString()} ({webResult.earliestObserved.label}).{" "}
                  <span className="opacity-80">
                    Earliest observed publication is not guaranteed to be the original creator.
                  </span>
                </div>
              )}

              {webResult.sources.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2">
                  No matching records returned from public non-AI sources. Try a broader query or use the DuckDuckGo / Wayback links above.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-border">
                  {webResult.sources.map((src) => {
                    const href = safeExternalHref(src.url);
                    if (!href) return null;
                    return (
                      <a
                        key={href}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex flex-col justify-between gap-1.5 rounded-xl border border-border bg-secondary/40 hover:border-snap/50 hover:bg-secondary px-3 py-2.5 text-xs text-foreground hover:text-snap transition"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-medium">{src.title || href}</div>
                            <div className="text-[10px] font-mono text-muted-foreground truncate">
                              {src.host} · {src.source}
                            </div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                        </div>
                        {src.snippet && (
                          <p className="text-[11px] text-muted-foreground line-clamp-2">{src.snippet}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-muted-foreground">
                          {typeof src.relevanceScore === "number" && (
                            <span className="px-1.5 py-0.5 rounded bg-snap/15 text-snap font-bold">
                              {src.relevanceScore}% · {src.confidence || "LOW"}
                            </span>
                          )}
                          {src.publishedAt && (
                            <span>Pub {new Date(src.publishedAt).toLocaleDateString()}</span>
                          )}
                        </div>
                      </a>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </motion.div>
      )}

      {/* Matched Flickers by Pattern */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            People Posting Similar Things ({results.people.length})
          </h3>
          <span className="text-[11px] text-muted-foreground">
            {index.length} posts
          </span>
        </div>

        {results.people.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card/50 p-6 text-center text-xs text-muted-foreground">
            No cached flickers match this pattern yet. Try clearing the extension filter or browsing more flicks.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {results.people.map((person) => (
              <Link
                key={person.authorId}
                to={`/u/${person.handle}`}
                className="rounded-2xl border border-border bg-card hover:border-snap/40 hover:bg-secondary/50 p-3.5 flex items-center gap-3 transition"
              >
                <Avatar url={person.avatarUrl} name={person.displayName} size={42} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-foreground truncate">
                      {person.displayName}
                    </span>
                    <span className="text-[10px] font-mono text-snap shrink-0">
                      {person.postCount} {person.postCount === 1 ? "node" : "nodes"}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">@{person.handle}</p>
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {person.extensions.slice(0, 3).map((ext) => (
                      <span
                        key={ext}
                        className="px-1.5 py-0.5 rounded bg-secondary text-[10px] font-mono text-foreground"
                      >
                        .{ext}
                      </span>
                    ))}
                    {person.topSignals.slice(0, 2).map((sig) => (
                      <span
                        key={sig}
                        className="px-1.5 py-0.5 rounded bg-snap/15 text-[10px] font-medium text-snap"
                      >
                        {sig}
                      </span>
                    ))}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Matched Post Metadata Records */}
      {results.posts.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Matching Posts ({results.posts.length})
          </h3>
          <div className="space-y-2">
            {results.posts.slice(0, 14).map(({ post, signals }) => (
              <Link
                key={post.postId}
                to={`/post/${post.postId}`}
                className="block rounded-2xl border border-border bg-card hover:border-snap/40 hover:bg-secondary/40 p-3.5 transition"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-xs font-semibold text-foreground truncate">
                    {post.authorName} <span className="text-muted-foreground font-normal">@{post.authorHandle}</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {post.fileExt && (
                      <span className="px-1.5 py-0.5 rounded bg-secondary border border-border font-mono text-[10px] text-foreground">
                        .{post.fileExt}
                      </span>
                    )}
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(post.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                {post.content && (
                  <p className="text-xs text-muted-foreground line-clamp-2">{post.content}</p>
                )}
                {signals.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {signals.map((sig) => (
                      <span
                        key={sig}
                        className="px-2 py-0.5 rounded-full bg-snap/12 text-snap text-[10px] font-semibold"
                      >
                        {sig}
                      </span>
                    ))}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
