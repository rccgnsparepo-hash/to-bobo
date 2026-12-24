import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  GitBranch,
  X,
  ExternalLink,
  Loader2,
  Database,
  FileCode2,
  Globe,
  Fingerprint,
  Hash,
  AtSign,
  Clock,
  Sparkles,
  Search,
  Copy,
  Check,
  Image as ImageIcon,
  ShieldCheck,
} from "lucide-react";
import { extractFileExtension, loadFyopCache } from "@/lib/fyop/fyopEngine";

interface IntelSource {
  url: string;
  title?: string;
  platform: string;
  host?: string;
}

export interface PostIntelTarget {
  postId: string;
  content: string;
  authorId?: string;
  authorName?: string;
  authorHandle?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  createdAt?: string;
}

interface PostIntelTreeModalProps {
  open: boolean;
  onClose: () => void;
  target: PostIntelTarget;
}

type TreeBranchKey = "core" | "media" | "graph" | "web";

const PLATFORM_LABELS: Record<string, { label: string; color: string }> = {
  instagram: { label: "Instagram", color: "text-pink-400 border-pink-500/30 bg-pink-500/10" },
  facebook: { label: "Facebook", color: "text-blue-400 border-blue-500/30 bg-blue-500/10" },
  x: { label: "X / Twitter", color: "text-sky-400 border-sky-500/30 bg-sky-500/10" },
  tiktok: { label: "TikTok", color: "text-cyan-300 border-cyan-500/30 bg-cyan-500/10" },
  reddit: { label: "Reddit", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  youtube: { label: "YouTube", color: "text-rose-400 border-rose-500/30 bg-rose-500/10" },
  linkedin: { label: "LinkedIn", color: "text-indigo-400 border-indigo-500/30 bg-indigo-500/10" },
  news: { label: "News", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  web: { label: "Open Web", color: "text-snap border-snap/30 bg-snap/10" },
};

function extractUrls(text: string): string[] {
  return Array.from(new Set(text.match(/https?:\/\/[^\s)]+/gi) || [])).slice(0, 8);
}

function extractHost(url?: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

async function sha256Short(input: string): Promise<string> {
  try {
    const enc = new TextEncoder().encode(input);
    const buf = await crypto.subtle.digest("SHA-256", enc);
    return Array.from(new Uint8Array(buf))
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  } catch {
    return input.slice(0, 12).toUpperCase();
  }
}

function renderMarkdownLines(text: string) {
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

export function PostIntelTreeModal({ open, onClose, target }: PostIntelTreeModalProps) {
  const [selectedBranch, setSelectedBranch] = useState<TreeBranchKey>("web");
  const [fingerprint, setFingerprint] = useState<string>("COMPUTING…");
  const [mediaDim, setMediaDim] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  // Live Open-Web Intel state
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [webText, setWebText] = useState("");
  const [sources, setSources] = useState<IntelSource[]>([]);
  const [platformCounts, setPlatformCounts] = useState<Record<string, number>>({});
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  const fileExt = useMemo(() => extractFileExtension(target.mediaUrl), [target.mediaUrl]);
  const mediaHost = useMemo(() => extractHost(target.mediaUrl), [target.mediaUrl]);
  const hashtags = useMemo(
    () => Array.from(new Set((target.content.match(/#([a-zA-Z0-9_]{2,32})/g) || []).map((t) => t.toLowerCase()))),
    [target.content]
  );
  const mentions = useMemo(
    () => Array.from(new Set((target.content.match(/@([a-zA-Z0-9_.]{2,32})/g) || []).map((t) => t.toLowerCase()))),
    [target.content]
  );
  const embeddedUrls = useMemo(() => extractUrls(target.content), [target.content]);

  // Cross-match with cached Flick corpus (real metadata correlations)
  const localMatches = useMemo(() => {
    if (!open) return [];
    const cache = loadFyopCache();
    return cache
      .filter((item) => item.postId !== target.postId)
      .filter(
        (item) =>
          (target.authorId && item.authorId === target.authorId) ||
          (mediaHost && item.mediaHost === mediaHost) ||
          (fileExt && item.fileExt === fileExt) ||
          hashtags.some((h) => item.hashtags.includes(h))
      )
      .slice(0, 6);
  }, [open, target.postId, target.authorId, mediaHost, fileExt, hashtags]);

  // Compute SHA-256 fingerprint + probe image/video dimensions
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setFingerprint("COMPUTING…");
    void sha256Short(`${target.postId}|${target.authorHandle || ""}|${target.content}|${target.mediaUrl || ""}`).then(
      (hash) => {
        if (alive) setFingerprint(hash);
      }
    );

    setMediaDim(null);
    if (target.mediaUrl) {
      if (target.mediaType === "video") {
        const v = document.createElement("video");
        v.preload = "metadata";
        v.onloadedmetadata = () => {
          if (alive && v.videoWidth) {
            const dur = Number.isFinite(v.duration) ? ` · ${Math.round(v.duration)}s` : "";
            setMediaDim(`${v.videoWidth}×${v.videoHeight}${dur}`);
          }
        };
        v.src = target.mediaUrl;
      } else {
        const img = new Image();
        img.onload = () => {
          if (alive && img.naturalWidth) {
            setMediaDim(`${img.naturalWidth}×${img.naturalHeight}px`);
          }
        };
        img.src = target.mediaUrl;
      }
    }

    return () => {
      alive = false;
    };
  }, [open, target.postId, target.authorHandle, target.content, target.mediaUrl, target.mediaType]);

  // Run real live cross-platform Google Search intel
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setWebLoading(true);
    setWebError(null);
    setWebText("");
    setSources([]);
    setPlatformCounts({});
    setCheckedAt(null);

    fetch("/api/gemini/post-intel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: target.content,
        authorHandle: target.authorHandle,
        authorName: target.authorName,
        mediaUrl: target.mediaUrl,
        fileExt,
        mediaHost,
        hashtags,
        mentions,
        createdAt: target.createdAt,
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        if (!res.ok) {
          setWebError(data?.error || "Could not crawl live web sightings right now.");
          return;
        }
        setWebText(data.text || "");
        setSources(Array.isArray(data.sources) ? data.sources : []);
        setPlatformCounts(data.platformCounts && typeof data.platformCounts === "object" ? data.platformCounts : {});
        setCheckedAt(data.checkedAt || null);
      })
      .catch(() => {
        if (alive) setWebError("Network issue while contacting live open-web crawler.");
      })
      .finally(() => {
        if (alive) setWebLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [open, target.postId, target.content, target.authorHandle, target.authorName, target.mediaUrl, fileExt, mediaHost, hashtags, mentions, target.createdAt]);

  const querySeed = useMemo(() => {
    const clean = (target.content || "").replace(/https?:\/\/\S+/g, "").trim().slice(0, 120);
    return clean || (target.authorHandle ? `@${target.authorHandle}` : "Flick post");
  }, [target.content, target.authorHandle]);

  const externalLaunchers = useMemo(() => {
    const q = encodeURIComponent(querySeed);
    const items = [
      { label: "Google", url: `https://www.google.com/search?q=${q}` },
      { label: "Instagram", url: `https://www.google.com/search?q=site:instagram.com+${q}` },
      { label: "Facebook", url: `https://www.google.com/search?q=site:facebook.com+${q}` },
      { label: "X / Twitter", url: `https://www.google.com/search?q=site:x.com+${q}` },
      { label: "TikTok", url: `https://www.google.com/search?q=site:tiktok.com+${q}` },
      { label: "Reddit", url: `https://www.google.com/search?q=site:reddit.com+${q}` },
      { label: "YouTube", url: `https://www.youtube.com/results?search_query=${q}` },
    ];
    if (target.mediaUrl && /^https?:\/\//.test(target.mediaUrl)) {
      items.push({
        label: "Google Lens",
        url: `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(target.mediaUrl)}`,
      });
    }
    return items;
  }, [querySeed, target.mediaUrl]);

  const copyFingerprint = async () => {
    try {
      await navigator.clipboard.writeText(fingerprint);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {}
  };

  if (typeof document === "undefined") return null;

  const branches: Array<{
    key: TreeBranchKey;
    label: string;
    sub: string;
    icon: typeof Database;
    badge: string;
  }> = [
    {
      key: "core",
      label: "Core Metadata",
      sub: `@${target.authorHandle || "flicker"}`,
      icon: Fingerprint,
      badge: fingerprint.slice(0, 6),
    },
    {
      key: "media",
      label: "Media Telemetry",
      sub: fileExt ? `.${fileExt} file` : target.mediaUrl ? "Media stream" : "Text only",
      icon: FileCode2,
      badge: mediaDim || (fileExt ? `.${fileExt}` : "TEXT"),
    },
    {
      key: "graph",
      label: "Pattern Graph",
      sub: `${hashtags.length + mentions.length + embeddedUrls.length} signals`,
      icon: GitBranch,
      badge: `${localMatches.length} links`,
    },
    {
      key: "web",
      label: "Open-Web Crawl",
      sub: webLoading ? "Scanning…" : `${sources.length} sightings`,
      icon: Globe,
      badge: webLoading ? "LIVE" : `${sources.length}`,
    },
  ];

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[125] bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: 40, scale: 0.96, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 40, scale: 0.96, opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 310 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-3xl max-h-[90dvh] bg-card border border-snap/30 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <header className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 shrink-0 bg-card/95">
              <div className="flex items-center gap-3 min-w-0">
                <motion.div
                  initial={{ rotate: -25, scale: 0.8 }}
                  animate={{ rotate: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 260, damping: 18 }}
                  className="w-10 h-10 rounded-xl bg-snap/15 border border-snap/40 text-snap grid place-items-center shrink-0"
                >
                  <GitBranch className="w-5 h-5" />
                </motion.div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-bold text-sm sm:text-base text-foreground truncate">
                      FYOP Data Tree · Post Intelligence
                    </h3>
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-snap/15 text-snap text-[10px] font-mono font-bold">
                      <Sparkles className="w-2.5 h-2.5" /> LIVE
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground font-mono truncate">
                    SIG://{fingerprint} · {mediaHost || "flick.internal"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close intelligence tree"
                className="w-8 h-8 rounded-full bg-secondary hover:bg-accent grid place-items-center text-muted-foreground hover:text-foreground transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
              {/* Animated SVG Tech-Transition Data Tree */}
              <div className="rounded-2xl border border-border bg-background/80 p-4 overflow-hidden relative">
                {/* Root Node */}
                <div className="flex flex-col items-center">
                  <motion.div
                    initial={{ scale: 0.7, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.35 }}
                    className="relative px-4 py-2 rounded-xl border border-snap/60 bg-snap/15 text-foreground shadow-lg shadow-snap/10 flex items-center gap-2.5 max-w-full"
                  >
                    <span className="w-2 h-2 rounded-full bg-snap animate-pulse shrink-0" />
                    <span className="text-xs font-mono font-bold truncate">
                      ROOT · POST/{target.postId.slice(0, 8)}
                    </span>
                    <button
                      type="button"
                      onClick={copyFingerprint}
                      title="Copy post fingerprint"
                      className="p-1 rounded hover:bg-snap/20 text-snap transition cursor-pointer shrink-0"
                    >
                      {copiedHash ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </motion.div>

                  {/* Animated Branch Connector SVG */}
                  <svg
                    viewBox="0 0 600 42"
                    className="w-full h-9 max-w-2xl overflow-visible"
                    fill="none"
                    aria-hidden="true"
                  >
                    {[75, 225, 375, 525].map((x, idx) => (
                      <motion.path
                        key={x}
                        d={`M 300 0 C 300 22, ${x} 16, ${x} 42`}
                        stroke="currentColor"
                        className="text-snap/50"
                        strokeWidth="1.75"
                        initial={{ pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={{ duration: 0.45, delay: 0.08 * idx, ease: "easeOut" }}
                      />
                    ))}
                  </svg>

                  {/* 4 Interactive Leaf Branches */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
                    {branches.map((b, idx) => {
                      const active = selectedBranch === b.key;
                      const Icon = b.icon;
                      return (
                        <motion.button
                          key={b.key}
                          type="button"
                          onClick={() => setSelectedBranch(b.key)}
                          initial={{ y: 14, opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          transition={{ delay: 0.14 + idx * 0.06, type: "spring", stiffness: 260, damping: 22 }}
                          className={`text-left rounded-xl p-2.5 border transition cursor-pointer ${
                            active
                              ? "border-snap bg-snap/15 shadow-md shadow-snap/10"
                              : "border-border bg-card/80 hover:border-snap/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <Icon className={`w-3.5 h-3.5 ${active ? "text-snap" : "text-muted-foreground"}`} />
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-secondary text-foreground truncate max-w-[66px]">
                              {b.badge}
                            </span>
                          </div>
                          <div className="text-[11px] font-bold text-foreground truncate">{b.label}</div>
                          <div className="text-[10px] text-muted-foreground truncate">{b.sub}</div>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Active Branch Details */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={selectedBranch}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  {selectedBranch === "core" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5" /> Core Post Record
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <MetaRow label="Post ID" value={target.postId} mono />
                        <MetaRow label="SHA-256 Sig" value={fingerprint} mono />
                        <MetaRow label="Author" value={`${target.authorName || "Unknown"} (@${target.authorHandle || "user"})`} />
                        <MetaRow
                          label="Timestamp"
                          value={target.createdAt ? new Date(target.createdAt).toLocaleString() : "Unknown"}
                        />
                        <MetaRow label="Characters" value={`${target.content.length} chars`} mono />
                        <MetaRow label="Media Class" value={target.mediaType || (target.mediaUrl ? "media" : "text")} mono />
                      </div>
                      {target.content && (
                        <div className="rounded-xl bg-background/70 border border-border p-3 text-xs text-foreground/90 whitespace-pre-line">
                          {target.content}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedBranch === "media" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5" /> Media &amp; File Telemetry
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <MetaRow label="File Extension" value={fileExt ? `.${fileExt.toUpperCase()}` : "None (Text post)"} mono />
                        <MetaRow label="Origin Host" value={mediaHost || "No external host"} mono />
                        <MetaRow label="Dimensions / Length" value={mediaDim || (target.mediaUrl ? "Probing…" : "N/A")} mono />
                        <MetaRow label="Protocol" value={target.mediaUrl?.startsWith("https") ? "HTTPS (Encrypted)" : target.mediaUrl ? "HTTP / Local" : "N/A"} mono />
                      </div>
                      {target.mediaUrl && (
                        <div className="rounded-xl bg-background/70 border border-border p-3 space-y-2">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Raw Asset URL</div>
                          <a
                            href={target.mediaUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-mono text-snap break-all hover:underline inline-flex items-center gap-1"
                          >
                            <span>{target.mediaUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedBranch === "graph" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                        <GitBranch className="w-3.5 h-3.5" /> Pattern Graph &amp; Local Cache Matches
                      </h4>

                      <div className="flex flex-wrap gap-1.5">
                        {hashtags.map((h) => (
                          <span key={h} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-snap/15 text-snap text-[11px] font-mono">
                            <Hash className="w-3 h-3" /> {h.slice(1)}
                          </span>
                        ))}
                        {mentions.map((m) => (
                          <span key={m} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-400 text-[11px] font-mono">
                            <AtSign className="w-3 h-3" /> {m.slice(1)}
                          </span>
                        ))}
                        {embeddedUrls.map((u) => (
                          <a
                            key={u}
                            href={u}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary border border-border text-[11px] font-mono text-foreground hover:text-snap"
                          >
                            <ExternalLink className="w-3 h-3" /> {extractHost(u) || u}
                          </a>
                        ))}
                        {hashtags.length === 0 && mentions.length === 0 && embeddedUrls.length === 0 && (
                          <span className="text-xs text-muted-foreground">No hashtags, mentions, or embedded links detected.</span>
                        )}
                      </div>

                      <div className="space-y-2 pt-2 border-t border-border">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                          <Clock className="w-3 h-3" /> Related Posts in Flick Cache ({localMatches.length})
                        </div>
                        {localMatches.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No correlated records found in your current FYOP cache yet.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {localMatches.map((m) => (
                              <div key={m.postId} className="rounded-xl border border-border bg-card p-2.5 text-xs space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-foreground truncate">@{m.authorHandle}</span>
                                  {m.fileExt && (
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-secondary text-snap">
                                      .{m.fileExt}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-muted-foreground line-clamp-2">{m.content || m.mediaHost || "Media flick"}</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedBranch === "web" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5" /> Open-Web &amp; Social Platform Sightings
                        </h4>
                        {checkedAt && (
                          <span className="text-[10px] font-mono text-muted-foreground">
                            Scanned {new Date(checkedAt).toLocaleTimeString()}
                          </span>
                        )}
                      </div>

                      {/* Detected platform distribution */}
                      {Object.keys(platformCounts).length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(platformCounts).map(([plat, count]) => {
                            const meta = PLATFORM_LABELS[plat] || PLATFORM_LABELS.web;
                            return (
                              <span
                                key={plat}
                                className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${meta.color}`}
                              >
                                {meta.label}: {count}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {webLoading && (
                        <div className="py-6 text-center space-y-2">
                          <Loader2 className="w-6 h-6 animate-spin text-snap mx-auto" />
                          <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                            <Search className="w-3.5 h-3.5" />
                            Crawling Google, Instagram, Facebook, X, TikTok &amp; news indexes…
                          </p>
                        </div>
                      )}

                      {!webLoading && webError && (
                        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-foreground">
                          {webError}
                        </div>
                      )}

                      {!webLoading && !webError && webText && (
                        <div className="rounded-xl bg-background/70 border border-border p-3.5 space-y-1">
                          {renderMarkdownLines(webText)}
                        </div>
                      )}

                      {!webLoading && sources.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                            Indexed Sightings ({sources.length})
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {sources.map((src) => {
                              const meta = PLATFORM_LABELS[src.platform] || PLATFORM_LABELS.web;
                              return (
                                <a
                                  key={src.url}
                                  href={src.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-xl border border-border bg-card hover:border-snap/50 p-2.5 flex items-start justify-between gap-2 transition"
                                >
                                  <div className="min-w-0 space-y-1">
                                    <span className={`inline-block text-[9px] font-bold px-1.5 py-0.5 rounded border ${meta.color}`}>
                                      {meta.label}
                                    </span>
                                    <p className="text-xs font-medium text-foreground truncate">
                                      {src.title || src.host || src.url}
                                    </p>
                                    {src.host && (
                                      <p className="text-[10px] font-mono text-muted-foreground truncate">{src.host}</p>
                                    )}
                                  </div>
                                  <ExternalLink className="w-3.5 h-3.5 text-muted-foreground shrink-0 mt-1" />
                                </a>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Direct Cross-Platform Search Launchpad */}
                      <div className="pt-2 border-t border-border space-y-2">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          Direct Cross-Platform Deep Search
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {externalLaunchers.map((item) => (
                            <a
                              key={item.label}
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-lg bg-secondary hover:bg-accent border border-border text-[11px] font-semibold text-foreground hover:text-snap inline-flex items-center gap-1 transition"
                            >
                              <span>{item.label}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-xl bg-background/70 border border-border px-3 py-2 min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-foreground font-medium truncate mt-0.5 ${mono ? "font-mono text-[11px]" : ""}`}>
        {value}
      </div>
    </div>
  );
}
