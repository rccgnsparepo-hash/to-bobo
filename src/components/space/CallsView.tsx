import { useState, useEffect, useCallback } from "react";
import {
  Phone,
  Video,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Search,
  Users,
  Clock,
  MessageCircle,
  User,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { triggerMediumHaptic } from "@/lib/haptics";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "@/components/Avatar";
import { type CallType } from "@/lib/callService";
import { callSessionManager } from "@/lib/callSessionManager";
import { ListRowSkeleton } from "@/components/ui/flick-skeletons";

interface PeerProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

interface CallHistoryEntry {
  id: string;
  peerId: string | null;
  peer: PeerProfile | null;
  callType: CallType;
  status: "missed" | "declined" | "ended";
  direction: "incoming" | "outgoing";
  durationSec: number;
  createdAt: string;
  unread: boolean;
}

function formatDurationShort(sec: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

type CallFilter = "all" | "missed" | "incoming" | "outgoing" | "audio" | "video";

const CALL_FILTERS: Array<{ id: CallFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "missed", label: "Missed" },
  { id: "incoming", label: "Incoming" },
  { id: "outgoing", label: "Outgoing" },
  { id: "audio", label: "Voice" },
  { id: "video", label: "Video" },
];

export function CallsView({ compact = false }: { compact?: boolean } = {}) {
  const { user, profile } = useAuth();
  const [contacts, setContacts] = useState<PeerProfile[]>([]);
  const [callHistory, setCallHistory] = useState<CallHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CallFilter>("all");
  const [selectedCall, setSelectedCall] = useState<CallHistoryEntry | null>(null);

  const loadCallHistory = useCallback(async () => {
    if (!user) return;
    setLoadingHistory(true);
    try {
      const { data } = await supabase
        .from("notifications")
        .select("id, actor_id, data, read_at, created_at")
        .eq("user_id", user.id)
        .eq("kind", "call")
        .order("created_at", { ascending: false })
        .limit(40);

      const rows = (data ?? []) as Array<{
        id: string;
        actor_id: string | null;
        data: Record<string, unknown> | null;
        read_at: string | null;
        created_at: string;
      }>;

      const peerIds = Array.from(
        new Set(
          rows
            .map((r) => (typeof r.data?.peer_id === "string" ? r.data.peer_id : r.actor_id))
            .filter((id): id is string => Boolean(id))
        )
      );

      const profileMap = new Map<string, PeerProfile>();
      if (peerIds.length > 0) {
        const { data: profs } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .in("id", peerIds);
        for (const p of (profs ?? []) as PeerProfile[]) {
          profileMap.set(p.id, p);
        }
      }

      const entries: CallHistoryEntry[] = rows.map((r) => {
        const d = r.data || {};
        const peerId = typeof d.peer_id === "string" ? d.peer_id : r.actor_id;
        const callType: CallType = d.call_type === "video" ? "video" : "audio";
        const rawStatus = d.status;
        const status: CallHistoryEntry["status"] =
          rawStatus === "missed" ? "missed" : rawStatus === "declined" ? "declined" : "ended";
        const direction: CallHistoryEntry["direction"] =
          d.direction === "outgoing" ? "outgoing" : "incoming";
        const durationSec = typeof d.duration_sec === "number" ? d.duration_sec : 0;

        return {
          id: r.id,
          peerId,
          peer: peerId ? profileMap.get(peerId) ?? null : null,
          callType,
          status,
          direction,
          durationSec,
          createdAt: r.created_at,
          unread: !r.read_at && status === "missed",
        };
      });

      setCallHistory(entries);
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const loadPeers = async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .neq("id", user.id)
        .limit(30);
      if (data) setContacts(data as PeerProfile[]);
    };
    void loadPeers();
    void loadCallHistory();

    const ch = supabase
      .channel(`call-history-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new as { kind?: string };
          if (row?.kind === "call") {
            void loadCallHistory();
          }
        }
      )
      .subscribe();

    const onHistoryUpdated = () => void loadCallHistory();
    window.addEventListener("flick:call-history-updated", onHistoryUpdated);
    return () => {
      window.removeEventListener("flick:call-history-updated", onHistoryUpdated);
      void supabase.removeChannel(ch);
    };
  }, [user, loadCallHistory]);

  const handleStartCall = async (peer: PeerProfile, type: CallType) => {
    if (!user) return;
    void triggerMediumHaptic();
    await callSessionManager.startOutgoingCall(
      {
        id: user.id,
        display_name: profile?.display_name || "User",
        handle: profile?.handle || "user",
        avatar_url: profile?.avatar_url,
      },
      {
        id: peer.id,
        display_name: peer.display_name,
        handle: peer.handle,
        avatar_url: peer.avatar_url,
      },
      type,
    );
  };

  const filteredContacts = contacts.filter(
    (c) =>
      c.display_name.toLowerCase().includes(search.toLowerCase()) ||
      c.handle.toLowerCase().includes(search.toLowerCase())
  );

  const filteredHistory = callHistory.filter((call) => {
    const q = search.trim().toLowerCase();
    if (q) {
      const matchesName = (call.peer?.display_name || "").toLowerCase().includes(q);
      const matchesHandle = (call.peer?.handle || "").toLowerCase().includes(q);
      if (!matchesName && !matchesHandle) return false;
    }
    if (filter === "missed") return call.status === "missed";
    if (filter === "incoming") return call.direction === "incoming";
    if (filter === "outgoing") return call.direction === "outgoing";
    if (filter === "audio") return call.callType === "audio";
    if (filter === "video") return call.callType === "video";
    return true;
  });

  const renderFilterChips = () => (
    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
      {CALL_FILTERS.map((f) => {
        const active = filter === f.id;
        return (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap transition border ${
              active
                ? "bg-snap text-snap-foreground border-snap"
                : "bg-secondary/60 text-muted-foreground hover:text-foreground border-border/60"
            }`}
          >
            {f.label}
          </button>
        );
      })}
    </div>
  );

  const renderDetailsModal = () =>
    selectedCall ? (
      <div
        className="fixed inset-0 z-[9990] bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
        onClick={() => setSelectedCall(null)}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-sm rounded-3xl bg-card border border-border shadow-2xl p-5 space-y-4 text-foreground"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar
                url={selectedCall.peer?.avatar_url}
                name={selectedCall.peer?.display_name || "Peer"}
                size={48}
              />
              <div className="min-w-0">
                <div className="font-bold text-base truncate">
                  {selectedCall.peer?.display_name || "Flick User"}
                </div>
                {selectedCall.peer?.handle && (
                  <div className="text-xs text-muted-foreground truncate">
                    @{selectedCall.peer.handle}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCall(null)}
              className="w-8 h-8 rounded-full bg-secondary hover:bg-secondary/80 grid place-items-center shrink-0"
              aria-label="Close details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="rounded-2xl bg-secondary/40 border border-border/60 p-3.5 text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Type</span>
              <span className="font-bold capitalize">{selectedCall.callType} call</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Direction</span>
              <span className="font-bold capitalize">{selectedCall.direction}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Status</span>
              <span
                className={`font-bold capitalize ${
                  selectedCall.status === "missed" ? "text-rose-500" : ""
                }`}
              >
                {selectedCall.status}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Duration</span>
              <span className="font-bold">
                {formatDurationShort(selectedCall.durationSec) || "Not connected"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Time</span>
              <span className="font-medium">
                {new Date(selectedCall.createdAt).toLocaleString()}
              </span>
            </div>
          </div>

          {selectedCall.peer && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const p = selectedCall.peer!;
                  setSelectedCall(null);
                  void handleStartCall(p, "audio");
                }}
                className="py-2.5 px-3 rounded-2xl bg-secondary hover:bg-snap hover:text-snap-foreground text-xs font-bold flex items-center justify-center gap-1.5 transition"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Voice Call</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const p = selectedCall.peer!;
                  setSelectedCall(null);
                  void handleStartCall(p, "video");
                }}
                className="py-2.5 px-3 rounded-2xl bg-snap text-snap-foreground text-xs font-bold flex items-center justify-center gap-1.5 hover:opacity-90 transition"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Video Call</span>
              </button>
              <Link
                to={`/messages/${selectedCall.peer.id}`}
                onClick={() => setSelectedCall(null)}
                className="py-2.5 px-3 rounded-2xl bg-secondary/70 hover:bg-secondary text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>Message</span>
              </Link>
              <Link
                to={`/u/${selectedCall.peer.handle.replace(/^@+/, "")}`}
                onClick={() => setSelectedCall(null)}
                className="py-2.5 px-3 rounded-2xl bg-secondary/70 hover:bg-secondary text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <User className="w-3.5 h-3.5" />
                <span>Profile</span>
              </Link>
            </div>
          )}
        </div>
      </div>
    ) : null;

  if (compact) {
    return (
      <div className="flex flex-col w-full px-3 py-3 space-y-4">
        {/* Compact search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search calls or contacts…"
            className="w-full bg-secondary/80 border border-border rounded-full pl-8 pr-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          />
        </div>

        {/* Recent Calls */}
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Clock className="w-3 h-3 text-snap" />
              <span>Recent Calls</span>
            </h3>
            <span className="text-[10px] text-muted-foreground font-mono">
              {filteredHistory.length}
            </span>
          </div>

          {renderFilterChips()}

          {loadingHistory ? (
            <ListRowSkeleton count={4} />
          ) : filteredHistory.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground space-y-1.5 bg-secondary/20 rounded-2xl border border-border/50">
              <PhoneOutgoing className="w-6 h-6 mx-auto text-muted-foreground/40" />
              <p>{filter === "all" ? "No recent calls yet." : `No ${filter} calls.`}</p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredHistory.map((call) => {
                  const isMissed = call.status === "missed";
                  const DirIcon = isMissed
                    ? PhoneMissed
                    : call.direction === "outgoing"
                      ? PhoneOutgoing
                      : PhoneIncoming;
                  const dur = formatDurationShort(call.durationSec);

                  return (
                    <div
                      key={call.id}
                      onClick={() => setSelectedCall(call)}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-2xl border text-xs transition cursor-pointer ${
                        call.unread
                          ? "bg-rose-500/10 border-rose-500/30"
                          : "bg-secondary/30 hover:bg-secondary/60 border-border/50"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          url={call.peer?.avatar_url}
                          name={call.peer?.display_name || "Peer"}
                          size={38}
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-foreground truncate flex items-center gap-1">
                            <DirIcon
                              className={`w-3 h-3 shrink-0 ${
                                isMissed ? "text-rose-500" : "text-snap"
                              }`}
                            />
                            <span className={`truncate ${isMissed ? "text-rose-500" : ""}`}>
                              {call.peer?.display_name || "Flick User"}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5 truncate">
                            <span className="capitalize">{call.callType}</span>
                            <span>·</span>
                            <span className={isMissed ? "text-rose-500 font-semibold" : ""}>
                              {isMissed
                                ? "Missed"
                                : call.status === "declined"
                                  ? "Declined"
                                  : dur || "Ended"}
                            </span>
                            <span>·</span>
                            <span className="truncate">
                              {new Date(call.createdAt).toLocaleString([], {
                                dateStyle: "short",
                                timeStyle: "short",
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      {call.peer && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center gap-1 shrink-0"
                        >
                          <Link
                            to={`/messages/${call.peer.id}`}
                            className="p-1.5 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground transition"
                            title={`Open chat with ${call.peer.display_name}`}
                            aria-label={`Open chat with ${call.peer.display_name}`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => void handleStartCall(call.peer!, call.callType)}
                            className="p-1.5 rounded-xl bg-secondary hover:bg-snap hover:text-snap-foreground text-foreground transition"
                            title={`Call ${call.peer.display_name} back`}
                            aria-label={`Call ${call.peer.display_name} back`}
                          >
                            {call.callType === "video" ? (
                              <Video className="w-3.5 h-3.5" />
                            ) : (
                              <Phone className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        {/* Start a Call */}
        <div className="space-y-2 pt-2 border-t border-border/50">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Users className="w-3 h-3 text-snap" />
              <span>Contacts</span>
            </h3>
            <span className="text-[10px] text-muted-foreground font-mono">
              {filteredContacts.length}
            </span>
          </div>

          <div className="space-y-1.5">
            {filteredContacts.map((contact) => (
              <div
                key={contact.id}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-2xl bg-secondary/25 hover:bg-secondary/60 border border-border/40 transition"
              >
                <Link to={`/messages/${contact.id}`} className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Avatar url={contact.avatar_url} name={contact.display_name} size={36} />
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-foreground truncate">
                      {contact.display_name}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      @{contact.handle}
                    </div>
                  </div>
                </Link>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleStartCall(contact, "audio")}
                    className="p-1.5 rounded-xl bg-secondary hover:bg-snap/15 hover:text-snap text-foreground transition active:scale-95"
                    title="Audio Call"
                  >
                    <Phone className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartCall(contact, "video")}
                    className="p-1.5 rounded-xl bg-snap text-snap-foreground shadow-sm hover:brightness-105 transition active:scale-95"
                    title="Video Call"
                  >
                    <Video className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
        {renderDetailsModal()}
      </div>
    );
  }

  return (
    <div className="flex-1 w-full h-full overflow-y-auto no-scrollbar p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-emerald-950/70 via-zinc-950 to-zinc-900 border border-snap/30 p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-6 shadow-xl">
        <div className="space-y-2 text-center sm:text-left max-w-xl">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-snap/15 text-snap font-bold text-xs border border-snap/30">
            <Phone className="w-3.5 h-3.5" />
            <span>DIRECT AUDIO &amp; VIDEO CALLING</span>
          </div>
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-white tracking-tight">
            Voice &amp; video calls
          </h2>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            Voice and video calls with anyone on Flick.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Contact List for Instant Calling */}
        <div className="p-5 rounded-3xl bg-card border border-border space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base text-foreground flex items-center gap-2">
              <Users className="w-4 h-4 text-snap" />
              <span>Contacts to Call</span>
            </h3>
            <span className="text-xs text-muted-foreground font-mono">{contacts.length} peers</span>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search friends or @handles…"
              className="w-full bg-secondary/80 border border-border rounded-xl pl-9 pr-4 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
            />
          </div>

          <div className="max-h-80 overflow-y-auto no-scrollbar space-y-2">
            {filteredContacts.map((contact) => (
              <div
                key={contact.id}
                className="flex items-center justify-between p-2.5 rounded-2xl bg-secondary/40 hover:bg-secondary/70 border border-border/60 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar url={contact.avatar_url} name={contact.display_name} size={40} />
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-foreground truncate">
                      {contact.display_name}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      @{contact.handle}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleStartCall(contact, "audio")}
                    className="p-2 rounded-xl bg-secondary hover:bg-snap/15 hover:text-snap text-foreground transition active:scale-95"
                    title="Audio Call"
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartCall(contact, "video")}
                    className="p-2 rounded-xl bg-snap text-snap-foreground shadow-sm hover:brightness-105 transition active:scale-95"
                    title="Video Call"
                  >
                    <Video className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Real Supabase Call Logs & History */}
        <div className="p-5 rounded-3xl bg-card border border-border space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display font-bold text-base text-foreground flex items-center gap-2">
              <Clock className="w-4 h-4 text-snap" />
              <span>Call History</span>
            </h3>
            <span className="text-xs text-muted-foreground font-mono">
              {filteredHistory.length} {filteredHistory.length === 1 ? "call" : "calls"}
            </span>
          </div>

          {renderFilterChips()}

          {loadingHistory ? (
            <ListRowSkeleton count={4} />
          ) : filteredHistory.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground space-y-2">
              <PhoneOutgoing className="w-8 h-8 mx-auto text-muted-foreground/40" />
              <p>
                {filter === "all"
                  ? "No recent calls yet. Tap a contact to place your first call."
                  : `No ${filter} calls found.`}
              </p>
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto no-scrollbar space-y-2">
              {filteredHistory.map((call) => {
                const isMissed = call.status === "missed";
                const DirIcon = isMissed
                  ? PhoneMissed
                  : call.direction === "outgoing"
                    ? PhoneOutgoing
                    : PhoneIncoming;
                const dur = formatDurationShort(call.durationSec);

                return (
                  <div
                    key={call.id}
                    onClick={() => setSelectedCall(call)}
                    className={`flex items-center justify-between gap-2 p-3 rounded-2xl border text-xs transition cursor-pointer ${
                      call.unread
                        ? "bg-rose-500/10 border-rose-500/30"
                        : "bg-secondary/40 hover:bg-secondary/70 border-border/60"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        url={call.peer?.avatar_url}
                        name={call.peer?.display_name || "Peer"}
                        size={36}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-foreground truncate flex items-center gap-1.5">
                          <DirIcon
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isMissed ? "text-rose-400" : "text-snap"
                            }`}
                          />
                          <span className="truncate">
                            {call.peer?.display_name || "Flick User"}
                          </span>
                        </div>
                        <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                          <span className="capitalize">{call.callType}</span>
                          <span>·</span>
                          <span className={isMissed ? "text-rose-400 font-semibold" : ""}>
                            {isMissed
                              ? "Missed"
                              : call.status === "declined"
                                ? "Declined"
                                : dur || "Ended"}
                          </span>
                          <span>·</span>
                          <span>
                            {new Date(call.createdAt).toLocaleString([], {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    {call.peer && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1 shrink-0"
                      >
                        <Link
                          to={`/messages/${call.peer.id}`}
                          className="p-2 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground transition"
                          title={`Open chat with ${call.peer.display_name}`}
                          aria-label={`Open chat with ${call.peer.display_name}`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void handleStartCall(call.peer!, call.callType)}
                          className="p-2 rounded-xl bg-secondary hover:bg-snap hover:text-snap-foreground text-foreground transition"
                          title={`Call ${call.peer.display_name} back`}
                          aria-label={`Call ${call.peer.display_name} back`}
                        >
                          {call.callType === "video" ? (
                            <Video className="w-3.5 h-3.5" />
                          ) : (
                            <Phone className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {renderDetailsModal()}
    </div>
  );
}
