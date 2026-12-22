import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "@/components/Avatar";
import { PostCard, type PostRow } from "@/components/PostCard";
import { ArrowLeft, MessageCircle, UserPlus, Check, Swords, Radio, Mic, MoreHorizontal, UserX, VolumeX, Flag, Share2, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "@/lib/auth";
import {
  getFlickingUserIds,
  getMutualFollowerIds,
  followUser,
  unfollowUser,
  getFlickSocialStats,
  FOLLOWING_EVENT,
  FLICKERS_EVENT,
} from "@/lib/follow";
import { getPinnedPostId, PINNED_POST_EVENT, setPinnedPostId } from "@/lib/pinnedPost";
import { toast } from "sonner";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { ProfileCover } from "@/components/profile/ProfileCover";
import { UserListModal } from "@/components/profile/UserListModal";
import { DuelModal } from "@/components/duel/DuelModal";
import { SpaceService } from "@/lib/space/spaceService";
import { LiveWatchView } from "@/components/space/LiveWatchView";
import type { LiveBroadcastSession } from "@/lib/space/types";
import { blockUser, muteUser } from "@/lib/safety/safetyService";
import { ReportModal } from "@/components/safety/ReportModal";
import { ProfilePostsSkeleton } from "@/components/ui/flick-skeletons";

type Profile = { id: string; handle: string; display_name: string; avatar_url: string | null; bio: string | null };

export default function UserProfilePage() {
  const { handle } = useParams<{ handle: string }>();
  const { user, profile: myProfile } = useAuth();
  const [p, setP] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [counts, setCounts] = useState({ flicks: 0, flickers: 0, flicking: 0 });
  const [isFollowing, setIsFollowing] = useState(false);
  const [userListModal, setUserListModal] = useState<{
    open: boolean;
    type: "flickers" | "flicking" | "flicks" | "mutuals";
    title: string;
  }>({ open: false, type: "flickers", title: "Flickers" });
  const [mutuals, setMutuals] = useState<{ id: string; handle: string; display_name: string; avatar_url: string | null }[]>([]);
  const [pinnedPostId, setPinnedPostIdState] = useState<string | null>(null);
  const [loadingPosts, setLoadingPosts] = useState(true);
  const [duelOpen, setDuelOpen] = useState(false);
  const [watchingLiveModal, setWatchingLiveModal] = useState<LiveBroadcastSession | null>(null);
  const [, setLiveTick] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    const onLiveSync = () => setLiveTick((t) => t + 1);
    window.addEventListener("flick:space-live-updated", onLiveSync);
    window.addEventListener("flick:space-rooms-updated", onLiveSync);
    return () => {
      window.removeEventListener("flick:space-live-updated", onLiveSync);
      window.removeEventListener("flick:space-rooms-updated", onLiveSync);
    };
  }, []);

  const isLive = p ? SpaceService.isUserLive(p.id) : false;
  const userLiveSession = p ? SpaceService.getUserLiveSession(p.id) : null;
  const userRoom = p ? SpaceService.getUserAudioRoom(p.id) : null;

  useEffect(() => {
    if (!user || !p) return;
    getFlickingUserIds(user.id).then((ids) => {
      setIsFollowing(ids.includes(p.id));
    });

    const onFollowUpdate = (e: Event) => {
      const custom = e as CustomEvent<{ userId: string; flicking: string[] }>;
      if (custom.detail?.flicking && p) {
        setIsFollowing(custom.detail.flicking.includes(p.id));
      }
    };
    window.addEventListener(FOLLOWING_EVENT, onFollowUpdate);
    return () => window.removeEventListener(FOLLOWING_EVENT, onFollowUpdate);
  }, [user, p]);

  const refreshStats = (targetId: string) => {
    getFlickSocialStats(targetId).then((stats) => {
      setCounts(stats);
    });
  };

  useEffect(() => {
    if (!handle) return;
    let alive = true;
    setLoadingPosts(true);
    setMutuals([]);
    setPinnedPostIdState(null);

    supabase
      .from("profiles")
      .select("*")
      .eq("handle", handle)
      .maybeSingle()
      .then(async ({ data }) => {
        if (!alive) return;
        const pr = data as Profile | null;
        setP(pr);
        if (!pr) {
          setLoadingPosts(false);
          return;
        }

        const [{ data: ps }, pinnedId] = await Promise.all([
          supabase
            .from("posts")
            .select("id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)")
            .eq("author_id", pr.id)
            .order("created_at", { ascending: false }),
          getPinnedPostId(pr.id),
        ]);

        if (!alive) return;
        const rows = ((ps ?? []) as unknown as PostRow[]).filter(
          (row) => !row.content?.startsWith("[FLICK_ANON|")
        );
        setPosts(rows);
        setPinnedPostIdState(pinnedId);
        setLoadingPosts(false);

        // Fetch real, truthful database social stats (no mock numbers)
        refreshStats(pr.id);
      });

    return () => {
      alive = false;
    };
  }, [handle]);

  // Load real mutual followers (accounts I follow who also follow this profile)
  useEffect(() => {
    if (!user || !p || user.id === p.id) {
      setMutuals([]);
      return;
    }
    let alive = true;
    getMutualFollowerIds(user.id, p.id).then(async (ids) => {
      if (!alive || !ids.length) {
        if (alive) setMutuals([]);
        return;
      }
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .in("id", ids);
      if (alive) {
        setMutuals(
          ((data ?? []) as { id: string; handle: string; display_name: string; avatar_url: string | null }[])
        );
      }
    });
    return () => {
      alive = false;
    };
  }, [user, p, isFollowing]);

  useEffect(() => {
    if (!p) return;
    const onPinUpdate = (e: Event) => {
      const custom = e as CustomEvent<{ userId?: string; postId?: string | null }>;
      if (custom.detail?.userId === p.id) {
        setPinnedPostIdState(custom.detail.postId ?? null);
      }
    };
    const handleSocialUpdate = (e: Event) => {
      const custom = e as CustomEvent<{ targetUserId?: string }>;
      if (!custom.detail?.targetUserId || custom.detail.targetUserId === p.id) {
        refreshStats(p.id);
      }
    };
    window.addEventListener(FLICKERS_EVENT, handleSocialUpdate);
    window.addEventListener(PINNED_POST_EVENT, onPinUpdate);
    return () => {
      window.removeEventListener(FLICKERS_EVENT, handleSocialUpdate);
      window.removeEventListener(PINNED_POST_EVENT, onPinUpdate);
    };
  }, [p]);

  const orderedPosts = useMemo(() => {
    if (!pinnedPostId) return posts;
    const pinned = posts.find((post) => post.id === pinnedPostId);
    if (!pinned) return posts;
    return [pinned, ...posts.filter((post) => post.id !== pinnedPostId)];
  }, [posts, pinnedPostId]);

  const toggleFollow = async () => {
    if (!user || !p) {
      toast.error("Please sign in to flick creators");
      return;
    }
    if (isFollowing) {
      await unfollowUser(user.id, p.id);
      setIsFollowing(false);
      setCounts((c) => ({ ...c, flickers: Math.max(0, c.flickers - 1) }));
      toast.info(`Unflicked @${p.handle}`);
    } else {
      await followUser(user.id, p.id, myProfile ? {
        id: user.id,
        handle: myProfile.handle,
        display_name: myProfile.display_name,
      } : undefined);
      setIsFollowing(true);
      setCounts((c) => ({ ...c, flickers: c.flickers + 1 }));
      toast.success(`You are now flicking @${p.handle} ⚡️`);
    }
  };

  if (!p) return <div className="p-10 text-center text-muted-foreground">Loading profile…</div>;

  return (
    <div className="w-full max-w-6xl mx-auto pb-24 bg-background min-h-full">
      <header className="sticky top-0 z-30 bg-background/90 backdrop-blur-xl border-b border-border/80 px-4 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/" className="p-1.5 -ml-1 hover:bg-secondary rounded-full transition text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="font-display text-base font-bold flex items-center gap-1.5 leading-tight">
              <span>{p.display_name}</span>
              {isUserVerified(p.id) && <FlickVerifiedBadge size={16} />}
            </h1>
            <p className="text-[11px] text-muted-foreground leading-none">@{p.handle} · {counts.flicks} {counts.flicks === 1 ? "flick" : "flicks"}</p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setMoreOpen(true)}
            aria-label="Profile safety options"
            className="w-9 h-9 rounded-full hover:bg-secondary grid place-items-center transition text-muted-foreground hover:text-foreground"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Cover Banner */}
      <ProfileCover userId={p.id} isEditable={false} />

      {/* Profile Info Header */}
      <motion.section initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="px-5 pt-0 pb-4">
        <div className="flex items-end justify-between -mt-14 sm:-mt-16 mb-4">
          <div className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full p-1 bg-background ring-4 ${isLive ? "ring-rose-500 animate-pulse" : "ring-background"} shadow-2xl relative`}>
            <div className="w-full h-full rounded-full overflow-hidden bg-secondary">
              <Avatar url={p.avatar_url} name={p.display_name} size={112} />
            </div>
            {isLive && (
              <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 bg-rose-600 text-white font-extrabold text-[9px] px-2 py-0.5 rounded-full flex items-center gap-1 uppercase tracking-wider shadow-md border border-white/20 whitespace-nowrap">
                <Radio className="w-2.5 h-2.5 animate-pulse" /> LIVE NOW
              </span>
            )}
          </div>
        </div>

        <div className="space-y-2.5">
          <div>
            <div className="font-display text-2xl font-bold truncate flex items-center gap-2">
              <span>{p.display_name}</span>
              {isUserVerified(p.id) && <FlickVerifiedBadge size={20} />}
              {isLive && (
                <span className="text-xs bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Radio className="w-3 h-3 animate-pulse" /> Live
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">@{p.handle}</div>
          </div>

          {p.bio && <p className="text-sm text-foreground/85 whitespace-pre-line leading-relaxed">{p.bio}</p>}

          <div className="flex gap-5 text-sm pt-1">
            <button
              onClick={() =>
                setUserListModal({
                  open: true,
                  type: "flicking",
                  title: `Flicking (${counts.flicking})`,
                })
              }
              className="text-left hover:opacity-80 transition cursor-pointer active:scale-95"
            >
              <b className="tabular-nums font-display hover:text-snap transition">{counts.flicking}</b>{" "}
              <span className="text-muted-foreground text-xs font-normal">Flicking</span>
            </button>
            <button
              onClick={() =>
                setUserListModal({
                  open: true,
                  type: "flickers",
                  title: `Flickers (${counts.flickers})`,
                })
              }
              className="text-left hover:opacity-80 transition cursor-pointer active:scale-95"
            >
              <b className="tabular-nums font-display hover:text-snap transition">{counts.flickers}</b>{" "}
              <span className="text-muted-foreground text-xs font-normal">Flickers</span>
            </button>
            <button
              onClick={() =>
                setUserListModal({
                  open: true,
                  type: "flicks",
                  title: `Flicks (${counts.flicks})`,
                })
              }
              className="text-left hover:opacity-80 transition cursor-pointer active:scale-95"
            >
              <b className="tabular-nums font-display hover:text-snap transition">{counts.flicks}</b>{" "}
              <span className="text-muted-foreground text-xs font-normal">Flicks</span>
            </button>
          </div>

          {user?.id !== p.id && mutuals.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setUserListModal({
                  open: true,
                  type: "mutuals",
                  title: `Mutuals (${mutuals.length})`,
                })
              }
              className="flex items-center gap-2.5 pt-1 text-left hover:opacity-85 transition group"
            >
              <div className="flex -space-x-2 shrink-0">
                {mutuals.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    className="rounded-full ring-2 ring-background overflow-hidden"
                  >
                    <Avatar url={m.avatar_url} name={m.display_name} size={22} />
                  </div>
                ))}
              </div>
              <span className="text-xs text-muted-foreground group-hover:text-foreground transition leading-snug">
                Followed by{" "}
                <span className="font-semibold text-foreground">
                  {mutuals
                    .slice(0, 2)
                    .map((m) => m.display_name || `@${m.handle}`)
                    .join(", ")}
                </span>
                {mutuals.length > 2
                  ? ` and ${mutuals.length - 2} other${mutuals.length - 2 === 1 ? "" : "s"} you follow`
                  : " you follow"}
              </span>
            </button>
          )}
        </div>
      </motion.section>

      {/* Live Stream / Audio Room Banner CTAs */}
      {isLive && userLiveSession && (
        <div className="px-5 mb-2.5">
          <button
            type="button"
            onClick={() => setWatchingLiveModal(userLiveSession)}
            className="w-full bg-gradient-to-r from-rose-600 via-red-600 to-amber-500 hover:opacity-95 active:scale-98 text-white font-extrabold py-3 px-4 rounded-2xl text-sm flex items-center justify-between shadow-lg shadow-rose-950/30 transition animate-pulse cursor-pointer border border-white/20"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-3 h-3 rounded-full bg-white animate-ping" />
              <div className="text-left truncate">
                <div className="text-xs uppercase tracking-wider font-mono opacity-90">Live Broadcast Now</div>
                <div className="font-bold text-sm truncate">{userLiveSession.title}</div>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-black/30 text-white font-bold text-xs shrink-0 flex items-center gap-1">
              <Radio className="w-3 h-3" />
              Watch 🔴
            </span>
          </button>
        </div>
      )}

      {!isLive && userRoom && (
        <div className="px-5 mb-2.5">
          <Link
            to="/space?tab=rooms"
            className="w-full bg-gradient-to-r from-purple-700 to-indigo-600 hover:opacity-95 active:scale-98 text-white font-bold py-3 px-4 rounded-2xl text-sm flex items-center justify-between shadow-md transition border border-white/10"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Mic className="w-4 h-4 text-[#C5E863]" />
              <div className="text-left truncate">
                <div className="text-xs uppercase tracking-wider font-mono text-purple-200">In Audio Room</div>
                <div className="font-bold text-sm truncate">{userRoom.title}</div>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-black/30 text-[#C5E863] font-bold text-xs shrink-0">
              Join 🎙️
            </span>
          </Link>
        </div>
      )}

      {/* Action Buttons: Flick / Message */}
      <div className="px-5 flex gap-2">
        {user?.id !== p.id && (
          <button
            onClick={toggleFollow}
            className={`flex-1 font-bold py-2.5 rounded-full text-sm transition flex items-center justify-center gap-2 ${
              isFollowing
                ? "bg-secondary hover:bg-secondary/80 text-foreground"
                : "bg-snap text-snap-foreground hover:opacity-90 shadow-md"
            }`}
          >
            {isFollowing ? (
              <>
                <Check className="w-4 h-4 text-snap" /> Flicking
              </>
            ) : (
              <>
                <UserPlus className="w-4 h-4" /> Flick
              </>
            )}
          </button>
        )}
        {user?.id !== p.id && (
          <button
            onClick={() => setDuelOpen(true)}
            className="px-4 bg-red-500/15 hover:bg-red-500/25 text-red-400 font-bold py-2.5 rounded-full text-sm flex items-center justify-center gap-1.5 border border-red-500/30 transition active:scale-95"
            title="Challenge to a duel"
          >
            <Swords className="w-4 h-4" />
            <span>Duel</span>
          </button>
        )}
        <Link
          to={`/messages/${p.id}`}
          className="flex-1 text-center bg-secondary hover:bg-secondary/80 text-foreground font-bold py-2.5 rounded-full text-sm flex items-center justify-center gap-2 border border-border transition"
        >
          <MessageCircle className="w-4 h-4" /> Send Flick
        </Link>
      </div>

      <div className="mt-6 pb-32 px-2 lg:px-4">
        <h3 className="font-display text-sm uppercase tracking-wider text-muted-foreground px-3 mb-3">Flicks</h3>
        {loadingPosts ? (
          <ProfilePostsSkeleton count={2} />
        ) : orderedPosts.length === 0 ? (
          <p className="text-center text-muted-foreground py-12 text-sm">No flicks yet.</p>
        ) : (
          <div className="space-y-4">
            {orderedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserId={user?.id}
                isPinned={post.id === pinnedPostId}
                onDeleted={() => {
                  setPosts((prev) => prev.filter((x) => x.id !== post.id));
                  if (post.id === pinnedPostId && user?.id === p.id) {
                    void setPinnedPostId(user.id, null);
                  }
                }}
              />
            ))}
          </div>
        )}
      </div>

      {p && (
        <UserListModal
          open={userListModal.open}
          onClose={() => setUserListModal((prev) => ({ ...prev, open: false }))}
          title={userListModal.title}
          type={userListModal.type}
          targetUserId={p.id}
          targetUsername={p.handle}
        />
      )}

      {p && (
        <DuelModal
          open={duelOpen}
          onClose={() => setDuelOpen(false)}
          opponent={{
            id: p.id,
            handle: p.handle,
            display_name: p.display_name,
            avatar_url: p.avatar_url,
            bio: p.bio,
            rank: 3,
            flicksCount: counts.flicks,
            recentFlicksCount: counts.flicks,
            likesReceived: 12,
            commentsReceived: 6,
            resharesReceived: 2,
            engagementScore: counts.flicks * 15 + 48,
            badgeTitle: "Challenger",
            badgeIcon: "⚔️",
            badgeColor: "from-red-500 to-amber-500",
            haloColor: "rgba(239, 68, 68, 0.4)",
          }}
        />
      )}

      {watchingLiveModal && (
        <LiveWatchView
          session={watchingLiveModal}
          onClose={() => setWatchingLiveModal(null)}
        />
      )}

      {/* Profile Safety Actions Sheet */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {moreOpen && p && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Profile actions"
                onClick={() => setMoreOpen(false)}
                className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
              >
                <motion.div
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 40, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full sm:max-w-sm card-glass rounded-t-[32px] sm:rounded-3xl p-5 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-3"
                >
                  <div className="flex items-center justify-between pb-1">
                    <span className="font-bold text-sm text-foreground">
                      Options for @{p.handle}
                    </span>
                    <button
                      onClick={() => setMoreOpen(false)}
                      className="p-1 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="space-y-1 text-sm divide-y divide-border/60">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(window.location.href);
                        toast.success("Profile link copied");
                        setMoreOpen(false);
                      }}
                      className="w-full flex items-center gap-3 py-3 text-left hover:text-snap transition"
                    >
                      <Share2 className="w-4 h-4 text-muted-foreground" />
                      <span>Share profile</span>
                    </button>

                    {user?.id !== p.id && (
                      <>
                        <button
                          onClick={async () => {
                            if (!user) return;
                            await muteUser(user.id, p.id);
                            toast.success(`Muted @${p.handle}`);
                            setMoreOpen(false);
                          }}
                          className="w-full flex items-center gap-3 py-3 text-left hover:text-foreground transition"
                        >
                          <VolumeX className="w-4 h-4 text-muted-foreground" />
                          <span>Mute @{p.handle}</span>
                        </button>

                        <button
                          onClick={async () => {
                            if (!user) return;
                            await blockUser(user.id, p.id);
                            toast.success(`Blocked @${p.handle}`);
                            setMoreOpen(false);
                          }}
                          className="w-full flex items-center gap-3 py-3 text-left hover:text-foreground transition"
                        >
                          <UserX className="w-4 h-4 text-muted-foreground" />
                          <span>Block @{p.handle}</span>
                        </button>

                        <button
                          onClick={() => {
                            setMoreOpen(false);
                            setReportOpen(true);
                          }}
                          className="w-full flex items-center gap-3 py-3 text-left text-destructive font-semibold hover:bg-destructive/10 px-1 rounded-xl transition"
                        >
                          <Flag className="w-4 h-4" />
                          <span>Report profile</span>
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Report Modal */}
      {p && (
        <ReportModal
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          targetType="profile"
          targetId={p.id}
          targetSnippet={`@${p.handle} (${p.display_name})`}
        />
      )}
    </div>
  );
}