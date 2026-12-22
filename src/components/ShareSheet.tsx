import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Search, X, Link2, MessageCircle, Copy, Check } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "./Avatar";
import { toast } from "sonner";
import { copyAppLink, getPostShareUrl, sanitizeShareUrl } from "@/lib/appLinks";
import { Skeleton } from "@/components/ui/skeleton";

type Profile = { id: string; handle: string; display_name: string; avatar_url: string | null };

export function ShareSheet({
  open,
  onClose,
  postId,
  postPreview,
  customUrl,
  shareLabel,
}: {
  open: boolean;
  onClose: () => void;
  postId: string;
  postPreview: string;
  customUrl?: string;
  shareLabel?: string;
}) {
  const { user } = useAuth();
  const [people, setPeople] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    let alive = true;
    setLoading(true);
    supabase
      .from("profiles")
      .select("id, handle, display_name, avatar_url")
      .neq("id", user.id)
      .limit(60)
      .then(({ data }) => {
        if (!alive) return;
        setPeople((data ?? []) as Profile[]);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, user]);

  const filtered = useMemo(
    () =>
      people.filter(
        (p) =>
          !q ||
          p.handle.toLowerCase().includes(q.toLowerCase()) ||
          p.display_name.toLowerCase().includes(q.toLowerCase())
      ),
    [people, q]
  );

  const link = customUrl
    ? sanitizeShareUrl(customUrl, postId ? `/post/${postId}` : "/")
    : getPostShareUrl(postId);

  const sendTo = async (peer: Profile) => {
    if (!user) return;
    setSent((s) => ({ ...s, [peer.id]: true }));
    await supabase.from("messages").insert({
      sender_id: user.id,
      recipient_id: peer.id,
      content: `${shareLabel || "Flick"}: ${postPreview.slice(0, 80)}\n${link}`,
    });
    toast.success(`Sent to @${peer.handle}`);
  };

  const copy = async () => {
    const ok = await copyAppLink(link, "Flick link copied");
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[200] bg-black/75 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4"
        >
          <motion.div
            onClick={(e) => e.stopPropagation()}
            initial={{ y: 80, opacity: 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            className="relative isolate w-full md:max-w-md bg-card border-t md:border border-border rounded-t-3xl md:rounded-3xl flex flex-col max-h-[80dvh] min-h-0 overflow-hidden shadow-2xl"
          >
            {/* Header & handle — never shrinks */}
            <div className="shrink-0">
              <div className="flex items-center justify-center pt-3 md:hidden">
                <div className="w-10 h-1 bg-border rounded-full" />
              </div>
              <div className="px-4 pt-3 pb-2 flex items-center justify-between">
                <h3 className="font-semibold text-foreground">Share</h3>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close share sheet"
                  className="w-8 h-8 rounded-full hover:bg-secondary grid place-items-center text-muted-foreground hover:text-foreground transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-4 pb-3">
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search people"
                    className="w-full bg-input rounded-full pl-9 pr-4 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>
            </div>

            {/* Scrollable people grid — nested inside a plain block scroller to prevent WebKit/WebView grid overflow */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3">
              <div className="grid grid-cols-3 gap-x-2 gap-y-4">
                {loading &&
                  Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex flex-col items-center gap-2">
                      <Skeleton className="w-16 h-16 rounded-full" />
                      <Skeleton className="h-2.5 w-14 rounded-md" />
                    </div>
                  ))}

                {!loading &&
                  filtered.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => sendTo(p)}
                      className="flex flex-col items-center gap-1.5 group min-w-0"
                    >
                      <div className="relative shrink-0">
                        <Avatar url={p.avatar_url} name={p.display_name} size={60} />
                        {sent[p.id] && (
                          <span className="absolute inset-0 grid place-items-center bg-emerald-500/85 rounded-full text-white">
                            <Check className="w-6 h-6" />
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-medium text-foreground truncate max-w-[82px]">
                        {p.display_name}
                      </span>
                    </button>
                  ))}

                {!loading && filtered.length === 0 && (
                  <p className="col-span-3 text-center text-muted-foreground text-sm py-8">
                    No one found.
                  </p>
                )}
              </div>
            </div>

            {/* Footer action bar — solid surface, never shrinks or gets overlapped */}
            <div className="relative z-10 shrink-0 bg-card border-t border-border px-3 pt-3 pb-[max(0.9rem,env(safe-area-inset-bottom))] flex items-center justify-around sm:justify-start gap-2 overflow-x-auto no-scrollbar">
              <ShareAction
                onClick={copy}
                label={copied ? "Copied" : "Copy link"}
                icon={copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
                tint="bg-secondary text-foreground"
              />
              <ShareAction
                onClick={copy}
                label="Link"
                icon={<Link2 className="w-5 h-5" />}
                tint="bg-secondary text-foreground"
              />
              <ShareAction
                onClick={() => {
                  window.open(`https://wa.me/?text=${encodeURIComponent(link)}`, "_blank", "noopener,noreferrer");
                }}
                label="WhatsApp"
                icon={<MessageCircle className="w-5 h-5" />}
                tint="bg-emerald-500 text-white"
              />
              <ShareAction
                onClick={() => {
                  window.open(
                    `https://twitter.com/intent/tweet?text=${encodeURIComponent(postPreview)}&url=${encodeURIComponent(link)}`,
                    "_blank",
                    "noopener,noreferrer"
                  );
                }}
                label="X"
                icon={<span className="font-bold text-base">𝕏</span>}
                tint="bg-foreground text-background"
              />
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

function ShareAction({
  icon,
  label,
  onClick,
  tint,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  tint: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-1.5 shrink-0 px-2 hover:opacity-90 active:scale-95 transition"
    >
      <span className={`w-12 h-12 rounded-full grid place-items-center ${tint}`}>{icon}</span>
      <span className="text-[11px] font-medium text-muted-foreground whitespace-nowrap">
        {label}
      </span>
    </button>
  );
}