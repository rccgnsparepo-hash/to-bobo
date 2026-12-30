import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Forward, Search, Send, X, Check } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";

export interface ForwardTargetMessage {
  id: string;
  content: string | null;
  media_url?: string | null;
  media_type?: string | null;
}

interface ForwardMessageModalProps {
  message: ForwardTargetMessage | null;
  onClose: () => void;
  onForwarded?: (count: number) => void;
}

interface RecipientRow {
  id: string;
  display_name: string;
  handle: string;
  avatar_url: string | null;
}

export function ForwardMessageModal({
  message,
  onClose,
  onForwarded,
}: ForwardMessageModalProps) {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<RecipientRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!message || !user) return;
    setQuery("");
    setSelected(new Set());
    let active = true;

    const load = async () => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url")
          .neq("id", user.id)
          .limit(50);
        if (active && data) {
          setUsers(data as RecipientRow[]);
        }
      } catch {
        /* ignore */
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [message, user]);

  if (typeof document === "undefined") return null;

  const filtered = users.filter((u) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      (u.display_name || "").toLowerCase().includes(q) ||
      (u.handle || "").toLowerCase().includes(q)
    );
  });

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = async () => {
    if (!message || !user || selected.size === 0 || sending) return;
    setSending(true);
    let sentCount = 0;
    try {
      const targets = Array.from(selected);
      for (const recipientId of targets) {
        const { error } = await supabase.from("messages").insert({
          sender_id: user.id,
          recipient_id: recipientId,
          content: message.content || null,
          media_url: message.media_url || null,
          media_type: message.media_type || null,
          reply_snippet: "Forwarded",
        });
        if (!error) sentCount += 1;
      }
      if (sentCount > 0) {
        toast.success(
          sentCount === 1
            ? "Message forwarded"
            : `Forwarded to ${sentCount} chats`,
        );
        onForwarded?.(sentCount);
        onClose();
      } else {
        toast.error("Could not forward message");
      }
    } catch {
      toast.error("Could not forward message");
    } finally {
      setSending(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {message && (
        <div
          className="fixed inset-0 z-[10080] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 36 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 36 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[80dvh] flex flex-col rounded-t-[26px] sm:rounded-[26px] bg-[#111318] border border-white/10 text-white shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Forward className="w-4 h-4 text-snap" />
                <h3 className="text-sm font-bold">Forward message</h3>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-full hover:bg-white/10 transition"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search people to forward to…"
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-zinc-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
              {filtered.length === 0 ? (
                <p className="text-center text-xs text-zinc-400 py-8">No contacts found.</p>
              ) : (
                filtered.map((u) => {
                  const isChecked = selected.has(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggle(u.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition text-left ${
                        isChecked ? "bg-snap/15 border border-snap/40" : "hover:bg-white/[0.06] border border-transparent"
                      }`}
                    >
                      <Avatar url={u.avatar_url} name={u.display_name} size={38} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold truncate">{u.display_name}</div>
                        <div className="text-xs text-zinc-400 truncate">@{u.handle}</div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full grid place-items-center shrink-0 border ${
                          isChecked ? "bg-snap border-snap text-black" : "border-white/25"
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="p-3 border-t border-white/10 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={selected.size === 0 || sending}
                onClick={() => void handleSend()}
                className="w-full py-2.5 rounded-xl bg-snap text-black font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-40 transition active:scale-[0.99]"
              >
                <Send className="w-4 h-4" />
                <span>
                  {sending
                    ? "Forwarding…"
                    : selected.size === 0
                      ? "Select recipients"
                      : `Forward to ${selected.size}`}
                </span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
