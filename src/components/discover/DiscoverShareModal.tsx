import { useEffect, useState } from "react";
import { Check, Copy, Loader2, Send, Share2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { listUserGroups, sendGroupMessage, type GroupRecord } from "@/lib/groupsService";
import type { DiscoverVideoItem } from "@/lib/discover/types";
import { encodeDiscoverShareMessage } from "@/lib/discover/discoverShare";
import { recordVideoShare } from "@/lib/discover/recommendationEngine";

interface ShareModalProps {
  item: DiscoverVideoItem | null;
  onClose: () => void;
}

export function DiscoverShareModal({ item, onClose }: ShareModalProps) {
  const { user, profile } = useAuth();
  const [friends, setFriends] = useState<Array<{ id: string; display_name: string; handle: string; avatar_url: string | null }>>([]);
  const [groups, setGroups] = useState<GroupRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [sentMap, setSentMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!item || !user) return;
    setLoading(true);
    let active = true;

    Promise.all([
      supabase
        .from("profiles")
        .select("id, display_name, handle, avatar_url")
        .neq("id", user.id)
        .limit(25),
      listUserGroups(user.id).catch(() => [] as GroupRecord[]),
    ]).then(([profRes, grpRes]) => {
      if (!active) return;
      setFriends(
        ((profRes.data || []) as Array<{ id: string; display_name: string; handle: string; avatar_url: string | null }>),
      );
      setGroups(grpRes || []);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [item, user]);

  if (!item) return null;

  const encodedMessage = encodeDiscoverShareMessage(item);

  const handleShareToDm = async (recipientId: string, name: string) => {
    if (!user) return;
    setSendingTo(`dm:${recipientId}`);
    try {
      const { data: inserted, error } = await supabase
        .from("messages")
        .insert({
          sender_id: user.id,
          recipient_id: recipientId,
          content: encodedMessage,
          media_type: "none",
        })
        .select()
        .single();

      if (error) throw error;

      // Broadcast real-time signal
      try {
        const ch = supabase.channel(`flick-user-stream-${recipientId}`);
        await ch.send({
          type: "broadcast",
          event: "new-message",
          payload: {
            ...inserted,
            senderName: profile?.display_name || "Flick User",
            senderAvatar: profile?.avatar_url || null,
          },
        });
      } catch {}

      recordVideoShare(item.videoId, item.category, item.creator.id);
      setSentMap((prev) => ({ ...prev, [`dm:${recipientId}`]: true }));
      toast.success(`Shared "${item.title.slice(0, 30)}…" with ${name}`);
    } catch {
      toast.error("Could not send video. Please try again.");
    } finally {
      setSendingTo(null);
    }
  };

  const handleShareToGroup = async (group: GroupRecord) => {
    if (!user) return;
    setSendingTo(`group:${group.id}`);
    try {
      await sendGroupMessage({
        group,
        senderId: user.id,
        senderName: profile?.display_name || "Flick User",
        senderHandle: profile?.handle || undefined,
        senderAvatarUrl: profile?.avatar_url || null,
        content: encodedMessage,
      });

      recordVideoShare(item.videoId, item.category, item.creator.id);
      setSentMap((prev) => ({ ...prev, [`group:${group.id}`]: true }));
      toast.success(`Shared to "${group.name}"`);
    } catch {
      toast.error("Could not send to group. Please try again.");
    } finally {
      setSendingTo(null);
    }
  };

  const handleCopyLink = () => {
    const url = item.externalUrl || `https://www.youtube.com/watch?v=${item.videoId}`;
    navigator.clipboard?.writeText(url);
    toast.success("Video link copied to clipboard");
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in">
      <div className="relative w-full max-w-md rounded-3xl bg-card border border-border shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border/60">
          <div className="flex items-center gap-2">
            <Share2 className="w-5 h-5 text-snap" />
            <h3 className="text-base font-bold text-foreground">Share to Flick Chats</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Video Preview Card */}
        <div className="p-3 bg-secondary/30 border-b border-border/40 flex items-center gap-3">
          <img
            src={item.posterLargeUrl || item.posterUrl}
            alt={item.title}
            className="w-16 h-12 rounded-xl object-cover shrink-0 ring-1 ring-border"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-foreground truncate">{item.title}</div>
            <div className="text-[11px] text-muted-foreground truncate">
              {item.creator.name} · {item.category} · {item.sourceLabel}
            </div>
          </div>
          <button
            type="button"
            onClick={handleCopyLink}
            className="px-2.5 py-1.5 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-foreground text-xs font-semibold flex items-center gap-1 shrink-0 transition"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy</span>
          </button>
        </div>

        {/* Recipients List */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1 no-scrollbar">
          {loading ? (
            <div className="py-8 flex items-center justify-center text-muted-foreground gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-snap" />
              <span className="text-xs font-semibold">Loading chats & contacts…</span>
            </div>
          ) : (
            <>
              {/* Groups */}
              {groups.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 px-1">
                    <Users className="w-3.5 h-3.5 text-snap" />
                    <span>Groups</span>
                  </div>
                  <div className="space-y-1">
                    {groups.map((g) => {
                      const key = `group:${g.id}`;
                      const isSent = Boolean(sentMap[key]);
                      const isSending = sendingTo === key;

                      return (
                        <div
                          key={g.id}
                          className="flex items-center justify-between p-2.5 rounded-2xl hover:bg-secondary/60 transition"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-full bg-secondary border border-border flex items-center justify-center font-bold text-xs text-foreground shrink-0">
                              {g.name[0]?.toUpperCase() || "G"}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-foreground truncate">{g.name}</div>
                              <div className="text-[10px] text-muted-foreground">Group chat</div>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isSent || isSending}
                            onClick={() => handleShareToGroup(g)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 transition ${
                              isSent
                                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                : "bg-snap text-snap-foreground hover:brightness-105 shadow-sm"
                            }`}
                          >
                            {isSending ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : isSent ? (
                              <>
                                <Check className="w-3 h-3 stroke-[2.5]" /> Sent
                              </>
                            ) : (
                              <>
                                <Send className="w-3 h-3" /> Send
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Direct Messages */}
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                  Friends &amp; Contacts
                </div>
                <div className="space-y-1">
                  {friends.map((f) => {
                    const key = `dm:${f.id}`;
                    const isSent = Boolean(sentMap[key]);
                    const isSending = sendingTo === key;

                    return (
                      <div
                        key={f.id}
                        className="flex items-center justify-between p-2.5 rounded-2xl hover:bg-secondary/60 transition"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {f.avatar_url ? (
                            <img
                              src={f.avatar_url}
                              alt={f.display_name}
                              className="w-9 h-9 rounded-full object-cover ring-1 ring-border shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-secondary ring-1 ring-border shrink-0 grid place-items-center text-xs font-bold text-foreground">
                              {(f.display_name || f.handle || "U")[0]?.toUpperCase() || "U"}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-foreground truncate">
                              {f.display_name}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              @{f.handle}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isSent || isSending}
                          onClick={() => handleShareToDm(f.id, f.display_name)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 transition ${
                            isSent
                              ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                              : "bg-snap text-snap-foreground hover:brightness-105 shadow-sm"
                          }`}
                        >
                          {isSending ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : isSent ? (
                            <>
                              <Check className="w-3 h-3 stroke-[2.5]" /> Sent
                            </>
                          ) : (
                            <>
                              <Send className="w-3 h-3" /> Send
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
