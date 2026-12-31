import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Crown,
  FileText,
  Headphones,
  Image as ImageIcon,
  LogOut,
  Search,
  Share2,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import type { GroupMemberProfile, GroupMessageRecord, GroupRecord } from "@/lib/groupsService";

type ProfileTab = "overview" | "media" | "members" | "settings";

const GROUP_EMOJIS = ["🔥", "💬", "🎉", "⚡", "🌍", "🎧", "🏆", "📸"];
const MEMBER_TILE_COLORS = [
  "bg-[#F4C430]/20",
  "bg-[#6CC4A1]/20",
  "bg-[#FF8A65]/20",
  "bg-[#7C9BFF]/20",
  "bg-[#E57399]/20",
  "bg-[#C5E863]/20",
];

interface GroupProfileSheetProps {
  open: boolean;
  onClose: () => void;
  group: GroupRecord;
  members: GroupMemberProfile[];
  messages: GroupMessageRecord[];
  onlineIds: Set<string>;
  currentUserId: string;
  isOwner: boolean;
  isAdmin: boolean;
  canEditInfo: boolean;
  canAddMembers: boolean;
  editName: string;
  setEditName: (v: string) => void;
  editDesc: string;
  setEditDesc: (v: string) => void;
  editEmoji: string;
  setEditEmoji: (v: string) => void;
  savingMeta: boolean;
  onSaveMeta: (avatarFile?: File | null) => Promise<void>;
  onTogglePermission: (
    key: "allowMemberAdd" | "allowMemberEditInfo" | "allowMemberSend" | "allowNewMemberHistory",
  ) => Promise<void>;
  showAddMembers: boolean;
  setShowAddMembers: (v: boolean) => void;
  addSearch: string;
  setAddSearch: (v: string) => void;
  filteredCandidates: GroupMemberProfile[];
  selectedToAdd: Set<string>;
  setSelectedToAdd: React.Dispatch<React.SetStateAction<Set<string>>>;
  onOpenAddMembersPicker: () => Promise<void>;
  onAddSelectedMembers: () => Promise<void>;
  onRemoveMember: (target: GroupMemberProfile) => Promise<void>;
  onToggleAdminRole: (target: GroupMemberProfile) => Promise<void>;
  onLeave: () => Promise<void>;
  onDeleteGroup: () => Promise<void>;
  onOpenDm: (memberId: string) => void;
  onStartListeningRoom: () => void;
  onJumpToMessage: (msgId: string) => void;
}

