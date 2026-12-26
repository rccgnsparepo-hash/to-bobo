import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ShieldCheck, X, ExternalLink, Loader2, Search } from "lucide-react";
import { apiUrl } from "@/lib/apiBase";
import { saveFactCheckResult } from "@/lib/fyop/factCheckCache";

interface FoundSource {
  url: string;
  title?: string;
  host?: string;
  platform?: string;
  publishedAt?: string | null;
}

interface ActionLink {
  label: string;
  url: string;
}

interface PostFactCheckModalProps {
  open: boolean;
  onClose: () => void;
  postId?: string;
  content: string;
  authorHandle?: string;
  mediaUrl?: string | null;
}

function safeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function PostFactCheckModal({
  open,
  onClose,
  postId,
  content,
  authorHandle,
  mediaUrl,
}: PostFactCheckModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<FoundSource[]>([]);
  const [reverseLinks, setReverseLinks] = useState<ActionLink[]>([]);
  const [platformLinks, setPlatformLinks] = useState<ActionLink[]>([]);
  const [earliest, setEarliest] = useState<{ host: string; at: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setSources([]);
    setReverseLinks([]);
    setPlatformLinks([]);
    setEarliest(null);

    fetch(apiUrl("/api/osint/post-sightings"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        searchMode: mediaUrl ? "media" : "caption",
        content: mediaUrl ? "" : content,
        authorHandle,
        mediaUrl,
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        if (!res.ok || !data?.ok) {
          setError(data?.error || "Couldn’t check the web right now.");
          return;
        }
        const sourceList: FoundSource[] = Array.isArray(data.sources) ? data.sources : [];
        setSources(sourceList);
        setReverseLinks(Array.isArray(data.reverseImageLinks) ? data.reverseImageLinks : []);
        setPlatformLinks(Array.isArray(data.platformSearchLinks) ? data.platformSearchLinks : []);
        setEarliest(data.earliestObserved || null);
        if (postId) {
          saveFactCheckResult({
            postId,
            text: sourceList.length > 0 ? `Found ${sourceList.length} matching public web sources.` : "Checked public web indexes.",
            sourceCount: sourceList.length,
          });
        }
      })
      .catch(() => {
        if (alive) setError("Couldn’t reach web lookup right now.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [open, postId, content, authorHandle, mediaUrl]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[115] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[82dvh] bg-card border border-border rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-snap/15 text-snap grid place-items-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">Origin Check</h3>
                  <p className="text-[11px] text-muted-foreground">Free public web lookup · No AI key</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close origin check"
                className="w-8 h-8 rounded-full bg-secondary hover:bg-accent grid place-items-center text-muted-foreground hover:text-foreground transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {content && (
                <div className="rounded-xl bg-secondary/50 border border-border px-3.5 py-2.5 text-xs text-foreground line-clamp-3">
                  “{content}”
                </div>
              )}

              {loading && (
                <div className="py-10 text-center space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-snap mx-auto" />
                  <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5" /> Checking public pages &amp; archives…
                  </p>
                </div>
              )}

              {!loading && error && (
                <div className="rounded-2xl border border-border bg-secondary/50 p-4 text-xs text-muted-foreground">
                  {error}
                </div>
              )}

              {!loading && earliest && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <strong>Earliest seen:</strong> {new Date(earliest.at).toLocaleDateString()} on {earliest.host}. Earliest link found isn’t always the original creator.
                </div>
              )}

              {!loading && reverseLinks.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-foreground">Find this exact media online</p>
                  <div className="flex flex-wrap gap-1.5">
                    {reverseLinks.map((lnk) => {
                      const href = safeExternalUrl(lnk.url);
                      if (!href) return null;
                      return (
                        <a
                          key={lnk.label}
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl bg-snap/15 border border-snap/40 text-snap text-xs font-bold inline-flex items-center gap-1 hover:bg-snap hover:text-snap-foreground transition"
                        >
                          <span>{lnk.label}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {!loading && mediaUrl && reverseLinks.length === 0 && sources.length === 0 && !error && (
                <div className="rounded-2xl border border-dashed border-border bg-secondary/40 p-4 text-xs text-muted-foreground">
                  No embedded TikTok, Instagram, or Facebook IDs survived inside this file. Open the post’s <strong>Data Tree</strong> to grab video frames and match them visually on Google Lens or Yandex without exposing any Flick link.
                </div>
              )}

              {!loading && sources.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="text-xs font-bold text-muted-foreground">
                    Sources Found ({sources.length})
                  </p>
                  <div className="space-y-1.5">
                    {sources.map((src) => {
                      const href = safeExternalUrl(src.url);
                      if (!href) return null;
                      return (
                        <a
                          key={href}
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 hover:bg-secondary px-3 py-2 text-xs text-foreground hover:text-snap transition"
                        >
                          <div className="min-w-0">
                            <span className="truncate block font-medium">{src.title || href}</span>
                            {src.host && <span className="text-[10px] text-muted-foreground">{src.host}</span>}
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {!loading && platformLinks.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="text-xs font-bold text-muted-foreground">Check on social apps</p>
                  <div className="flex flex-wrap gap-1.5">
                    {platformLinks.map((lnk) => {
                      const href = safeExternalUrl(lnk.url);
                      if (!href) return null;
                      return (
                        <a
                          key={lnk.label}
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-lg bg-secondary border border-border text-[11px] font-semibold text-foreground hover:text-snap inline-flex items-center gap-1 transition"
                        >
                          <span>{lnk.label}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
