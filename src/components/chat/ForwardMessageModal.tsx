import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Forward, Search, Send, Users, X } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { listUserGroups, sendGroupMessage, type GroupRecord } from "@/lib/groupsService";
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

type SelectedTarget = { kind: "dm"; id: string } | { kind: "group"; group: GroupRecord };

export function ForwardMessageModal({
  message,
  onClose,
  onForwarded,
}: ForwardMessageModalProps) {
  const { user, profile } = useAuth();
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<RecipientRow[]>([]);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [selected, setSelected] = useState<Map<string, SelectedTarget>>(new Map());
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!message || !user) return;
    setQuery("");
    setSelected(new Map());
    let active = true;

    const load = async () => {
      try {
        const [{ data }, grpList] = await Promise.all([
          supabase
            .from("profiles")
            .select("id, display_name, handle, avatar_url")
            .neq("id", user.id)
            .limit(50),
          listUserGroups(user.id),
        ]);
        if (!active) return;
        if (data) setUsers(data as RecipientRow[]);
        setGroups(grpList);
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

  const q = query.trim().toLowerCase();
  const filteredGroups = groups.filter((g) => !q || g.name.toLowerCase().includes(q));
  const filteredUsers = users.filter((u) => {
    if (!q) return true;
    return (
      (u.display_name || "").toLowerCase().includes(q) ||
      (u.handle || "").toLowerCase().includes(q)
    );
  });

  const toggleDm = (id: string) => {
    const key = `dm:${id}`;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, { kind: "dm", id });
      return next;
    });
  };

  const toggleGroup = (group: GroupRecord) => {
    const key = `group:${group.id}`;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, { kind: "group", group });
      return next;
    });
  };

  const handleSend = async () => {
    if (!message || !user || selected.size === 0 || sending) return;
    setSending(true);
    let sentCount = 0;
    try {
      const validFwdId = /^[0-9a-f-]{36}$/i.test(message.id) ? message.id : null;
      for (const target of selected.values()) {
        if (target.kind === "dm") {
          const { error } = await supabase.from("messages").insert({
            sender_id: user.id,
            recipient_id: target.id,
            content: message.content || null,
            media_url: message.media_url || null,
            media_type: message.media_type || null,
            reply_snippet: "Forwarded",
          });
          if (!error) sentCount += 1;
        } else {
          try {
            const mediaType =
              message.media_type === "image" ||
              message.media_type === "video" ||
              message.media_type === "audio" ||
              message.media_type === "file"
                ? message.media_type
                : null;
            await sendGroupMessage({
              group: target.group,
              senderId: user.id,
              senderName: profile?.display_name || "Member",
              senderHandle: profile?.handle || undefined,
              senderAvatarUrl: profile?.avatar_url || null,
              content: message.content || null,
              existingMediaUrl: message.media_url || null,
              mediaType,
              replySnippet: "Forwarded",
              forwardedFromId: validFwdId,
            });
            sentCount += 1;
          } catch {
            /* continue remaining targets */
          }
        }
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
                  placeholder="Search people or groups…"
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder:text-zinc-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-2">
              {filteredGroups.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <Users className="w-3 h-3" />
                    Groups
                  </div>
                  {filteredGroups.map((g) => {
                    const isChecked = selected.has(`group:${g.id}`);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => toggleGroup(g)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition text-left ${
                          isChecked ? "bg-snap/15 border border-snap/40" : "hover:bg-white/[0.06] border border-transparent"
                        }`}
                      >
                        {g.avatarUrl ? (
                          <img src={g.avatarUrl} alt={g.name} className="w-[38px] h-[38px] rounded-full object-cover shrink-0" />
                        ) : (
                          <div className="w-[38px] h-[38px] rounded-full bg-white/10 grid place-items-center text-lg shrink-0">
                            {g.avatarEmoji || "🔥"}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold truncate">{g.name}</div>
                          <div className="text-xs text-zinc-400 truncate">
                            {g.memberIds.length} member{g.memberIds.length === 1 ? "" : "s"}
                          </div>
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
                  })}
                </div>
              )}

              <div className="space-y-0.5">
                {filteredGroups.length > 0 && filteredUsers.length > 0 && (
                  <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    People
                  </div>
                )}
                {filteredUsers.length === 0 && filteredGroups.length === 0 ? (
                  <p className="text-center text-xs text-zinc-400 py-8">No contacts or groups found.</p>
                ) : (
                  filteredUsers.map((u) => {
                    const isChecked = selected.has(`dm:${u.id}`);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => toggleDm(u.id)}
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