export function GroupProfileSheet({
  open,
  onClose,
  group,
  members,
  messages,
  onlineIds,
  currentUserId,
  isOwner,
  isAdmin,
  canEditInfo,
  canAddMembers,
  editName,
  setEditName,
  editDesc,
  setEditDesc,
  editEmoji,
  setEditEmoji,
  savingMeta,
  onSaveMeta,
  onTogglePermission,
  showAddMembers,
  setShowAddMembers,
  addSearch,
  setAddSearch,
  filteredCandidates,
  selectedToAdd,
  setSelectedToAdd,
  onOpenAddMembersPicker,
  onAddSelectedMembers,
  onRemoveMember,
  onToggleAdminRole,
  onLeave,
  onDeleteGroup,
  onOpenDm,
  onStartListeningRoom,
  onJumpToMessage,
}: GroupProfileSheetProps) {
  const [tab, setTab] = useState<ProfileTab>("overview");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const avatarFileRef = useRef<HTMLInputElement | null>(null);

  const mediaStats = useMemo(() => {
    const photos = messages.filter((m) => !m.deletedForEveryoneAt && m.mediaType === "image" && m.mediaUrl);
    const videos = messages.filter((m) => !m.deletedForEveryoneAt && m.mediaType === "video" && m.mediaUrl);
    const files = messages.filter(
      (m) =>
        !m.deletedForEveryoneAt &&
        m.mediaUrl &&
        m.mediaType !== "image" &&
        m.mediaType !== "video" &&
        m.mediaType !== "audio",
    );
    return { photos, videos, files, total: photos.length + videos.length + files.length };
  }, [messages]);

  const handleCopyInvite = () => {
    const url = `${window.location.origin}/messages/group/${group.id}`;
    void navigator.clipboard?.writeText(url);
    toast.success("Group link copied");
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[10070] flex justify-end bg-black/70 backdrop-blur-sm"
          onClick={() => {
            onClose();
            setShowAddMembers(false);
            setConfirmDelete(false);
          }}
        >
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] h-full bg-[#141816] text-white border-l border-white/[0.08] flex flex-col overflow-hidden"
          >
            {/* Scrollable profile content */}
            <div className="flex-1 overflow-y-auto overflow-x-hidden">
              {/* Full-bleed Hero Banner (FunFlix + Sprouts inspired) */}
              <div className="relative h-[220px] w-full overflow-hidden bg-gradient-to-br from-[#233224] via-[#18211a] to-[#111513]">
                {group.avatarUrl ? (
                  <img
                    src={group.avatarUrl}
                    alt={group.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#9EC858]/35 via-[#2a3b22] to-[#141816]">
                    <span className="text-[76px] drop-shadow-2xl select-none">
                      {editEmoji || group.avatarEmoji || "🔥"}
                    </span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#141816] via-[#141816]/45 to-black/35" />

                {/* Top Floating Navigation Bar */}
                <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-[max(0.9rem,env(safe-area-inset-top))]">
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close group profile"
                    className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md text-white hover:bg-black/65 flex items-center justify-center transition"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      aria-label="Copy group link"
                      className="w-10 h-10 rounded-full bg-black/45 backdrop-blur-md text-white hover:bg-black/65 flex items-center justify-center transition"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                    {canEditInfo && (
                      <button
                        type="button"
                        onClick={() => avatarFileRef.current?.click()}
                        aria-label="Change group photo"
                        className="w-10 h-10 rounded-full bg-[#C5E863] text-[#0f1311] hover:opacity-90 flex items-center justify-center transition shadow-lg"
                      >
                        <Camera className="w-4 h-4 stroke-[2.4]" />
                      </button>
                    )}
                  </div>
                </div>
                <input
                  ref={avatarFileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void onSaveMeta(f);
                  }}
                />
              </div>

              {/* Title + Metadata + Dual Pill Actions */}
              <div className="px-5 -mt-6 relative z-10 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-2xl font-black tracking-tight text-white leading-tight break-words">
                      {group.name}
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-400">
                      <span className="tabular-nums font-medium text-zinc-200">
                        {members.length} {members.length === 1 ? "member" : "members"}
                      </span>
                      <span>·</span>
                      <span className="tabular-nums text-[#C5E863]">
                        {onlineIds.size} online
                      </span>
                      <span>·</span>
                      <span className="tabular-nums">{mediaStats.total} media</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    aria-label="Copy link"
                    className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300 shrink-0"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>

                {/* Primary & Secondary Action Pills */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={onStartListeningRoom}
                    className="h-11 rounded-full bg-[#C5E863] hover:bg-[#d2f07b] text-[#0e1210] font-bold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98]"
                  >
                    <Headphones className="w-4 h-4 stroke-[2.4]" />
                    <span>Listen Live</span>
                  </button>
                  {canAddMembers ? (
                    <button
                      type="button"
                      onClick={() => {
                        setTab("members");
                        void onOpenAddMembersPicker();
                      }}
                      className="h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.98]"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>Add Members</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      className="h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>Invite Link</span>
                    </button>
                  )}
                </div>

                {/* Compact Dark Metadata Tiles (Sprouts style) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl bg-[#1d221f] p-3.5">
                    <div className="text-lg font-extrabold tabular-nums text-white leading-none">
                      {messages.length}
                    </div>
                    <div className="text-xs text-zinc-400 mt-1">Messages exchanged</div>
                  </div>
                  <div className="rounded-2xl bg-[#1d221f] p-3.5">
                    <div className="text-lg font-extrabold tabular-nums text-[#C5E863] leading-none">
                      {mediaStats.total}
                    </div>
                    <div className="text-xs text-zinc-400 mt-1">Photos, videos &amp; files</div>
                  </div>
                </div>

                {/* Description */}
                {group.description && (
                  <p className="text-sm text-zinc-300 leading-relaxed">{group.description}</p>
                )}

                {/* Horizontal Colorful Square Member Strip (FunFlix Cast style) */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Members</h3>
                    <button
                      type="button"
                      onClick={() => setTab("members")}
                      className="text-xs font-medium text-[#C5E863] hover:underline"
                    >
                      See all
                    </button>
                  </div>
                  <div className="flex gap-3 overflow-x-auto pb-1 -mx-1 px-1">
                    {members.slice(0, 10).map((m, idx) => {
                      const isMe = m.id === currentUserId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            if (!isMe) onOpenDm(m.id);
                          }}
                          className="w-[68px] shrink-0 text-center group"
                        >
                          <div
                            className={`relative w-[68px] h-[68px] rounded-2xl overflow-hidden flex items-center justify-center ${
                              MEMBER_TILE_COLORS[idx % MEMBER_TILE_COLORS.length]
                            } ring-1 ring-white/10 group-hover:ring-[#C5E863]/60 transition`}
                          >
                            {m.avatar_url ? (
                              <img
                                src={m.avatar_url}
                                alt={m.display_name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Avatar url={null} name={m.display_name} size={48} />
                            )}
                            {onlineIds.has(m.id) && (
                              <span className="absolute bottom-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-[#C5E863] ring-2 ring-[#141816]" />
                            )}
                          </div>
                          <p className="mt-1.5 text-[11px] font-semibold text-white truncate">
                            {isMe ? "You" : m.display_name.split(" ")[0]}
                          </p>
                          <p className="text-[10px] text-zinc-500 capitalize truncate">
                            {m.role}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Underline Tab Switcher (FunFlix style) */}
                <div className="flex items-center border-b border-white/[0.08] pt-1 gap-1 overflow-x-auto">
                  {(
                    [
                      { id: "overview", label: "Overview" },
                      { id: "media", label: `Media (${mediaStats.total})` },
                      { id: "members", label: "Members" },
                      { id: "settings", label: "Settings" },
                    ] as const
                  ).map((t) => {
                    const active = tab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTab(t.id)}
                        className={`px-3 py-2.5 text-xs font-bold border-b-2 transition whitespace-nowrap ${
                          active
                            ? "border-[#C5E863] text-[#C5E863]"
                            : "border-transparent text-zinc-400 hover:text-white"
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {/* Tab Panels */}
                <div className="pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4">
                  {tab === "overview" && (
                    <div className="space-y-3">
                      <div className="rounded-2xl bg-[#1d221f] p-4 space-y-2">
                        <div className="text-xs font-bold text-zinc-300">About this group</div>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          {group.description ||
                            "Real-time group chat with voice notes, media sharing, reactions, message editing, forwarding, and live music rooms."}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-[#1d221f] divide-y divide-white/[0.06]">
                        <button
                          type="button"
                          onClick={onStartListeningRoom}
                          className="w-full flex items-center justify-between p-3.5 text-sm hover:bg-white/[0.04] transition"
                        >
                          <span className="flex items-center gap-3 font-medium">
                            <Headphones className="w-4 h-4 text-[#C5E863]" />
                            <span>Start a Listening Room</span>
                          </span>
                          <span className="text-xs text-zinc-500">Audius</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab("media")}
                          className="w-full flex items-center justify-between p-3.5 text-sm hover:bg-white/[0.04] transition"
                        >
                          <span className="flex items-center gap-3 font-medium">
                            <ImageIcon className="w-4 h-4 text-sky-400" />
                            <span>Shared Photos &amp; Files</span>
                          </span>
                          <span className="text-xs tabular-nums text-zinc-500">
                            {mediaStats.total}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {tab === "media" && (
                    <div className="space-y-4">
                      {mediaStats.total === 0 ? (
                        <div className="rounded-2xl bg-[#1d221f] p-8 text-center text-xs text-zinc-400">
                          No shared photos, videos, or files yet.
                        </div>
                      ) : (
                        <>
                          {(mediaStats.photos.length > 0 || mediaStats.videos.length > 0) && (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-zinc-400">Photos &amp; Videos</div>
                              <div className="grid grid-cols-3 gap-2">
                                {[...mediaStats.photos, ...mediaStats.videos].slice(0, 18).map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onJumpToMessage(m.id);
                                    }}
                                    className="aspect-square rounded-xl overflow-hidden bg-[#1d221f] relative flex items-center justify-center group"
                                  >
                                    {m.mediaType === "image" && m.mediaUrl?.startsWith("http") ? (
                                      <img
                                        src={m.mediaUrl}
                                        alt=""
                                        className="w-full h-full object-cover group-hover:scale-105 transition"
                                      />
                                    ) : m.mediaType === "video" ? (
                                      <Video className="w-6 h-6 text-zinc-400" />
                                    ) : (
                                      <ImageIcon className="w-6 h-6 text-zinc-400" />
                                    )}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {mediaStats.files.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-zinc-400">Documents</div>
                              <div className="space-y-1.5">
                                {mediaStats.files.map((f) => (
                                  <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onJumpToMessage(f.id);
                                    }}
                                    className="w-full flex items-center gap-3 p-3 rounded-xl bg-[#1d221f] hover:bg-white/[0.06] text-left transition"
                                  >
                                    <FileText className="w-4 h-4 text-[#C5E863] shrink-0" />
                                    <span className="text-xs font-medium truncate">
                                      {f.fileName || f.content || "Document"}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {tab === "members" && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-zinc-400 flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5" />
                          <span>{members.length} Participants</span>
                        </span>
                        {canAddMembers && (
                          <button
                            type="button"
                            onClick={() => void onOpenAddMembersPicker()}
                            className="flex items-center gap-1 text-xs font-bold text-[#C5E863]"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Add members</span>
                          </button>
                        )}
                      </div>

                      {showAddMembers && (
                        <div className="rounded-2xl bg-[#1d221f] border border-[#C5E863]/30 p-3 space-y-2">
                          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                            <Search className="w-3.5 h-3.5 text-zinc-400" />
                            <input
                              value={addSearch}
                              onChange={(e) => setAddSearch(e.target.value)}
                              placeholder="Search users to add…"
                              className="flex-1 bg-transparent text-xs focus:outline-none text-white"
                            />
                          </div>
                          <div className="max-h-44 overflow-y-auto space-y-1">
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
                                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs ${
                                    checked ? "bg-[#C5E863]/20" : "hover:bg-white/[0.06]"
                                  }`}
                                >
                                  <Avatar url={c.avatar_url} name={c.display_name} size={28} />
                                  <span className="flex-1 truncate font-medium">
                                    {c.display_name}
                                  </span>
                                  {checked && <Check className="w-3.5 h-3.5 text-[#C5E863]" />}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setShowAddMembers(false)}
                              className="flex-1 py-2 rounded-full bg-white/10 text-xs font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={selectedToAdd.size === 0}
                              onClick={() => void onAddSelectedMembers()}
                              className="flex-1 py-2 rounded-full bg-[#C5E863] text-[#0e1210] text-xs font-bold disabled:opacity-40"
                            >
                              Add ({selectedToAdd.size})
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="space-y-1">
                        {members.map((m) => {
                          const isMe = m.id === currentUserId;
                          const canRemove =
                            !isMe &&
                            m.role !== "owner" &&
                            (isOwner || (isAdmin && m.role === "member"));
                          return (
                            <div
                              key={m.id}
                              className="flex items-center gap-2.5 px-2.5 py-2 rounded-2xl hover:bg-[#1d221f] transition"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isMe) onOpenDm(m.id);
                                }}
                                className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                              >
                                <Avatar url={m.avatar_url} name={m.display_name} size={38} />
                                <div className="min-w-0 flex-1">
                                  <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                                    <span>{isMe ? "You" : m.display_name}</span>
                                    {onlineIds.has(m.id) && (
                                      <span className="w-2 h-2 rounded-full bg-[#C5E863] shrink-0" />
                                    )}
                                  </div>
                                  <div className="text-[11px] text-zinc-400 truncate">
                                    @{m.handle}
                                  </div>
                                </div>
                              </button>

                              {m.role === "owner" && (
                                <span className="text-[11px] font-bold text-amber-300 flex items-center gap-1">
                                  <Crown className="w-3.5 h-3.5" /> Owner
                                </span>
                              )}
                              {m.role === "admin" && (
                                <span className="text-[11px] font-bold text-[#C5E863] flex items-center gap-1">
                                  <Shield className="w-3.5 h-3.5" /> Admin
                                </span>
                              )}

                              {isOwner && !isMe && m.role !== "owner" && (
                                <button
                                  type="button"
                                  onClick={() => void onToggleAdminRole(m)}
                                  className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-300"
                                  title={m.role === "admin" ? "Demote to member" : "Make admin"}
                                >
                                  {m.role === "admin" ? (
                                    <ShieldOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Shield className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}

                              {canRemove && (
                                <button
                                  type="button"
                                  onClick={() => void onRemoveMember(m)}
                                  className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-400"
                                  title="Remove member"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {tab === "settings" && (
                    <div className="space-y-4">
                      {canEditInfo && (
                        <div className="rounded-2xl bg-[#1d221f] p-4 space-y-3">
                          <div className="text-xs font-bold text-zinc-300">Customize group</div>
                          <div className="flex flex-wrap gap-1.5">
                            {GROUP_EMOJIS.map((em) => (
                              <button
                                key={em}
                                type="button"
                                onClick={() => setEditEmoji(em)}
                                className={`w-9 h-9 rounded-xl text-lg grid place-items-center transition ${
                                  editEmoji === em
                                    ? "bg-[#C5E863]/25 ring-2 ring-[#C5E863]"
                                    : "bg-black/25 hover:bg-white/10"
                                }`}
                              >
                                {em}
                              </button>
                            ))}
                          </div>
                          <input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={64}
                            placeholder="Group name"
                            className="w-full h-10 px-3 rounded-xl bg-black/30 border border-white/10 text-sm font-semibold focus:outline-none focus:border-[#C5E863]"
                          />
                          <textarea
                            value={editDesc}
                            onChange={(e) => setEditDesc(e.target.value)}
                            maxLength={280}
                            rows={2}
                            placeholder="Add a group description…"
                            className="w-full px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-xs focus:outline-none focus:border-[#C5E863] resize-none"
                          />
                          <button
                            type="button"
                            disabled={savingMeta}
                            onClick={() => void onSaveMeta()}
                            className="w-full h-10 rounded-full bg-[#C5E863] text-[#0e1210] font-bold text-xs disabled:opacity-50"
                          >
                            {savingMeta ? "Saving…" : "Save changes"}
                          </button>
                        </div>
                      )}

                      {isOwner && (
                        <div className="rounded-2xl bg-[#1d221f] p-4 space-y-2.5">
                          <div className="text-xs font-bold text-zinc-300">Permissions</div>
                          {(
                            [
                              ["allowMemberSend", "Members can send messages"],
                              ["allowMemberAdd", "Members can add participants"],
                              ["allowMemberEditInfo", "Members can edit group info"],
                              ["allowNewMemberHistory", "New members see earlier history"],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => void onTogglePermission(key)}
                              className="w-full flex items-center justify-between text-xs py-1"
                            >
                              <span className="text-zinc-200">{label}</span>
                              <span
                                className={`w-9 h-5 rounded-full p-0.5 transition ${
                                  group[key] ? "bg-[#C5E863]" : "bg-white/20"
                                }`}
                              >
                                <span
                                  className={`block w-4 h-4 rounded-full bg-[#111513] transition-transform ${
                                    group[key] ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void onLeave()}
                          className="w-full h-11 rounded-full bg-white/[0.06] hover:bg-rose-500/20 text-rose-300 text-xs font-bold flex items-center justify-center gap-2 transition"
                        >
                          <LogOut className="w-4 h-4" />
                          <span>Leave group</span>
                        </button>

                        {isOwner &&
                          (confirmDelete ? (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(false)}
                                className="flex-1 h-11 rounded-full bg-white/10 text-xs font-semibold"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteGroup()}
                                className="flex-1 h-11 rounded-full bg-rose-600 text-white text-xs font-bold"
                              >
                                Confirm delete
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(true)}
                              className="w-full h-11 rounded-full bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 text-xs font-bold flex items-center justify-center gap-2 transition"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>Delete group</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Subtle close bar on mobile if needed */}
            <button
              type="button"
              onClick={onClose}
              className="sr-only"
              aria-label="Dismiss"
            >
              <X />
            </button>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
