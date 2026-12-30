import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Search, Users, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { saveLocalGroup, type LocalGroupRecord } from "@/lib/localDb";
import { toast } from "sonner";

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (group: LocalGroupRecord) => void;
}

interface MemberCandidate {
  id: string;
  display_name: string;
  handle: string;
  avatar_url: string | null;
}

const GROUP_EMOJIS = ["🔥", "💬", "🎉", "⚡", "🌍", "🎧", "🏆", "📸"];

export function CreateGroupModal({ open, onClose, onCreated }: CreateGroupModalProps) {
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🔥");
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState<MemberCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open || !user) return;
    setName("");
    setQuery("");
    setSelected(new Set());
    let alive = true;
    const load = async () => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url")
          .neq("id", user.id)
          .limit(60);
        if (alive && data) setMembers(data as MemberCandidate[]);
      } catch {
        /* ignore */
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [open, user]);

  if (typeof document === "undefined") return null;

  const filtered = members.filter((m) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      (m.display_name || "").toLowerCase().includes(q) ||
      (m.handle || "").toLowerCase().includes(q)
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

  const handleCreate = async () => {
    if (!user || !name.trim() || creating) return;
    setCreating(true);
    try {
      const record: LocalGroupRecord = {
        id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim().slice(0, 48),
        avatarEmoji: emoji,
        memberIds: [user.id, ...Array.from(selected)],
        createdBy: user.id,
        createdAt: new Date().toISOString(),
      };
      await saveLocalGroup(record);
      toast.success(`Group "${record.name}" created`);
      onCreated?.(record);
      onClose();
    } catch {
      toast.error("Could not create group");
    } finally {
      setCreating(false);
    }
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[10080] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 36 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 36 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md max-h-[85dvh] flex flex-col rounded-t-[26px] sm:rounded-[26px] bg-[#111318] border border-white/10 text-white shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-snap" />
                <h3 className="text-sm font-bold">Create group</h3>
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

            <div className="p-4 space-y-3 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {GROUP_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setEmoji(em)}
                    className={`w-9 h-9 rounded-xl text-lg grid place-items-center shrink-0 transition ${
                      emoji === em
                        ? "bg-snap/25 ring-2 ring-snap"
                        : "bg-white/[0.06] hover:bg-white/[0.12]"
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={48}
                placeholder="Group name (e.g. Squad, Weekend Crew)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/[0.06] border border-white/10 text-sm focus:outline-none focus:border-snap/60 placeholder:text-zinc-500"
              />
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Add members…"
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-zinc-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
              {filtered.map((m) => {
                const checked = selected.has(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => toggle(m.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition text-left ${
                      checked ? "bg-snap/15 border border-snap/40" : "hover:bg-white/[0.06] border border-transparent"
                    }`}
                  >
                    <Avatar url={m.avatar_url} name={m.display_name} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold truncate">{m.display_name}</div>
                      <div className="text-xs text-zinc-400 truncate">@{m.handle}</div>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full grid place-items-center shrink-0 border ${
                        checked ? "bg-snap border-snap text-black" : "border-white/25"
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="p-3 border-t border-white/10 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={!name.trim() || creating}
                onClick={() => void handleCreate()}
                className="w-full py-2.5 rounded-xl bg-snap text-black font-bold text-sm disabled:opacity-40 transition active:scale-[0.99]"
              >
                {creating
                  ? "Creating…"
                  : `Create group${selected.size > 0 ? ` (${selected.size + 1})` : ""}`}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
