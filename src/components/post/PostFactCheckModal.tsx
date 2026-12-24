import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ShieldCheck, X, ExternalLink, Loader2, Search } from "lucide-react";

interface GroundedSource {
  url: string;
  title?: string;
}

interface PostFactCheckModalProps {
  open: boolean;
  onClose: () => void;
  content: string;
  authorHandle?: string;
  mediaUrl?: string | null;
}

function renderMarkdownLines(text: string) {
  return text.split("\n").map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-2" />;
    if (trimmed.startsWith("#")) {
      return (
        <h4 key={i} className="text-sm font-bold text-foreground mt-3 mb-1">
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
      ),
    );
    return (
      <p key={i} className={`text-sm text-muted-foreground leading-relaxed ${isBullet ? "pl-3 relative" : ""}`}>
        {isBullet && <span className="absolute left-0 text-snap">•</span>}
        {parts}
      </p>
    );
  });
}

export function PostFactCheckModal({
  open,
  onClose,
  content,
  authorHandle,
  mediaUrl,
}: PostFactCheckModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sources, setSources] = useState<GroundedSource[]>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setText("");
    setSources([]);

    fetch("/api/gemini/verify-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, authorHandle, mediaUrl }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        if (!res.ok) {
          setError(data?.error || "Could not verify this flick right now.");
          return;
        }
        setText(data.text || "");
        setSources(Array.isArray(data.sources) ? data.sources : []);
      })
      .catch(() => {
        if (alive) setError("Network issue while contacting live Google Search.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [open, content, authorHandle, mediaUrl]);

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
                  <h3 className="text-sm font-bold text-foreground">Verify & Origin Check</h3>
                  <p className="text-[11px] text-muted-foreground">Live Google Search grounding</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close fact check"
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
                    <Search className="w-3.5 h-3.5" /> Checking claims & earlier sources on Google…
                  </p>
                </div>
              )}

              {!loading && error && (
                <div className="rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-foreground">
                  {error}
                </div>
              )}

              {!loading && !error && text && (
                <div className="space-y-1">{renderMarkdownLines(text)}</div>
              )}

              {!loading && sources.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Sources ({sources.length})
                  </p>
                  <div className="space-y-1.5">
                    {sources.map((src) => (
                      <a
                        key={src.url}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-2 rounded-xl border border-border bg-secondary/40 hover:bg-secondary px-3 py-2 text-xs text-foreground hover:text-snap transition"
                      >
                        <span className="truncate font-medium">{src.title || src.url}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                      </a>
                    ))}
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
