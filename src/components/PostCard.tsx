import {
  Heart,
  MessageCircle,
  Repeat2,
  Send,
  X,
  Share2,
  Download,
  MoreHorizontal,
  Volume2,
  VolumeX,
  Play,
  Trash2,
  Loader2,
  CornerDownRight,
  Eye,
  Smile,
  Bookmark,
  BookmarkCheck,
  AlertTriangle,
  Building2,
  Quote,
  FileText,
  Lock,
  Users,
  Pin,
  ShieldCheck,
  GitBranch,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { formatDistanceToNowStrict } from "date-fns";
import { motion, AnimatePresence } from "framer-motion";
import { Avatar } from "./Avatar";
import { Reactions } from "./Reactions";
import { ShareSheet } from "./ShareSheet";
import { VoiceMessage } from "./VoiceMessage";
import { PostActions } from "./PostActions";
import { Link, useNavigate } from "react-router-dom";
import { notify } from "@/lib/notify";
import { toast } from "sonner";
import { downloadMedia } from "@/lib/downloadMedia";
import { playSound } from "@/lib/soundEngine";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { TopFlickerBadge } from "@/components/TopFlickerBadge";
import { getUserTopRank } from "@/lib/topFlickers";
import { detectSocialUrl, resolveSocialEmbed, type SocialEmbed } from "@/lib/socialEmbeds";
import { SocialEmbedCard } from "@/components/social/SocialEmbedCard";
import { getFlickViews, recordFlickView, formatFlickViews } from "@/lib/flickViews";
import { FullEmojiPicker } from "@/components/common/FullEmojiPicker";
import { isPostBookmarked, toggleBookmark } from "@/lib/bookmarks/bookmarkService";
import { getMutedKeywords, containsMutedKeyword } from "@/lib/safety/safetyService";
import { parseInstitutionalNewsPost } from "@/lib/institutionalNews";
import { useInstitutionalNews } from "@/context/InstitutionalNewsProvider";
import { videoPlaybackManager } from "@/lib/videoPlaybackManager";
import { isRegularComment, parsePostMeta } from "@/lib/postMeta";
import { PostText } from "@/components/post/PostText";
import { QuotedPostPreview } from "@/components/post/QuotedPostPreview";
import { CommunityNoteBox } from "@/components/post/CommunityNoteBox";
import { PostFactCheckModal } from "@/components/post/PostFactCheckModal";
import { PostIntelTreeModal } from "@/components/post/PostIntelTreeModal";
import {
  FACTCHECK_EVENT,
  getCachedFactCheck,
  getVerdictBadgeStyle,
  type CachedFactCheck,
} from "@/lib/fyop/factCheckCache";
import { useUiTheme } from "@/lib/themeMode";

export type PostRow = {
  id: string;
  content: string;
  image_url: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  author: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
};

type Comment = {
  id: string;
  content: string;
  created_at: string;
  author_id: string;
  author: { handle: string; display_name: string; avatar_url: string | null } | null;
};

export function PostCard({
  post,
  currentUserId,
  onDeleted,
  isPinned = false,
}: {
  post: PostRow;
  currentUserId?: string;
  onDeleted?: () => void;
  isPinned?: boolean;
}) {
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { isStudio, isScrapbook, isGraffiti } = useUiTheme();
  const { isFollowingCategory, toggleFollowCategory } = useInstitutionalNews();
  const [likeCount, setLikeCount] = useState(0);
  const [liked, setLiked] = useState(false);
  const [reshareCount, setReshareCount] = useState(0);
  const [reshared, setReshared] = useState(false);
  const [commentCount, setCommentCount] = useState(0);
  const [showComments, setShowComments] = useState(false);
  const [loadingComments, setLoadingComments] = useState(false);
  const [sendingComment, setSendingComment] = useState(false);
  const [pendingCommentDraft, setPendingCommentDraft] = useState<string | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [draft, setDraft] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [muted, setMuted] = useState(() => videoPlaybackManager.getGlobalMuted());
  const [playing, setPlaying] = useState(false);
  const [socialEmbed, setSocialEmbed] = useState<SocialEmbed | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [viewCount, setViewCount] = useState(() => getFlickViews(post.id, post.created_at, likeCount));
  const [showRepostMenu, setShowRepostMenu] = useState(false);
  const [showAltPopover, setShowAltPopover] = useState(false);
  const [showNoteComposer, setShowNoteComposer] = useState(false);
  const [factCheckOpen, setFactCheckOpen] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [factVerdict, setFactVerdict] = useState<CachedFactCheck | null>(() => getCachedFactCheck(post.id));

  useEffect(() => {
    setFactVerdict(getCachedFactCheck(post.id));
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<CachedFactCheck>).detail;
      if (detail?.postId === post.id) {
        setFactVerdict(detail);
      }
    };
    window.addEventListener(FACTCHECK_EVENT, onUpdate);
    return () => window.removeEventListener(FACTCHECK_EVENT, onUpdate);
  }, [post.id]);

  const parsedContent = parsePostMeta(post.content);
  const cleanText = parsedContent.text;
  const postMeta = parsedContent.meta;

  // Bookmarking & Muted keyword state
  const [bookmarked, setBookmarked] = useState(false);
  const [hasMutedWord, setHasMutedWord] = useState(false);
  const [revealMuted, setRevealMuted] = useState(false);

  // Sync global mute state cleanly across all feed videos
  useEffect(() => {
    return videoPlaybackManager.subscribeMute((nextMuted) => {
      setMuted(nextMuted);
    });
  }, []);

  // X-style visibility-driven video autoplay (single active video & no sound clash)
  useEffect(() => {
    if (post.media_type !== "video") return;
    const videoEl = videoRef.current;
    if (!videoEl) return;

    videoPlaybackManager.register(post.id, videoEl, (state) => {
      setPlaying(state.playing);
      setMuted(state.muted);
    });

    const root = document.querySelector<HTMLElement>("[data-app-viewport]");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          videoPlaybackManager.reportVisibility(
            post.id,
            entry.isIntersecting ? entry.intersectionRatio : 0
          );
        }
      },
      {
        root: root || null,
        threshold: [0, 0.25, 0.45, 0.65, 0.85, 1],
      }
    );

    observer.observe(videoEl);
    return () => {
      observer.disconnect();
      videoPlaybackManager.unregister(post.id);
    };
  }, [post.id, post.media_type]);

  useEffect(() => {
    if (!user) return;
    isPostBookmarked(user.id, post.id).then(setBookmarked);
    getMutedKeywords(user.id).then((kws) => {
      if (kws.length > 0 && containsMutedKeyword(cleanText, kws)) {
        setHasMutedWord(true);
      }
    });

    const onBookmarkChange = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.postId === post.id) setBookmarked(d.saved);
      else if (d?.bulk) isPostBookmarked(user.id, post.id).then(setBookmarked);
    };
    window.addEventListener("flick:bookmarks-changed", onBookmarkChange);
    return () => window.removeEventListener("flick:bookmarks-changed", onBookmarkChange);
  }, [user, post.id, post.content]);

  const handleToggleBookmark = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) {
      toast.error("Please sign in to save bookmarks");
      return;
    }
    const res = await toggleBookmark(user.id, post.id);
    setBookmarked(res.saved);
    toast.success(res.saved ? "Saved to your private bookmarks" : "Removed from bookmarks");
  };

  useEffect(() => {
    const v = recordFlickView(post.id, post.created_at, likeCount, user?.id, post.author?.id);
    setViewCount(v);
    const onViewsUpdate = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.postId === post.id) {
        setViewCount(d.views);
      }
    };
    window.addEventListener("flick:view-count-updated", onViewsUpdate);
    return () => window.removeEventListener("flick:view-count-updated", onViewsUpdate);
  }, [post.id, post.created_at, likeCount, user?.id, post.author?.id]);

  const authorTopRank = getUserTopRank(post.author?.id);

  useEffect(() => {
    if (!cleanText) return;
    const detected = detectSocialUrl(cleanText);
    if (detected) {
      resolveSocialEmbed(detected.url).then((res) => {
        if (res) setSocialEmbed(res);
      });
    }
  }, [cleanText]);

  const isAuthor = !!user && user.id === post.author?.id;

  const handleDeletePost = async () => {
    if (!user || user.id !== post.author?.id) return;
    setDeleting(true);
    try {
      const { error } = await supabase.from("posts").delete().eq("id", post.id).eq("author_id", user.id);
      if (error) throw error;
      setDeleted(true);
      setConfirmDeleteOpen(false);
      toast.success("Flick deleted");
      onDeleted?.();
      window.dispatchEvent(new CustomEvent("flick:post-deleted", { detail: { id: post.id } }));
    } catch (err: any) {
      toast.error(err.message || "Failed to delete post.");
    } finally {
      setDeleting(false);
    }
  };

  const toggleVideo = () => {
    videoPlaybackManager.togglePlay(post.id);
  };

  const refreshCounts = async () => {
    const [likes, reshares, comments] = await Promise.all([
      supabase.from("likes").select("user_id", { count: "exact" }).eq("post_id", post.id),
      supabase.from("reshares").select("user_id", { count: "exact" }).eq("post_id", post.id),
      supabase.from("comments").select("content").eq("post_id", post.id),
    ]);
    setLikeCount(likes.count ?? 0);
    setReshareCount(reshares.count ?? 0);
    const regularCount = (comments.data ?? []).filter((c) => isRegularComment(c.content)).length;
    setCommentCount(regularCount);
    setLiked(!!likes.data?.some((d) => d.user_id === user?.id));
    setReshared(!!reshares.data?.some((d) => d.user_id === user?.id));
  };

  useEffect(() => {
    refreshCounts();
    const ch = supabase
      .channel(`post-${post.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "likes", filter: `post_id=eq.${post.id}` },
        refreshCounts,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "reshares", filter: `post_id=eq.${post.id}` },
        refreshCounts,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "comments", filter: `post_id=eq.${post.id}` },
        refreshCounts,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id, user?.id]);

  const toggleLike = async () => {
    if (!user) return;
    if (liked) {
      setLiked(false);
      setLikeCount((c) => Math.max(0, c - 1));
      await supabase.from("likes").delete().eq("user_id", user.id).eq("post_id", post.id);
    } else {
      setLiked(true);
      setLikeCount((c) => c + 1);
      try {
        playSound("flick_reaction");
      } catch {}
      const { error } = await supabase.from("likes").insert({ user_id: user.id, post_id: post.id });
      if (error) {
        setLiked(false);
        setLikeCount((c) => Math.max(0, c - 1));
        return;
      }
      if (post.author?.id && post.author.id !== user.id) {
        const actorName = profile?.display_name || user.user_metadata?.display_name || user.user_metadata?.full_name || "Someone";
        const actorHandle = profile?.handle || user.user_metadata?.handle || "user";
        const actorAvatar = profile?.avatar_url || user.user_metadata?.avatar_url || null;

        notify({
          kind: "like",
          title: `${actorName} liked your flick`,
          message: post.content?.slice(0, 80) ?? "Your flick received a like reaction",
          actor: {
            id: user.id,
            display_name: actorName,
            handle: actorHandle,
            avatar_url: actorAvatar,
          },
          data: { post_id: post.id },
          recipients: [post.author.id],
          url: `/post/${post.id}`,
          dedupe_id: `like:${user.id}:${post.id}`,
        });
      }
    }
  };

  const toggleReshare = async () => {
    if (!user) return;
    if (reshared) {
      setReshared(false);
      setReshareCount((c) => Math.max(0, c - 1));
      await supabase.from("reshares").delete().eq("user_id", user.id).eq("post_id", post.id);
    } else {
      setReshared(true);
      setReshareCount((c) => c + 1);
      try {
        playSound("message_sent");
      } catch {}
      await supabase.from("reshares").insert({ user_id: user.id, post_id: post.id });
    }
  };

  const fetchCommentsForPost = async (): Promise<Comment[]> => {
    try {
      const { data: rawComments, error } = await supabase
        .from("comments")
        .select("id, post_id, author_id, content, created_at")
        .eq("post_id", post.id)
        .order("created_at", { ascending: true });

      if (error) {
        console.error("Error loading comments:", error);
        return [];
      }
      if (!rawComments || rawComments.length === 0) {
        return [];
      }

      const authorIds = Array.from(new Set(rawComments.map((c) => c.author_id).filter(Boolean)));
      const profileMap: Record<string, { handle: string; display_name: string; avatar_url: string | null }> = {};

      if (authorIds.length > 0) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .in("id", authorIds);

        (profiles || []).forEach((p) => {
          profileMap[p.id] = {
            handle: p.handle || "user",
            display_name: p.display_name || "User",
            avatar_url: p.avatar_url || null,
          };
        });
      }

      return rawComments
        .filter((c) => isRegularComment(c.content))
        .map((c) => ({
          id: c.id,
          content: c.content,
          created_at: c.created_at,
          author_id: c.author_id,
          author: profileMap[c.author_id] || {
            handle: "user",
            display_name: "User",
            avatar_url: null,
          },
        }));
    } catch (e) {
      console.error("Failed to load comments:", e);
      return [];
    }
  };

  const openComments = async () => {
    setShowComments(true);
    setLoadingComments(true);
    const loaded = await fetchCommentsForPost();
    setComments(loaded);
    setLoadingComments(false);
  };

  const sendComment = async () => {
    if (!user || !draft.trim() || sendingComment) return;
    const c = draft.trim();
    setPendingCommentDraft(c);
    setSendingComment(true);
    setDraft("");

    try {
      try {
        playSound("message_sent");
      } catch {}

      const { data: insertedComment, error } = await supabase
        .from("comments")
        .insert({ post_id: post.id, author_id: user.id, content: c })
        .select("id")
        .maybeSingle();

      if (error) {
        toast.error("Failed to post comment");
        setDraft(c);
        return;
      }

      setCommentCount((prev) => prev + 1);

      if (post.author?.id && post.author.id !== user.id) {
        const actorName =
          profile?.display_name ||
          user.user_metadata?.display_name ||
          user.user_metadata?.full_name ||
          "Someone";
        const actorHandle = profile?.handle || user.user_metadata?.handle || "user";
        const actorAvatar = profile?.avatar_url || user.user_metadata?.avatar_url || null;

        notify({
          kind: "comment",
          title: `${actorName} commented on your flick`,
          message: c.slice(0, 100),
          actor: {
            id: user.id,
            display_name: actorName,
            handle: actorHandle,
            avatar_url: actorAvatar,
          },
          data: { post_id: post.id, comment_id: insertedComment?.id ?? null },
          recipients: [post.author.id],
          url: `/post/${post.id}`,
          dedupe_id: `comment:${user.id}:${insertedComment?.id || `${post.id}:${c.slice(0, 20)}`}`,
        });
      }

      const reloaded = await fetchCommentsForPost();
      setComments(reloaded);
    } finally {
      setSendingComment(false);
      setPendingCommentDraft(null);
    }
  };

  const deleteComment = async (commentId: string) => {
    if (!user) return;
    try {
      const { error } = await supabase
        .from("comments")
        .delete()
        .eq("id", commentId)
        .eq("author_id", user.id);

      if (error) throw error;
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      setCommentCount((prev) => Math.max(0, prev - 1));
      toast.success("Comment deleted");
    } catch (err: any) {
      toast.error(err.message || "Failed to delete comment");
    }
  };

  const mediaSrc = post.media_url ?? post.image_url;
  const dlName = mediaSrc ? mediaSrc.split("/").pop() || "flick-media" : "flick-media";

  if (deleted) return null;

  return (
    <>
      <motion.article
        layout
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 26 }}
        whileHover={{ y: isStudio ? -3 : -2 }}
        onClick={() => navigate(`/post/${post.id}`)}
        className={
          isStudio
            ? "studio-card p-3.5 sm:p-5 transition flex flex-col gap-3.5 cursor-pointer overflow-x-clip max-w-full"
            : isGraffiti
              ? "graffiti-card p-3.5 sm:p-5 my-3 mx-2 sm:mx-0 flex gap-3 cursor-pointer overflow-x-clip max-w-full"
              : isScrapbook
                ? "scrapbook-card p-3.5 sm:p-5 my-3 mx-2 sm:mx-0 flex gap-3 cursor-pointer overflow-x-clip max-w-full"
                : "px-4 py-4 border-b border-border hover:bg-secondary/20 transition flex gap-3.5 cursor-pointer overflow-x-clip max-w-full"
        }
      >
        {isStudio ? (
          <div className="flex items-center gap-3">
            <Link
              to={post.author?.handle ? `/u/${post.author.handle}` : "#"}
              onClick={(e) => e.stopPropagation()}
              className="shrink-0"
            >
              <Avatar url={post.author?.avatar_url} name={post.author?.display_name} size={50} />
            </Link>
            <div className="min-w-0 flex-1">
              <Link
                to={post.author?.handle ? `/u/${post.author.handle}` : "#"}
                onClick={(e) => e.stopPropagation()}
                className="font-bold text-[16px] leading-tight text-foreground hover:underline flex items-center gap-1.5 truncate"
              >
                <span className="truncate">{post.author?.display_name ?? "Unknown"}</span>
                {isUserVerified(post.author?.id) && <FlickVerifiedBadge size={15} />}
                {authorTopRank && <TopFlickerBadge rank={authorTopRank} size="sm" />}
              </Link>
              <div className="text-[13px] text-muted-foreground truncate leading-tight mt-0.5">
                @{post.author?.handle} · {formatDistanceToNowStrict(new Date(post.created_at))}
              </div>
            </div>
            {isAuthor && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteOpen(true);
                }}
                className="p-2 rounded-full text-muted-foreground hover:text-destructive hover:bg-secondary transition"
                title="Delete this flick"
                aria-label="Delete this flick"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setActionsOpen(true);
              }}
              className="p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary transition"
              aria-label="More"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
          </div>
        ) : (
          <Link
            to={post.author?.handle ? `/u/${post.author.handle}` : "#"}
            onClick={(e) => e.stopPropagation()}
            className="shrink-0"
          >
            <Avatar url={post.author?.avatar_url} name={post.author?.display_name} size={52} />
          </Link>
        )}
        <div className="flex-1 min-w-0">
          {isPinned && (
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground mb-1">
              <Pin className="w-3.5 h-3.5 text-snap" />
              <span>Pinned</span>
            </div>
          )}
          {!isStudio && (
            <div className="flex items-center gap-1.5 text-[15.5px]">
              <Link
                to={post.author?.handle ? `/u/${post.author.handle}` : "#"}
                className={`truncate hover:underline flex items-center gap-1.5 ${
                  isGraffiti
                    ? "graffiti-poster-label text-[17px] tracking-wide font-normal"
                    : "font-bold"
                }`}
              >
                <span>{post.author?.display_name ?? "Unknown"}</span>
                {isUserVerified(post.author?.id) && <FlickVerifiedBadge size={15} />}
                {authorTopRank && <TopFlickerBadge rank={authorTopRank} size="sm" />}
              </Link>
              <span className="text-[13px] text-muted-foreground truncate">@{post.author?.handle}</span>
              <span className="text-muted-foreground">·</span>
              <span className="text-[13px] text-muted-foreground shrink-0">
                {formatDistanceToNowStrict(new Date(post.created_at))}
              </span>
              {isAuthor && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDeleteOpen(true);
                  }}
                  className="ml-auto p-1.5 text-muted-foreground hover:text-destructive transition"
                  title="Delete this flick"
                  aria-label="Delete this flick"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setActionsOpen(true);
                }}
                className={`${isAuthor ? "ml-1" : "ml-auto"} p-1.5 text-muted-foreground hover:text-foreground`}
                aria-label="More"
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>
            </div>
          )}
          {hasMutedWord && !revealMuted ? (
            <div className="my-2 p-3 rounded-2xl bg-secondary/60 border border-border/80 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-muted-foreground">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>This flick contains a muted keyword</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRevealMuted(true);
                }}
                className="px-2.5 py-1 rounded-full bg-secondary hover:bg-secondary/80 font-bold text-[11px] text-foreground border border-border"
              >
                Reveal
              </button>
            </div>
          ) : (
            (() => {
              const bulletin = parseInstitutionalNewsPost(cleanText);
              if (bulletin) {
                const followingCat = isFollowingCategory(bulletin.category);
                return (
                  <div className="mt-1.5 pt-2 border-t border-border/60 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 text-[11px] font-mono flex-wrap min-w-0">
                        <span
                          className="inline-flex items-center gap-1 font-bold uppercase tracking-wider"
                          style={{ color: bulletin.accentHex }}
                        >
                          <Building2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{bulletin.institutionName}</span>
                        </span>
                        <span className="text-muted-foreground">·</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/explore?tab=news&cat=${bulletin.category}`);
                          }}
                          className="text-foreground/85 hover:text-snap font-semibold transition"
                        >
                          {bulletin.categoryLabel}
                        </button>
                        {bulletin.urgency === "breaking" && (
                          <>
                            <span className="text-muted-foreground">·</span>
                            <span className="text-rose-400 font-bold uppercase tracking-wider">
                              Breaking Notice
                            </span>
                          </>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleFollowCategory(bulletin.category);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition shrink-0 ${
                          followingCat
                            ? "bg-secondary text-foreground border border-border hover:bg-secondary/80"
                            : "bg-snap/15 text-snap hover:bg-snap/25 border border-snap/30"
                        }`}
                      >
                        {followingCat ? "Following Topic" : "+ Follow Topic"}
                      </button>
                    </div>
                    <h4 className="font-display text-base sm:text-lg font-bold leading-snug text-foreground">
                      {bulletin.headline}
                    </h4>
                    {bulletin.body && (
                      <PostText
                        text={bulletin.body}
                        className="text-sm text-foreground/90 whitespace-pre-wrap break-anywhere leading-relaxed"
                      />
                    )}
                  </div>
                );
              }
              return cleanText ? (
                <PostText text={cleanText} className="mt-1.5 text-[16px] leading-[1.52] whitespace-pre-wrap break-anywhere" />
              ) : null;
            })()
          )}
          {postMeta.quotedPostId && (
            <QuotedPostPreview postId={postMeta.quotedPostId} />
          )}
          {postMeta.replyPolicy !== "everyone" && (
            <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              {postMeta.replyPolicy === "none" ? (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Replies turned off</span>
                </>
              ) : (
                <>
                  <Users className="w-3 h-3" />
                  <span>Only people followed can reply</span>
                </>
              )}
            </div>
          )}
          {socialEmbed && (
            <div className="mt-2.5">
              <SocialEmbedCard embed={socialEmbed} />
            </div>
          )}
          {mediaSrc && (
            <div className="mt-3 relative group">
              {post.media_type === "video" && (
                <div
                  className="relative"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    toggleVideo();
                  }}
                >
                  <video
                    ref={videoRef}
                    src={mediaSrc}
                    muted={muted}
                    loop
                    playsInline
                    preload="metadata"
                    className={`rounded-2xl w-full bg-black no-controls ${
                      isStudio ? "aspect-[4/3] object-cover" : "border border-border max-h-[520px]"
                    }`}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                  />
                  {!playing && (
                    <div className="absolute inset-0 grid place-items-center pointer-events-none">
                      <div className="bg-black/55 rounded-full p-4 backdrop-blur">
                        <Play className="w-8 h-8 text-white fill-white/90" />
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = videoPlaybackManager.toggleMute(post.id);
                      setMuted(next);
                    }}
                    className="absolute bottom-2 right-2 bg-background/80 backdrop-blur rounded-full p-2 border border-border"
                    aria-label={muted ? "Unmute" : "Mute"}
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>
              )}
              {post.media_type === "audio" && (
                <div className="rounded-2xl border border-border bg-card p-3">
                  <VoiceMessage
                    src={mediaSrc}
                    senderName={post.author?.display_name || (post.author?.handle ? `@${post.author.handle}` : "Voice Post")}
                    senderAvatar={post.author?.avatar_url}
                  />
                </div>
              )}
              {(post.media_type === "image" || (!post.media_type && post.image_url)) && (
                <div className="relative">
                  <img
                    src={mediaSrc}
                    alt={postMeta.altText || ""}
                    className={`rounded-2xl w-full object-cover ${
                      isStudio ? "aspect-[4/3]" : "border border-border max-h-[520px]"
                    }`}
                    loading="lazy"
                  />
                  {postMeta.altText && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowAltPopover((v) => !v);
                        }}
                        className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/80 text-white text-[10px] font-bold tracking-wider hover:bg-black transition"
                        aria-label="Image description"
                      >
                        ALT
                      </button>
                      {showAltPopover && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute bottom-9 left-2 right-2 sm:right-auto sm:max-w-xs p-3 rounded-xl bg-black/95 border border-white/15 text-white text-xs leading-relaxed shadow-xl z-20"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-snap">
                              Image description
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowAltPopover(false)}
                              className="text-white/70 hover:text-white"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <p>{postMeta.altText}</p>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  void downloadMedia(mediaSrc, dlName);
                }}
                className="absolute top-2 right-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition bg-background/80 backdrop-blur rounded-full p-2 border border-border"
                aria-label="Download"
              >
                <Download className="w-4 h-4" />
              </button>
            </div>
          )}
          {/* Community Context Notes (shown when present or adding) */}
          <CommunityNoteBox
            postId={post.id}
            showComposer={showNoteComposer}
            onCloseComposer={() => setShowNoteComposer(false)}
          />

          {/* Verification badge on its own compact row so action icons never crowd or clip */}
          {factVerdict && (
            <div className="mt-2.5 flex items-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFactCheckOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold transition max-w-full ${getVerdictBadgeStyle(factVerdict.verdict)}`}
                title={`${factVerdict.label} (${factVerdict.sourceCount} sources)`}
                aria-label="View verification result"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{factVerdict.label}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1.5 mt-3 pt-1.5 border-t border-border/35 text-muted-foreground text-[13px] min-w-0 max-w-full">
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-wrap">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/post/${post.id}`);
                }}
                className="flex items-center gap-1 p-1.5 rounded-lg hover:bg-secondary/60 hover:text-snap transition shrink-0"
                title="View full flick and replies"
              >
                <MessageCircle className="w-[18px] h-[18px] sm:w-[19px] sm:h-[19px]" />
                {commentCount > 0 && <span className="tabular-nums">{commentCount}</span>}
              </button>
              <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  onClick={() => setShowRepostMenu((v) => !v)}
                  className={`flex items-center gap-1 p-1.5 rounded-lg hover:bg-secondary/60 transition ${reshared ? "text-emerald-500 dark:text-emerald-400" : "hover:text-emerald-500 dark:hover:text-emerald-400"}`}
                  title="Repost or quote"
                >
                  <Repeat2 className="w-[18px] h-[18px] sm:w-[19px] sm:h-[19px]" />
                  {reshareCount > 0 && <span className="tabular-nums">{reshareCount}</span>}
                </button>
                {showRepostMenu && (
                  <div className="absolute left-0 bottom-9 z-30 w-36 rounded-xl bg-card border border-border shadow-xl p-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowRepostMenu(false);
                        void toggleReshare();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-foreground hover:bg-secondary transition"
                    >
                      <Repeat2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{reshared ? "Undo repost" : "Repost"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRepostMenu(false);
                        window.dispatchEvent(
                          new CustomEvent("flick:open-post-modal", {
                            detail: {
                              mode: "flick",
                              quotedPost: {
                                id: post.id,
                                content: post.content,
                                image_url: post.image_url,
                                media_url: post.media_url,
                                media_type: post.media_type,
                                created_at: post.created_at,
                                author: post.author,
                              },
                            },
                          })
                        );
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-foreground hover:bg-secondary transition"
                    >
                      <Quote className="w-3.5 h-3.5 text-snap" />
                      <span>Quote</span>
                    </button>
                  </div>
                )}
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLike();
                }}
                className={`flex items-center gap-1 p-1.5 rounded-lg hover:bg-secondary/60 transition shrink-0 ${liked ? "text-snap" : "hover:text-snap"}`}
                aria-label="Like"
              >
                <Heart className={`w-[18px] h-[18px] sm:w-[19px] sm:h-[19px] ${liked ? "fill-current" : ""}`} />
                {likeCount > 0 && <span className="tabular-nums">{likeCount}</span>}
              </button>
              <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                <Reactions postId={post.id} authorId={post.author?.id} postContent={cleanText} />
              </div>

              {/* Flick Genuine Views Counter */}
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/post/${post.id}`);
                }}
                className="hidden sm:flex items-center gap-1 p-1.5 rounded-lg text-muted-foreground hover:text-foreground transition cursor-pointer select-none shrink-0"
                title={`${viewCount} views on this flick`}
              >
                <Eye className="w-[17px] h-[17px] text-muted-foreground/80" />
                <span className="text-[12.5px] font-semibold tabular-nums">{formatFlickViews(viewCount)}</span>
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 pr-0.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIntelOpen(true);
                }}
                className="flex items-center justify-center p-1.5 rounded-lg hover:bg-secondary/60 hover:text-snap transition"
                title="Where is this post from?"
                aria-label="Find where this post is from"
              >
                <GitBranch className="w-[18px] h-[18px]" />
              </button>

              <button
                onClick={handleToggleBookmark}
                className={`flex items-center justify-center p-1.5 rounded-lg hover:bg-secondary/60 transition ${
                  bookmarked ? "text-snap" : "hover:text-snap"
                }`}
                title={bookmarked ? "Saved to bookmarks" : "Save to bookmarks"}
                aria-label={bookmarked ? "Bookmarked" : "Bookmark"}
              >
                <Bookmark className={`w-[18px] h-[18px] ${bookmarked ? "fill-snap" : ""}`} />
              </button>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setShareOpen(true);
                }}
                className="flex items-center justify-center p-1.5 rounded-lg hover:bg-secondary/60 hover:text-snap transition"
                aria-label="Share flick"
              >
                <Share2 className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>
        </div>
        <ShareSheet
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          postId={post.id}
          postPreview={cleanText || "Check this flick"}
        />
        <PostActions
          postId={post.id}
          mediaUrl={mediaSrc}
          mediaType={post.media_type}
          open={actionsOpen}
          onClose={() => setActionsOpen(false)}
          onShare={() => setShareOpen(true)}
          isAuthor={isAuthor}
          onDelete={() => setConfirmDeleteOpen(true)}
          authorId={post.author?.id}
          authorHandle={post.author?.handle}
          postContent={cleanText}
          onOpenIntelTree={() => setIntelOpen(true)}
          onOpenFactCheck={() => setFactCheckOpen(true)}
          onToggleContextNote={() => setShowNoteComposer((v) => !v)}
        />
        <PostFactCheckModal
          open={factCheckOpen}
          onClose={() => setFactCheckOpen(false)}
          postId={post.id}
          content={cleanText}
          authorHandle={post.author?.handle}
          mediaUrl={mediaSrc}
        />
        <PostIntelTreeModal
          open={intelOpen}
          onClose={() => setIntelOpen(false)}
          target={{
            postId: post.id,
            content: cleanText,
            authorId: post.author?.id,
            authorName: post.author?.display_name,
            authorHandle: post.author?.handle,
            mediaUrl: mediaSrc,
            mediaType: post.media_type,
            createdAt: post.created_at,
          }}
        />
      </motion.article>

      {/* Delete Reconfirmation Modal */}
      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {confirmDeleteOpen && (
              <div
                className="fixed inset-0 z-[160] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteOpen(false);
                }}
              >
                <motion.div
                  initial={{ scale: 0.94, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.94, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-sm bg-card border border-border rounded-3xl p-6 shadow-2xl space-y-4"
                >
                  <div className="w-12 h-12 rounded-2xl bg-destructive/15 text-destructive grid place-items-center mx-auto">
                    <Trash2 className="w-6 h-6" />
                  </div>
                  <div className="text-center space-y-1">
                    <h3 className="font-display text-lg font-bold">Delete this flick?</h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      This flick and all of its comments and reactions will be permanently deleted. This action cannot be undone.
                    </p>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDeleteOpen(false)}
                      className="flex-1 py-2.5 rounded-xl bg-secondary text-foreground text-xs font-semibold hover:bg-secondary/70 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={handleDeletePost}
                      className="flex-1 py-2.5 rounded-xl bg-destructive text-destructive-foreground text-xs font-bold hover:brightness-110 transition disabled:opacity-50"
                    >
                      {deleting ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      <AnimatePresence>
        {showComments && (
          <CommentSheet
            postId={post.id}
            postAuthor={post.author}
            postSnippet={cleanText}
            comments={comments}
            loading={loadingComments}
            sending={sendingComment}
            pendingDraft={pendingCommentDraft}
            draft={draft}
            setDraft={setDraft}
            onSend={sendComment}
            onDeleteComment={deleteComment}
            onReload={async () => {
              const loaded = await fetchCommentsForPost();
              setComments(loaded);
            }}
            onClose={() => setShowComments(false)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function CommentSheet({
  postId,
  postAuthor,
  postSnippet,
  comments,
  loading,
  sending,
  pendingDraft,
  draft,
  setDraft,
  onSend,
  onDeleteComment,
  onReload,
  onClose,
}: {
  postId: string;
  postAuthor?: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
  postSnippet?: string;
  comments: Comment[];
  loading: boolean;
  sending?: boolean;
  pendingDraft?: string | null;
  draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>> | ((s: string) => void);
  onSend: () => void;
  onDeleteComment: (commentId: string) => void;
  onReload: () => void;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Subscribe to real-time comments on this specific post
  useEffect(() => {
    const ch = supabase
      .channel(`comments-rt-${postId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "comments", filter: `post_id=eq.${postId}` },
        () => {
          onReload();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  // Scroll to bottom when comments list updates
  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [comments.length]);

  const [showFullEmoji, setShowFullEmoji] = useState(false);
  const QUICK_EMOJIS = ["😂", "🤣", "🔥", "❤️", "😍", "👏", "💀", "🙌", "💯"] as const;

  const handleAddEmoji = (emoji: string) => {
    setDraft(draft ? `${draft} ${emoji}` : emoji);
    inputRef.current?.focus();
  };

  const handleReplyTo = (handle: string) => {
    setDraft(draft ? `${draft} @${handle} ` : `@${handle} `);
    inputRef.current?.focus();
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
      className="fixed inset-0 z-[150] bg-black/75 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-6"
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-lg bg-card rounded-t-3xl md:rounded-3xl border border-border max-h-[85dvh] h-[600px] min-h-0 flex flex-col shadow-2xl overflow-hidden isolate"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border bg-card/95 backdrop-blur">
          <div>
            <h3 className="font-display font-bold text-base flex items-center gap-2">
              <span>Comments</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-secondary text-muted-foreground font-semibold">
                {comments.length}
              </span>
            </h3>
            {postAuthor && (
              <p className="text-xs text-muted-foreground truncate max-w-xs mt-0.5">
                Flick by <span className="font-semibold text-foreground">@{postAuthor.handle}</span>
                {postSnippet ? ` · "${postSnippet.slice(0, 35)}${postSnippet.length > 35 ? "…" : ""}"` : ""}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-secondary text-muted-foreground hover:text-foreground transition"
            aria-label="Close comments"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Comments Feed */}
        <div ref={scrollContainerRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
          {loading && comments.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin text-snap" />
              <span className="text-xs font-medium">Loading comments…</span>
            </div>
          ) : comments.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-secondary/80 grid place-items-center text-2xl">
                💬
              </div>
              <p className="font-semibold text-foreground text-sm">No comments yet</p>
              <p className="text-xs max-w-xs leading-relaxed">
                Be the first to join the conversation, laugh, or react to this flick!
              </p>
            </div>
          ) : (
            comments.map((c) => {
              const isCommentAuthor = !!user && c.author_id === user.id;
              return (
                <div key={c.id} className="flex items-start gap-3 text-sm group">
                  <Link
                    to={c.author?.handle ? `/u/${c.author.handle}` : "#"}
                    onClick={onClose}
                    className="shrink-0 mt-0.5"
                  >
                    <Avatar url={c.author?.avatar_url} name={c.author?.display_name} size={36} />
                  </Link>

                  <div className="flex-1 min-w-0 bg-secondary/30 hover:bg-secondary/40 transition rounded-2xl p-3 border border-border/40">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <Link
                        to={c.author?.handle ? `/u/${c.author.handle}` : "#"}
                        onClick={onClose}
                        className="font-bold text-xs truncate hover:underline flex items-center gap-1"
                      >
                        <span>{c.author?.display_name ?? "User"}</span>
                        {isUserVerified(c.author_id) && <FlickVerifiedBadge size={12} />}
                      </Link>
                      <span className="text-[11px] text-muted-foreground shrink-0">
                        {formatDistanceToNowStrict(new Date(c.created_at))}
                      </span>
                    </div>

                    <p className="text-xs text-foreground/95 whitespace-pre-wrap break-words leading-relaxed">
                      {c.content}
                    </p>

                    {/* Comment action footer */}
                    <div className="flex items-center gap-3 mt-2 pt-1 border-t border-border/30 text-[11px] text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => handleReplyTo(c.author?.handle || "user")}
                        className="flex items-center gap-1 hover:text-snap font-medium transition"
                      >
                        <CornerDownRight className="w-3 h-3" />
                        <span>Reply</span>
                      </button>

                      {isCommentAuthor && (
                        <button
                          type="button"
                          onClick={() => onDeleteComment(c.id)}
                          className="flex items-center gap-1 text-muted-foreground/60 hover:text-destructive transition ml-auto"
                          title="Delete your comment"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {/* Subtle Instant Loading Spinner & Skeleton State for Pending Comment */}
          <AnimatePresence>
            {sending && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.18 }}
                className="flex gap-3 text-sm p-3 rounded-2xl bg-snap/[0.04] border border-snap/30"
              >
                <div className="relative shrink-0">
                  <Avatar url={user?.user_metadata?.avatar_url} name={user?.user_metadata?.display_name || user?.email} size={36} />
                  <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-background border border-border grid place-items-center shadow-sm">
                    <Loader2 className="w-2.5 h-2.5 animate-spin text-snap" />
                  </span>
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="font-bold text-foreground">
                      {user?.user_metadata?.display_name || "You"}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-snap font-medium">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      <span>Posting…</span>
                    </span>
                  </div>
                  {pendingDraft ? (
                    <p className="text-sm text-foreground/80 break-words leading-relaxed">
                      {pendingDraft}
                    </p>
                  ) : (
                    <div className="space-y-1 pt-1">
                      <div className="h-3 bg-muted/60 rounded w-3/4 animate-pulse" />
                      <div className="h-3 bg-muted/40 rounded w-1/2 animate-pulse" />
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Quick Reactions & Laugh Emojis Bar with More Button */}
        <div className="shrink-0 px-4 py-2 bg-card border-t border-border/60 flex items-center gap-1.5 overflow-x-auto no-scrollbar relative">
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1">
            React:
          </span>
          {QUICK_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => handleAddEmoji(emoji)}
              className="text-lg p-1 hover:scale-125 active:scale-95 transition-transform shrink-0"
              title={`Add ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowFullEmoji((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold transition ml-auto shrink-0 ${
              showFullEmoji
                ? "bg-snap text-snap-foreground"
                : "bg-secondary text-foreground hover:bg-secondary/70 border border-border"
            }`}
            title="Browse all emojis"
          >
            <Smile className="w-3.5 h-3.5" />
            <span>More</span>
          </button>
        </div>

        {/* Full Emoji Picker Popover */}
        <AnimatePresence>
          {showFullEmoji && (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="p-2 border-t border-border bg-card flex justify-center"
            >
              <FullEmojiPicker
                onSelectEmoji={(emoji) => {
                  handleAddEmoji(emoji);
                }}
                onClose={() => setShowFullEmoji(false)}
                height={280}
                width="100%"
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Comment Composer Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSend();
          }}
          className="shrink-0 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border bg-card flex items-center gap-2"
        >
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a comment or laugh… 😂"
            className="flex-1 bg-secondary/60 hover:bg-secondary/90 focus:bg-background border border-border rounded-full px-4 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-snap/50 transition placeholder:text-muted-foreground/70"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="w-10 h-10 rounded-full bg-snap text-snap-foreground grid place-items-center hover:brightness-110 active:scale-95 transition disabled:opacity-40 disabled:pointer-events-none shrink-0 shadow-sm"
            title="Post comment"
          >
            {sending ? (
              <Loader2 className="w-4 h-4 animate-spin text-black" />
            ) : (
              <Send className="w-4 h-4" />
            )}
          </button>
        </form>
      </motion.div>
    </motion.div>,
    document.body
  );
}
