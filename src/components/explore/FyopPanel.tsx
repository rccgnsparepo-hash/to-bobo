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
  Sparkles,
  Trash2,
  GitBranch,
  Globe,
  Clock,
  Server,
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
import { openNearbyDiscovery } from "@/lib/location/userLocation";
import { toast } from "sonner";

interface FyopPanelProps {
  posts: PostRow[];
  initialQuery?: string;
}

interface WebIntelResult {
  text: string;
  sources: Array<{ url: string; title?: string; host?: string }>;
}

const SOCIAL_LAUNCHERS = [
  { label: "Google", build: (q: string) => `https://www.google.com/search?q=${q}` },
  { label: "Instagram", build: (q: string) => `https://www.google.com/search?q=site:instagram.com+${q}` },
  { label: "Facebook", build: (q: string) => `https://www.google.com/search?q=site:facebook.com+${q}` },
  { label: "X", build: (q: string) => `https://www.google.com/search?q=site:x.com+${q}` },
  { label: "TikTok", build: (q: string) => `https://www.google.com/search?q=site:tiktok.com+${q}` },
  { label: "Reddit", build: (q: string) => `https://www.google.com/search?q=site:reddit.com+${q}` },
  { label: "YouTube", build: (q: string) => `https://www.youtube.com/results?search_query=${q}` },
];

function renderMarkdown(text: string) {
  return text.split("\n").map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    if (trimmed.startsWith("#")) {
      return (
        <h4 key={i} className="text-xs font-bold uppercase tracking-wider text-snap mt-3 mb-1">
          {trimmed.replace(/^#+\s*/, "")}
        </h4>
      );
    }
    const isBullet = /^[-*]\s+/.test(trimmed);
    const cleaned = trimmed.replace(/^[-*]\s+/, "");
    const parts = cleaned.split(/(\*\*[^*]+\*\*)/g).map((seg, j) =>
      seg.startsWith("**") && seg.endsWith("**") ? (
        <strong key={j} className="font-semibold text-foreground">
          {seg.slice(2, -2)}
        </strong>
      ) : (
        <span key={j}>{seg}</span>
      )
    );
    return (
      <p key={i} className={`text-xs text-muted-foreground leading-relaxed ${isBullet ? "pl-3 relative" : ""}`}>
        {isBullet && <span className="absolute left-0 text-snap">•</span>}
        {parts}
      </p>
    );
  });
}

export function FyopPanel({ posts, initialQuery = "" }: FyopPanelProps) {
  const [index, setIndex] = useState<FyopIndexedPost[]>(() => mergeAndSaveFyopCache(posts));
  const [patternQuery, setPatternQuery] = useState(initialQuery);
  const [selectedExt, setSelectedExt] = useState<string | null>(null);

  // Live Open-Web Pattern Dossier state
  const [webLoading, setWebLoading] = useState(false);
  const [webResult, setWebResult] = useState<WebIntelResult | null>(null);
  const [webError, setWebError] = useState<string | null>(null);

  useEffect(() => {
    setIndex(mergeAndSaveFyopCache(posts));
  }, [posts]);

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

  const handleDeepPatternScan = async () => {
    const q = patternQuery.trim();
    if (!q) {
      toast.info("Type a name, @handle, topic, quote, or clue to build a live dossier");
      return;
    }
    setWebLoading(true);
    setWebError(null);
    setWebResult(null);
    try {
      const knownPeople = results.people.slice(0, 6).map((p) => `@${p.handle} (${p.displayName})`);
      const knownHosts = hostStats.slice(0, 5).map((h) => h.host);
      const knownExtensions = extStats.slice(0, 5).map((e) => `.${e.ext}`);
      const knownHashtags = Array.from(
        new Set(results.posts.flatMap((m) => m.post.hashtags))
      ).slice(0, 8);

      const res = await fetch("/api/gemini/fyop-intel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          knownPeople,
          knownHosts,
          knownExtensions,
          knownHashtags,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWebError(data?.error || "Could not run live open-web intelligence scan right now.");
        return;
      }
      setWebResult({
        text: data.text || "",
        sources: Array.isArray(data.sources) ? data.sources : [],
      });
    } catch {
      setWebError("Network issue while contacting live open-web intelligence.");
    } finally {
      setWebLoading(false);
    }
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
                  FYOP Pattern Intelligence
                </h2>
                <p className="text-[11px] font-mono text-snap">
                  {index.length} cached nodes · {hostStats.length} hosts · {extStats.length} file types
                </p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed pt-1">
              Correlate people, posts, domains, timestamps, and file extensions (<span className="font-mono text-foreground">.mp4</span>, <span className="font-mono text-foreground">.jpg</span>, <span className="font-mono text-foreground">.png</span>) inside Flick with live open-web intelligence from Google, Instagram, Facebook, X, TikTok, Reddit, and YouTube.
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
              placeholder="Trace a person, @handle, #tag, quote, host, or .mp4 / .png…"
              className="w-full h-10 rounded-xl bg-secondary/70 border border-border pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-snap/40"
            />
          </div>
          <button
            type="button"
            onClick={handleDeepPatternScan}
            disabled={webLoading}
            className="h-10 px-4 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-95 transition shrink-0 cursor-pointer disabled:opacity-60"
          >
            {webLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>Deep Web Scan</span>
          </button>
        </div>

        {/* Cross-Platform Crawler Launchpad */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground mr-1">
            Crawl:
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

      {/* Live Open-Web Pattern Dossier */}
      {(webLoading || webError || webResult) && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border border-snap/40 bg-card p-4 sm:p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-snap">
              <Globe className="w-3.5 h-3.5" />
              <span>Live Open-Web Intelligence Dossier</span>
            </div>
            {webResult && (
              <span className="text-[10px] font-mono text-muted-foreground">
                {webResult.sources.length} verified sources
              </span>
            )}
          </div>
          {webLoading && (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-2 py-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-snap" />
              Correlating Flick cache with Google, Instagram, Facebook, X, Reddit &amp; news for “{patternQuery}”…
            </p>
          )}
          {webError && <p className="text-xs text-destructive">{webError}</p>}
          {webResult && (
            <>
              <div className="rounded-xl bg-background/70 border border-border p-3.5 space-y-1">
                {renderMarkdown(webResult.text)}
              </div>
              {webResult.sources.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-border">
                  {webResult.sources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 hover:border-snap/50 hover:bg-secondary px-3 py-2 text-xs text-foreground hover:text-snap transition"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{src.title || src.url}</div>
                        {src.host && (
                          <div className="text-[10px] font-mono text-muted-foreground truncate">{src.host}</div>
                        )}
                      </div>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                    </a>
                  ))}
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
            Correlated Flickers ({results.people.length})
          </h3>
          <span className="text-[11px] font-mono text-muted-foreground">
            {index.length} cached records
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
            Matched Metadata Tree Nodes ({results.posts.length})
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
