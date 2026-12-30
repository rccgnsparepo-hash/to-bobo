import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Check, Info, Search, Users, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  createGroup,
  getCloudGroupsStatus,
  probeCloudGroupsSchema,
  type GroupRecord,
} from "@/lib/groupsService";
import { toast } from "sonner";

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (group: GroupRecord) => void;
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
  const [description, setDescription] = useState("");
  const [emoji, setEmoji] = useState("🔥");
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [members, setMembers] = useState<MemberCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [schemaStatus, setSchemaStatus] = useState(getCloudGroupsStatus());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !user) return;
    setName("");
    setDescription("");
    setEmoji("🔥");
    setAvatarFile(null);
    setAvatarPreview(null);
    setQuery("");
    setSelected(new Set());
    let alive = true;
    const load = async () => {
      try {
        const [{ data }, status] = await Promise.all([
          supabase
            .from("profiles")
            .select("id, display_name, handle, avatar_url")
            .neq("id", user.id)
            .limit(80),
          probeCloudGroupsSchema(),
        ]);
        if (!alive) return;
        if (data) setMembers(data as MemberCandidate[]);
        setSchemaStatus(status);
      } catch {
        /* ignore */
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [open, user]);

  useEffect(() => {
    return () => {
      if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    };
  }, [avatarPreview]);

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

  const handlePhotoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f || !f.type.startsWith("image/")) return;
    if (f.size > 8 * 1024 * 1024) {
      toast.error("Please choose an image under 8 MB.");
      return;
    }
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
    setAvatarFile(f);
    setAvatarPreview(URL.createObjectURL(f));
  };

  const handleCreate = async () => {
    if (!user || !name.trim() || creating) return;
    setCreating(true);
    try {
      const record = await createGroup({
        name: name.trim(),
        description: description.trim() || undefined,
        avatarEmoji: emoji,
        avatarFile,
        memberIds: Array.from(selected),
        creatorId: user.id,
      });
      onCreated?.(record);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create group";
      toast.error(msg);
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
            className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-[26px] sm:rounded-[26px] bg-[#111318] border border-white/10 text-white shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-snap" />
                <h3 className="text-sm font-bold">New group</h3>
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
              {schemaStatus === "migration_required" && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] text-amber-200 leading-snug">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
                  <span>
                    Group chat opens immediately on this device. Run the groups SQL migration in Supabase to enable multi-device cloud sync.
                  </span>
                </div>
              )}

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="relative w-14 h-14 rounded-2xl bg-white/[0.08] border border-white/15 hover:border-snap/60 grid place-items-center overflow-hidden shrink-0 transition"
                  title="Upload group photo"
                >
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="Group photo" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-2xl">{emoji}</span>
                  )}
                  <span className="absolute bottom-0.5 right-0.5 w-5 h-5 rounded-full bg-snap text-black grid place-items-center shadow">
                    <Camera className="w-3 h-3" />
                  </span>
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoPick}
                />

                <div className="flex-1 space-y-2 min-w-0">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={64}
                    placeholder="Group name"
                    className="w-full px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm focus:outline-none focus:border-snap/60 placeholder:text-zinc-500"
                  />
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    maxLength={200}
                    placeholder="Description (optional)"
                    className="w-full px-3.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.08] text-xs focus:outline-none focus:border-snap/50 placeholder:text-zinc-500"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {GROUP_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setEmoji(em);
                      if (avatarPreview) {
                        URL.revokeObjectURL(avatarPreview);
                        setAvatarPreview(null);
                      }
                      setAvatarFile(null);
                    }}
                    className={`w-8 h-8 rounded-lg text-base grid place-items-center shrink-0 transition ${
                      !avatarPreview && emoji === em
                        ? "bg-snap/25 ring-2 ring-snap"
                        : "bg-white/[0.06] hover:bg-white/[0.12]"
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.05] border border-white/10">
                <Search className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Search members${selected.size > 0 ? ` (${selected.size} selected)` : ""}…`}
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-zinc-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
              {filtered.length === 0 ? (
                <p className="text-center text-xs text-zinc-400 py-6">No matching members found.</p>
              ) : (
                filtered.map((m) => {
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
                })
              )}
            </div>

            <div className="p-3 border-t border-white/10 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                disabled={!name.trim() || creating}
                onClick={() => void handleCreate()}
                className="w-full py-2.5 rounded-xl bg-snap text-black font-bold text-sm disabled:opacity-40 transition active:scale-[0.99]"
              >
                {creating
                  ? "Creating group…"
                  : `Create & open chat${selected.size > 0 ? ` (${selected.size + 1})` : ""}`}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
