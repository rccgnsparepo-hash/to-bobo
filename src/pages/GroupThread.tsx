import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  Info,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Send,
  Trash2,
  UserMinus,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { tokenizeMessageLinks } from "@/lib/linkify";
import {
  addMembersToGroup,
  deleteGroupById,
  deleteGroupMessage,
  fetchGroupMemberProfiles,
  getGroupById,
  listGroupMessages,
  removeMemberFromGroup,
  sendGroupMessage,
  subscribeToGroupRealtime,
  updateGroupMeta,
  type GroupMemberProfile,
  type GroupMessageRecord,
  type GroupRecord,
} from "@/lib/groupsService";

const GROUP_EMOJIS = ["🔥", "💬", "🎉", "⚡", "🌍", "🎧", "🏆", "📸"];

function renderTextWithLinks(text: string, isOwn: boolean) {
  const tokens = tokenizeMessageLinks(text);
  return tokens.map((tok, i) =>
    tok.type === "link" ? (
      <a
        key={i}
        href={tok.href}
        target="_blank"
        rel="noopener noreferrer"
        className={`underline underline-offset-2 break-all ${
          isOwn ? "text-black/90 hover:text-black" : "text-snap hover:opacity-80"
        }`}
      >
        {tok.display}
      </a>
    ) : (
      <span key={i}>{tok.value}</span>
    ),
  );
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function GroupThread() {
  const { groupId } = useParams<{ groupId: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const [group, setGroup] = useState<GroupRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<GroupMemberProfile[]>([]);
  const [messages, setMessages] = useState<GroupMessageRecord[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  const [showInfo, setShowInfo] = useState(false);
  const [editName, setEditName] = useState("");
  const [editEmoji, setEditEmoji] = useState("🔥");
  const [savingMeta, setSavingMeta] = useState(false);

  const [showAddMembers, setShowAddMembers] = useState(false);
  const [addSearch, setAddSearch] = useState("");
  const [candidates, setCandidates] = useState<GroupMemberProfile[]>([]);
  const [selectedToAdd, setSelectedToAdd] = useState<Set<string>>(new Set());

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<any>(null);

  const membersById = useMemo(() => {
    const map = new Map<string, GroupMemberProfile>();
    for (const m of members) map.set(m.id, m);
    return map;
  }, [members]);

  useEffect(() => {
    if (!groupId) return;
    let alive = true;
    setLoading(true);

    const load = async () => {
      try {
        const grp = await getGroupById(groupId, user?.id);
        if (!alive) return;
        setGroup(grp);
        if (grp) {
          setEditName(grp.name);
          setEditEmoji(grp.avatarEmoji || "🔥");
          const [mems, msgs] = await Promise.all([
            fetchGroupMemberProfiles(grp.memberIds, grp.createdBy),
            listGroupMessages(grp),
          ]);
          if (!alive) return;
          setMembers(mems);
          setMessages(msgs);
        }
      } finally {
        if (alive) setLoading(false);
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, [groupId, user?.id]);

  // Realtime subscription
  useEffect(() => {
    if (!group) return;
    const ch = subscribeToGroupRealtime({
      group,
      onMessage: (msg) => {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      },
      onDelete: (id) => {
        setMessages((prev) => prev.filter((m) => m.id !== id));
      },
    });
    channelRef.current = ch;
    return () => {
      channelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [group]);

  // Scroll smoothly on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  // Load candidate profiles when opening Add Members
  useEffect(() => {
    if (!showAddMembers || !group) return;
    let alive = true;
    const load = async () => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("id, display_name, handle, avatar_url")
          .limit(80);
        if (!alive || !data) return;
        const existing = new Set(group.memberIds);
        setCandidates(
          (data as GroupMemberProfile[]).filter((p) => !existing.has(p.id)),
        );
      } catch {
        /* ignore */
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [showAddMembers, group]);

  const handleSend = async () => {
    if (!group || !user || !draft.trim() || sending) return;
    const text = draft.trim();
    setSending(true);
    setDraft("");
    try {
      const saved = await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || user.email?.split("@")[0] || "You",
        senderHandle: profile?.handle || undefined,
        senderAvatarUrl: profile?.avatar_url ?? null,
        content: text,
        broadcastChannel: channelRef.current,
      });
      setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
    } catch (err) {
      setDraft(text);
      toast.error(err instanceof Error ? err.message : "Could not send message.");
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!group) return;
    try {
      await deleteGroupMessage({
        group,
        messageId: msgId,
        broadcastChannel: channelRef.current,
      });
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      toast.success("Message removed");
    } catch {
      toast.error("Could not remove message.");
    }
  };

  const handleSaveMeta = async () => {
    if (!group || !editName.trim() || savingMeta) return;
    setSavingMeta(true);
    try {
      const updated = await updateGroupMeta(group, {
        name: editName.trim(),
        avatarEmoji: editEmoji,
      });
      setGroup(updated);
      window.dispatchEvent(new CustomEvent("flick:groups-changed"));
      toast.success("Group updated");
    } catch {
      toast.error("Could not update group.");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleAddSelected = async () => {
    if (!group || selectedToAdd.size === 0) return;
    try {
      const updated = await addMembersToGroup(group, Array.from(selectedToAdd));
      setGroup(updated);
      const nextProfiles = await fetchGroupMemberProfiles(updated.memberIds, updated.createdBy);
      setMembers(nextProfiles);
      setSelectedToAdd(new Set());
      setShowAddMembers(false);
      window.dispatchEvent(new CustomEvent("flick:groups-changed"));
      toast.success("Members added");
    } catch {
      toast.error("Could not add members.");
    }
  };

  const handleRemoveMember = async (memberId: string, name: string) => {
    if (!group) return;
    try {
      const updated = await removeMemberFromGroup(group, memberId);
      setGroup(updated);
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      window.dispatchEvent(new CustomEvent("flick:groups-changed"));
      toast.success(`Removed ${name}`);
    } catch {
      toast.error("Could not remove member.");
    }
  };

  const handleLeaveOrDelete = async () => {
    if (!group || !user) return;
    const isCreator = group.createdBy === user.id;
    try {
      if (isCreator) {
        await deleteGroupById(group);
        toast.success(`Deleted "${group.name}"`);
      } else {
        await removeMemberFromGroup(group, user.id);
        toast.success(`Left "${group.name}"`);
      }
      window.dispatchEvent(new CustomEvent("flick:groups-changed"));
      navigate("/messages", { replace: true });
    } catch {
      toast.error("Could not complete action.");
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background text-muted-foreground text-sm h-full">
        Opening group…
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-background p-6 text-center gap-3 h-full">
        <div className="w-12 h-12 rounded-2xl bg-secondary grid place-items-center text-muted-foreground">
          <Users className="w-6 h-6" />
        </div>
        <h2 className="text-base font-bold text-foreground">Group not found</h2>
        <p className="text-xs text-muted-foreground max-w-xs">
          This group may have been deleted or lives on another device before cloud sync is enabled.
        </p>
        <Link
          to="/messages"
          className="mt-1 px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold"
        >
          Back to Messages
        </Link>
      </div>
    );
  }

  const isAdmin = user?.id === group.createdBy;
  const filteredCandidates = candidates.filter((c) => {
    const q = addSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.display_name || "").toLowerCase().includes(q) ||
      (c.handle || "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col h-full min-h-0 bg-background">
      {/* Header */}
      <header className="shrink-0 flex items-center gap-3 px-3 py-2.5 border-b border-border bg-card/80 backdrop-blur-md">
        <button
          type="button"
          onClick={() => navigate("/messages")}
          className="p-1.5 rounded-full hover:bg-secondary text-foreground transition md:hidden cursor-pointer"
          aria-label="Back to messages"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setShowInfo(true)}
          className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="w-10 h-10 rounded-full bg-snap/15 border border-snap/30 grid place-items-center text-lg shrink-0">
            {group.avatarEmoji || "🔥"}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-bold text-foreground truncate">{group.name}</h2>
              {group.source === "cloud" ? (
                <Cloud className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-label="Cloud synced" />
              ) : (
                <Wifi className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label="Live + local" />
              )}
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              {group.memberIds.length} {group.memberIds.length === 1 ? "member" : "members"} · Tap for info
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setShowInfo(true)}
          className="p-2 rounded-full hover:bg-secondary text-foreground transition cursor-pointer"
          aria-label="Group info"
        >
          <Info className="w-5 h-5" />
        </button>
      </header>

      {/* Subtle sync architecture banner (clear, honest, unobtrusive) */}
      {group.source !== "cloud" && (
        <div className="shrink-0 px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-300">
          <span className="truncate">
            Live Realtime + saved on this device. Apply the group SQL migration for cloud history across offline phones.
          </span>
          <button
            type="button"
            onClick={() => setShowInfo(true)}
            className="font-bold underline shrink-0 cursor-pointer"
          >
            Info
          </button>
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-4 space-y-2.5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-12 px-4">
            <div className="w-14 h-14 rounded-3xl bg-snap/15 border border-snap/30 grid place-items-center text-2xl">
              {group.avatarEmoji || "🔥"}
            </div>
            <p className="text-sm font-bold text-foreground">{group.name}</p>
            <p className="text-xs text-muted-foreground max-w-xs">
              {group.memberIds.length} members in this group. Send the first message below or tap the group header to manage members.
            </p>
          </div>
        ) : (
          messages.map((m, idx) => {
            const isOwn = m.senderId === user?.id;
            const prev = messages[idx - 1];
            const showSender = !isOwn && (!prev || prev.senderId !== m.senderId);
            const senderProfile = membersById.get(m.senderId);
            const displayName = m.senderName || senderProfile?.display_name || "Member";
            const avatarUrl = m.senderAvatarUrl ?? senderProfile?.avatar_url ?? null;

            return (
              <div
                key={m.id}
                className={`flex items-end gap-2 group/msg ${isOwn ? "justify-end" : "justify-start"}`}
              >
                {!isOwn && (
                  <div className="w-7 shrink-0">
                    {showSender && (
                      <Link to={`/messages/${m.senderId}`} title={`Message ${displayName}`}>
                        <Avatar url={avatarUrl} name={displayName} size={28} />
                      </Link>
                    )}
                  </div>
                )}

                <div className={`max-w-[78%] flex flex-col ${isOwn ? "items-end" : "items-start"}`}>
                  {showSender && (
                    <span className="text-[11px] font-semibold text-muted-foreground ml-1 mb-0.5">
                      {displayName}
                    </span>
                  )}

                  <div className="flex items-center gap-1.5">
                    {isOwn && (
                      <div className="opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(m.content);
                            toast.success("Copied");
                          }}
                          className="p-1 rounded-full hover:bg-secondary text-muted-foreground cursor-pointer"
                          aria-label="Copy"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(m.id)}
                          className="p-1 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive cursor-pointer"
                          aria-label="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div
                      className={`px-3.5 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words shadow-sm ${
                        isOwn
                          ? "bg-snap text-snap-foreground rounded-br-sm"
                          : "bg-card border border-border text-foreground rounded-bl-sm"
                      }`}
                    >
                      {renderTextWithLinks(m.content, isOwn)}
                    </div>

                    {!isOwn && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(m.content);
                          toast.success("Copied");
                        }}
                        className="opacity-0 group-hover/msg:opacity-100 p-1 rounded-full hover:bg-secondary text-muted-foreground transition cursor-pointer"
                        aria-label="Copy"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <span className="text-[10px] text-muted-foreground mt-0.5 mx-1">
                    {formatTime(m.createdAt)}
                  </span>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 p-2.5 border-t border-border bg-card/80 backdrop-blur-md pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={`Message ${group.name}…`}
            className="flex-1 max-h-28 resize-none px-3.5 py-2.5 rounded-2xl bg-secondary/70 border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-snap/60"
          />
          <button
            type="button"
            disabled={!draft.trim() || sending}
            onClick={() => void handleSend()}
            className="w-10 h-10 rounded-full bg-snap text-snap-foreground grid place-items-center shrink-0 disabled:opacity-40 transition active:scale-95 cursor-pointer"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Group Info Portal */}
      {typeof document !== "undefined" &&
        showInfo &&
        createPortal(
          <div
            className="fixed inset-0 z-[10080] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
            onClick={() => setShowInfo(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col rounded-t-[26px] sm:rounded-[26px] bg-card border border-border text-foreground shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-border">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-snap" />
                  <h3 className="text-sm font-bold">Group info</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  className="p-1.5 rounded-full hover:bg-secondary transition cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Edit name & emoji */}
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {GROUP_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEditEmoji(em)}
                        className={`w-9 h-9 rounded-xl text-lg grid place-items-center shrink-0 transition cursor-pointer ${
                          editEmoji === em ? "bg-snap/25 ring-2 ring-snap" : "bg-secondary hover:bg-secondary/80"
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      maxLength={48}
                      className="flex-1 px-3 py-2 rounded-xl bg-secondary border border-border text-sm focus:outline-none focus:border-snap/60"
                    />
                    <button
                      type="button"
                      disabled={!editName.trim() || savingMeta}
                      onClick={() => void handleSaveMeta()}
                      className="px-3.5 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>

                {/* Storage status explanation */}
                <div className="rounded-2xl border border-border bg-secondary/40 p-3 text-xs text-muted-foreground leading-relaxed">
                  {group.source === "cloud" ? (
                    <div className="flex items-start gap-2">
                      <Cloud className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-foreground">Cloud synced:</strong> Group membership and messages are stored in Supabase and delivered live to every member across devices.
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <Wifi className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-foreground">Device + Live Realtime:</strong> Messages save on this device and broadcast live over Supabase Realtime. Run the included SQL migration (<code className="text-[11px]">20261230000000_flick_groups.sql</code>) in Supabase to enable cloud history for offline members.
                      </span>
                    </div>
                  )}
                </div>

                {/* Members header + Add button */}
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Members ({members.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAddMembers((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-snap/15 text-snap text-xs font-bold hover:bg-snap/25 transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showAddMembers ? "Cancel" : "Add"}</span>
                  </button>
                </div>

                {/* Add Members inline picker */}
                {showAddMembers && (
                  <div className="rounded-2xl border border-border bg-secondary/30 p-2.5 space-y-2">
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-background border border-border">
                      <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <input
                        value={addSearch}
                        onChange={(e) => setAddSearch(e.target.value)}
                        placeholder="Search Flick users…"
                        className="flex-1 bg-transparent text-xs focus:outline-none"
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {filteredCandidates.map((c) => {
                        const checked = selectedToAdd.has(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setSelectedToAdd((prev) => {
                                const next = new Set(prev);
                                if (next.has(c.id)) next.delete(c.id);
                                else next.add(c.id);
                                return next;
                              })
                            }
                            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition cursor-pointer ${
                              checked ? "bg-snap/15" : "hover:bg-secondary"
                            }`}
                          >
                            <Avatar url={c.avatar_url} name={c.display_name} size={28} />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold truncate">{c.display_name}</div>
                              <div className="text-[10px] text-muted-foreground truncate">@{c.handle}</div>
                            </div>
                            <span
                              className={`w-4 h-4 rounded-full grid place-items-center border ${
                                checked ? "bg-snap border-snap text-black" : "border-border"
                              }`}
                            >
                              {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                          </button>
                        );
                      })}
                      {filteredCandidates.length === 0 && (
                        <p className="text-[11px] text-muted-foreground text-center py-2">
                          No matching users to add.
                        </p>
                      )}
                    </div>
                    {selectedToAdd.size > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleAddSelected()}
                        className="w-full py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold cursor-pointer"
                      >
                        Add {selectedToAdd.size} {selectedToAdd.size === 1 ? "member" : "members"}
                      </button>
                    )}
                  </div>
                )}

                {/* Member list */}
                <div className="space-y-1">
                  {members.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl hover:bg-secondary/60 transition"
                    >
                      <Avatar url={m.avatar_url} name={m.display_name} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-semibold truncate">
                            {m.display_name}
                            {m.id === user?.id ? " (You)" : ""}
                          </span>
                          {m.role === "admin" && (
                            <span className="px-1.5 py-0.5 rounded bg-snap/15 text-snap text-[9px] font-bold uppercase">
                              Admin
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">@{m.handle}</div>
                      </div>

                      {m.id !== user?.id && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Link
                            to={`/messages/${m.id}`}
                            onClick={() => setShowInfo(false)}
                            className="p-1.5 rounded-full hover:bg-background text-muted-foreground hover:text-foreground transition"
                            title="Direct message"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </Link>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(m.id, m.display_name)}
                              className="p-1.5 rounded-full hover:bg-destructive/15 text-muted-foreground hover:text-destructive transition cursor-pointer"
                              title="Remove from group"
                            >
                              <UserMinus className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 border-t border-border pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={() => void handleLeaveOrDelete()}
                  className="w-full py-2.5 rounded-xl bg-destructive/15 hover:bg-destructive/25 text-destructive font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  {isAdmin ? <Trash2 className="w-4 h-4" /> : <LogOut className="w-4 h-4" />}
                  <span>{isAdmin ? "Delete group" : "Leave group"}</span>
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
