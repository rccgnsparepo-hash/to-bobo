import { useEffect, useState, useRef } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  ArrowLeft,
  Heart,
  MessageCircle,
  Repeat2,
  Share2,
  Bookmark,
  Trash2,
  MoreHorizontal,
  Send,
  Eye,
  Smile,
  Volume2,
  VolumeX,
  Play,
  Loader2,
  Quote,
  BookOpen,
  Globe,
  Users,
  Lock,
  GitBranch,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import { Reactions } from "@/components/Reactions";
import { ShareSheet } from "@/components/ShareSheet";
import { PostActions } from "@/components/PostActions";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { TopFlickerBadge } from "@/components/TopFlickerBadge";
import { getUserTopRank } from "@/lib/topFlickers";
import { detectSocialUrl, resolveSocialEmbed, type SocialEmbed } from "@/lib/socialEmbeds";
import { SocialEmbedCard } from "@/components/social/SocialEmbedCard";
import { getFlickViews, recordFlickView, formatFlickViews } from "@/lib/flickViews";
import { AutocorrectBar } from "@/components/common/AutocorrectBar";
import { applyInlineAutocorrect } from "@/lib/autocorrect";
import { FullEmojiPicker } from "@/components/common/FullEmojiPicker";
import { format, formatDistanceToNowStrict } from "date-fns";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import { playSound } from "@/lib/soundEngine";
import { notify } from "@/lib/notify";
import {
  encodePostMeta,
  getReplyPolicyLabel,
  isRegularComment,
  parsePostMeta,
  type ReplyPolicy,
} from "@/lib/postMeta";
import { getFollowedUserIds } from "@/lib/follow";
import { PostText } from "@/components/post/PostText";
import { QuotedPostPreview } from "@/components/post/QuotedPostPreview";
import { CommunityNoteBox } from "@/components/post/CommunityNoteBox";
import { PostIntelTreeModal } from "@/components/post/PostIntelTreeModal";

export type PostDetailData = {
  id: string;
  content: string;
  image_url: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  author_id?: string;
  author: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
};

type CommentRow = {
  id: string;
  content: string;
  created_at: string;
  author_id: string;
  author: { handle: string; display_name: string; avatar_url: string | null } | null;
};

export default function PostDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const [post, setPost] = useState<PostDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentText, setCommentText] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);
  const [pendingCommentText, setPendingCommentText] = useState<string | null>(null);
  const [liked, setLiked] = useState(false);
  const [likeCount, setLikeCount] = useState(0);
  const [reshared, setReshared] = useState(false);
  const [reshareCount, setReshareCount] = useState(0);
  const [bookmarked, setBookmarked] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [socialEmbed, setSocialEmbed] = useState<SocialEmbed | null>(null);
  const [views, setViews] = useState(0);
  const [readerMode, setReaderMode] = useState(false);
  const [authorFollowingIds, setAuthorFollowingIds] = useState<string[]>([]);
  const [showPolicyMenu, setShowPolicyMenu] = useState(false);
  const [showAltPopover, setShowAltPopover] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const commentInputRef = useRef<HTMLTextAreaElement>(null);

  // Load post details & record genuine view
  useEffect(() => {
    if (!id) return;

    let isMounted = true;
    setLoading(true);

    const loadPost = async () => {
      try {
        let postData: PostDetailData | null = null;
        const { data, error } = await supabase
          .from("posts")
          .select("*, author:profiles!posts_author_id_fkey(id, handle, display_name, avatar_url)")
          .eq("id", id)
          .maybeSingle();

        if (data) {
          postData = data as unknown as PostDetailData;
        } else {
          // Fallback if joined query is not resolved
          const { data: rawPost } = await supabase
            .from("posts")
            .select("*")
            .eq("id", id)
            .maybeSingle();

          if (rawPost) {
            let authorObj = null;
            if (rawPost.author_id) {
              const { data: p } = await supabase
                .from("profiles")
                .select("id, handle, display_name, avatar_url")
                .eq("id", rawPost.author_id)
                .maybeSingle();
              authorObj = p;
            }
            postData = { ...rawPost, author: authorObj } as PostDetailData;
          }
        }

        if (!postData) {
          toast.error("Post not found");
          setLoading(false);
          return;
        }

        if (postData.content?.startsWith("[FLICK_ANON|")) {
          if (isMounted) navigate(`/anonymous?drop=${postData.id}`, { replace: true });
          return;
        }

        if (isMounted) {
          setPost(postData);

          // Record genuine view strictly (never counting author viewing own post)
          const genuineViews = recordFlickView(
            postData.id,
            postData.created_at,
            0,
            user?.id,
            postData.author?.id || postData.author_id
          );
          setViews(genuineViews);

          // Check embed
          if (postData.content) {
            const detected = detectSocialUrl(postData.content);
            if (detected) {
              resolveSocialEmbed(detected.url).then((res) => {
                if (res && isMounted) setSocialEmbed(res);
              });
            }
          }
        }
      } catch (err) {
        console.error("Error loading post:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    void loadPost();

    // Load comments with decoupled profiles query to avoid schema relationship errors
    const loadComments = async () => {
      try {
        const { data: rawComments, error } = await supabase
          .from("comments")
          .select("id, content, created_at, author_id")
          .eq("post_id", id)
          .order("created_at", { ascending: true });

        if (error || !rawComments) return;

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

        if (isMounted) {
          const formattedComments: CommentRow[] = rawComments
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
          setComments(formattedComments);
        }
      } catch (e) {
        console.error("Failed to load comments:", e);
      }
    };
    void loadComments();

    // Check likes count & user liked status
    const loadLikes = async () => {
      const { count } = await supabase
        .from("likes")
        .select("id", { count: "exact", head: true })
        .eq("post_id", id);
      if (isMounted) setLikeCount(count ?? 0);

      if (user) {
        const { data: myLike } = await supabase
          .from("likes")
          .select("id")
          .eq("post_id", id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (isMounted) setLiked(!!myLike);

        const { data: myReshare } = await supabase
          .from("reshares")
          .select("id")
          .eq("post_id", id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (isMounted) setReshared(!!myReshare);
      }

      const { count: resharesTotal } = await supabase
        .from("reshares")
        .select("id", { count: "exact", head: true })
        .eq("post_id", id);
      if (isMounted) setReshareCount(resharesTotal ?? 0);
    };
    void loadLikes();

    // Listen for realtime view updates
    const onViewsUpdate = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.postId === id && isMounted) {
        setViews(d.views);
      }
    };
    window.addEventListener("flick:view-count-updated", onViewsUpdate);

    return () => {
      isMounted = false;
      window.removeEventListener("flick:view-count-updated", onViewsUpdate);
    };
  }, [id, user]);

  // Load author's following list when replyPolicy === "following"
  useEffect(() => {
    if (!post?.author?.id) return;
    const { meta } = parsePostMeta(post.content);
    if (meta.replyPolicy !== "following") return;
    void getFollowedUserIds(post.author.id).then((ids) => setAuthorFollowingIds(ids));
  }, [post?.author?.id, post?.content]);

  const updateReplyPolicy = async (nextPolicy: ReplyPolicy) => {
    if (!user || !post || user.id !== post.author?.id) return;
    const parsed = parsePostMeta(post.content);
    const updatedContent = encodePostMeta(parsed.text, {
      ...parsed.meta,
      replyPolicy: nextPolicy,
    });
    const { error } = await supabase
      .from("posts")
      .update({ content: updatedContent })
      .eq("id", post.id)
      .eq("author_id", user.id);

    if (error) {
      toast.error("Could not update reply settings");
      return;
    }
    setPost((prev) => (prev ? { ...prev, content: updatedContent } : prev));
    setShowPolicyMenu(false);
    toast.success(`Replies updated: ${getReplyPolicyLabel(nextPolicy)}`);
  };

  const toggleLike = async () => {
    if (!user || !post) {
      toast.error("Please sign in to like");
      return;
    }
    const nextLiked = !liked;
    setLiked(nextLiked);
    setLikeCount((c) => (nextLiked ? c + 1 : Math.max(0, c - 1)));
    playSound(nextLiked ? "like" : "pop");

    if (nextLiked) {
      const { error } = await supabase.from("likes").insert({ post_id: post.id, user_id: user.id });
      if (error) {
        setLiked(false);
        setLikeCount((c) => Math.max(0, c - 1));
        return;
      }
      if (post.author?.id && post.author.id !== user.id) {
        notify({
          kind: "like",
          title: "New Like",
          message: `${profile?.display_name || "Someone"} liked your flick`,
          actor: {
            id: user.id,
            display_name: profile?.display_name || "User",
            handle: profile?.handle || "user",
            avatar_url: profile?.avatar_url || null,
          },
          data: { post_id: post.id },
          recipients: [post.author.id],
          url: `/post/${post.id}`,
          dedupe_id: `like:${user.id}:${post.id}`,
        });
      }
    } else {
      await supabase.from("likes").delete().eq("post_id", post.id).eq("user_id", user.id);
    }
  };

  const toggleReshare = async () => {
    if (!user || !post) {
      toast.error("Please sign in to reshare");
      return;
    }
    const next = !reshared;
    setReshared(next);
    setReshareCount((c) => (next ? c + 1 : Math.max(0, c - 1)));
    playSound("pop");

    if (next) {
      await supabase.from("reshares").insert({ post_id: post.id, user_id: user.id });
      toast.success("Reposted to your profile!");
    } else {
      await supabase.from("reshares").delete().eq("post_id", post.id).eq("user_id", user.id);
      toast.info("Repost removed");
    }
  };

  const onTypeComment = (v: string, skipAutocorrect = false) => {
    let finalVal = v;
    if (!skipAutocorrect && v.endsWith(" ") && !commentText.endsWith(" ")) {
      const res = applyInlineAutocorrect(v);
      if (res.corrected) {
        finalVal = res.newText;
      }
    }
    setCommentText(finalVal);
  };

  const submitComment = async () => {
    if (!user || !post || !commentText.trim() || submittingComment) return;
    const textToSend = commentText.trim();
    setPendingCommentText(textToSend);
    setSubmittingComment(true);
    setCommentText("");

    try {
      const { data, error } = await supabase
        .from("comments")
        .insert({ post_id: post.id, author_id: user.id, content: textToSend })
        .select("id, content, created_at, author_id")
        .single();

      if (error) throw error;

      const newRow: CommentRow = {
        id: data.id,
        content: data.content,
        created_at: data.created_at,
        author_id: data.author_id,
        author: {
          handle: profile?.handle || "user",
          display_name: profile?.display_name || "User",
          avatar_url: profile?.avatar_url || null,
        },
      };

      setComments((prev) => [...prev, newRow]);
      playSound("message");
      toast.success("Reply sent!");

      if (post.author?.id && post.author.id !== user.id) {
        notify({
          kind: "comment",
          title: "New Reply",
          message: `${profile?.display_name || "Someone"} replied: "${textToSend.slice(0, 50)}"`,
          actor: {
            id: user.id,
            display_name: profile?.display_name || "User",
            handle: profile?.handle || "user",
            avatar_url: profile?.avatar_url || null,
          },
          data: { post_id: post.id, comment_id: data.id },
          recipients: [post.author.id],
          url: `/post/${post.id}`,
          dedupe_id: `comment:${user.id}:${data.id}`,
        });
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to post comment");
      setCommentText(textToSend);
    } finally {
      setSubmittingComment(false);
      setPendingCommentText(null);
    }
  };

  const deleteComment = async (commentId: string) => {
    if (!user) return;
    try {
      await supabase.from("comments").delete().eq("id", commentId).eq("author_id", user.id);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      toast.success("Reply deleted");
    } catch (err: any) {
      toast.error(err.message || "Failed to delete");
    }
  };

  if (loading) {
    return (
      <div className="w-full min-h-screen max-w-4xl mx-auto border-x border-border flex flex-col items-center justify-center p-8 text-muted-foreground gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-snap" />
        <p className="text-sm">Loading flick details…</p>
      </div>
    );
  }

  if (!post) {
    return (
      <div className="w-full min-h-screen max-w-4xl mx-auto border-x border-border flex flex-col items-center justify-center p-8 text-center space-y-4">
        <h2 className="text-xl font-bold">This post does not exist</h2>
        <p className="text-sm text-muted-foreground">It may have been deleted by the author.</p>
        <button
          onClick={() => navigate(-1)}
          className="px-4 py-2 rounded-full bg-snap text-black text-sm font-bold"
        >
          Go Back
        </button>
      </div>
    );
  }

  const mediaSrc = post.media_url ?? post.image_url;
  const authorTopRank = getUserTopRank(post.author?.id);
  const isAuthor = !!user && user.id === post.author?.id;
  const parsedPost = parsePostMeta(post.content);
  const cleanContent = parsedPost.text;
  const postMeta = parsedPost.meta;
  const canReply =
    !user ||
    isAuthor ||
    postMeta.replyPolicy === "everyone" ||
    (postMeta.replyPolicy === "following" && authorFollowingIds.includes(user.id));

  const formattedDate = (() => {
    try {
      const d = new Date(post.created_at);
      return format(d, "h:mm a · MMM d, yyyy");
    } catch {
      return "";
    }
  })();

  return (
    <div className={`w-full min-h-screen max-w-4xl mx-auto border-x border-border bg-background pb-20 ${readerMode ? "px-2 sm:px-6" : ""}`}>
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-background/90 backdrop-blur-md border-b border-border px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <button
            onClick={() => navigate(-1)}
            className="p-2 -ml-2 rounded-full hover:bg-secondary transition text-foreground"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="text-xl font-bold font-display tracking-tight leading-tight">
            {readerMode ? "Reader View" : "Post"}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setReaderMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
            readerMode
              ? "bg-snap text-snap-foreground border-transparent"
              : "bg-secondary text-muted-foreground hover:text-foreground border-border"
          }`}
          title="Toggle distraction-free reading view"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>{readerMode ? "Reading" : "Reader"}</span>
        </button>
      </header>

      {/* Main Full Post Card */}
      <article className="p-4 border-b border-border">
        {/* Author Header */}
        <div className="flex items-center justify-between gap-3 mb-3">
          <Link
            to={post.author?.handle ? `/u/${post.author.handle}` : "#"}
            className="flex items-center gap-3 group min-w-0"
          >
            <Avatar url={post.author?.avatar_url} name={post.author?.display_name} size={48} ring />
            <div className="min-w-0 leading-tight">
              <div className="font-bold text-base flex items-center gap-1.5 truncate group-hover:underline">
                <span>{post.author?.display_name ?? "Unknown"}</span>
                {isUserVerified(post.author?.id) && <FlickVerifiedBadge size={16} />}
                {authorTopRank && <TopFlickerBadge rank={authorTopRank} size="sm" />}
              </div>
              <p className="text-sm text-muted-foreground truncate">@{post.author?.handle ?? "user"}</p>
            </div>
          </Link>

          <button
            onClick={() => setActionsOpen(true)}
            className="p-2 text-muted-foreground hover:text-foreground hover:bg-secondary rounded-full transition"
            aria-label="More options"
          >
            <MoreHorizontal className="w-5 h-5" />
          </button>
        </div>

        {/* Main Post Typography (expanded in Reader Mode) */}
        {cleanContent && (
          <PostText
            text={cleanContent}
            className={`whitespace-pre-wrap break-words font-normal my-3 text-foreground ${
              readerMode
                ? "text-[20px] sm:text-[22px] leading-[1.75] tracking-normal max-w-[60ch]"
                : "text-[19px] sm:text-[21px] leading-relaxed"
            }`}
          />
        )}

        {/* Quoted Post */}
        {postMeta.quotedPostId && (
          <QuotedPostPreview postId={postMeta.quotedPostId} />
        )}

        {/* Social Embed */}
        {socialEmbed && (
          <div className="mt-3 mb-4">
            <SocialEmbedCard embed={socialEmbed} />
          </div>
        )}

        {/* Media / Video / Image */}
        {mediaSrc && (
          <div className="mt-3 mb-4 rounded-2xl overflow-hidden border border-border bg-black max-h-[600px] flex items-center justify-center relative group">
            {post.media_type === "video" ? (
              <div className="relative w-full">
                <video
                  ref={videoRef}
                  src={mediaSrc}
                  muted={muted}
                  loop
                  playsInline
                  controls
                  className="w-full max-h-[580px] object-contain"
                />
              </div>
            ) : post.media_type === "audio" ? (
              <div className="p-4 w-full bg-secondary/50">
                <audio src={mediaSrc} controls className="w-full" />
              </div>
            ) : (
              <div className="relative w-full flex items-center justify-center">
                <img
                  src={mediaSrc}
                  alt={postMeta.altText || "Post media"}
                  className="w-full max-h-[580px] object-contain"
                />
                {postMeta.altText && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowAltPopover((v) => !v)}
                      className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/80 text-white text-[11px] font-bold tracking-wider hover:bg-black transition"
                    >
                      ALT
                    </button>
                    {showAltPopover && (
                      <div className="absolute bottom-12 left-3 right-3 sm:right-auto sm:max-w-sm p-3 rounded-xl bg-black/95 border border-white/15 text-white text-xs leading-relaxed shadow-xl z-20">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-snap mb-1">
                          Image description
                        </div>
                        <p>{postMeta.altText}</p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Community Context Notes */}
        <CommunityNoteBox postId={post.id} expanded />

        {/* Exact Timestamp & Platform Info */}
        <div className="py-3 text-sm text-muted-foreground border-b border-border/60 flex items-center gap-2 flex-wrap">
          <span>{formattedDate}</span>
          <span>·</span>
          <span className="font-medium text-foreground">Flick for Web</span>
        </div>

        {/* Detailed Twitter/X Engagement Analytics Strip */}
        <div className="py-3 px-1 border-b border-border/60 flex items-center gap-5 text-sm flex-wrap">
          {reshareCount > 0 && (
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-foreground">{reshareCount}</span>
              <span className="text-muted-foreground">Reposts</span>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-foreground">{likeCount}</span>
            <span className="text-muted-foreground">Likes</span>
          </div>
          <div className="flex items-center gap-1.5" title="Post views">
            <span className="font-bold text-foreground">{formatFlickViews(views)}</span>
            <span className="text-muted-foreground flex items-center gap-1">
              <Eye className="w-3.5 h-3.5 text-snap" />
              <span>Views</span>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-foreground">{comments.length}</span>
            <span className="text-muted-foreground">Replies</span>
          </div>

          <button
            type="button"
            onClick={() => setIntelOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-snap/15 hover:bg-snap/25 border border-snap/30 text-xs font-semibold text-snap transition cursor-pointer"
            title="Inspect post data tree, metadata & cross-platform sightings"
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span>Data Tree</span>
          </button>

          {isAuthor && (
            <div className="relative ml-auto">
              <button
                type="button"
                onClick={() => setShowPolicyMenu((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary text-xs font-semibold text-muted-foreground hover:text-foreground transition"
              >
                {postMeta.replyPolicy === "everyone" && <Globe className="w-3 h-3" />}
                {postMeta.replyPolicy === "following" && <Users className="w-3 h-3" />}
                {postMeta.replyPolicy === "none" && <Lock className="w-3 h-3" />}
                <span>{getReplyPolicyLabel(postMeta.replyPolicy)}</span>
              </button>
              {showPolicyMenu && (
                <div className="absolute right-0 top-9 z-30 w-52 rounded-xl bg-card border border-border shadow-xl p-1 space-y-0.5">
                  {(["everyone", "following", "none"] as ReplyPolicy[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => void updateReplyPolicy(opt)}
                      className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition ${
                        postMeta.replyPolicy === opt
                          ? "bg-snap/15 text-snap font-bold"
                          : "text-foreground hover:bg-secondary"
                      }`}
                    >
                      {opt === "everyone" && <Globe className="w-3.5 h-3.5" />}
                      {opt === "following" && <Users className="w-3.5 h-3.5" />}
                      {opt === "none" && <Lock className="w-3.5 h-3.5" />}
                      <span>{getReplyPolicyLabel(opt)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Action Icons Row */}
        <div className="py-2.5 px-2 flex items-center justify-around border-b border-border/60 text-muted-foreground">
          {/* Reply */}
          <button
            onClick={() => commentInputRef.current?.focus()}
            className="p-2 rounded-full hover:bg-sky-500/10 hover:text-sky-400 transition flex items-center gap-1.5"
            title="Reply"
          >
            <MessageCircle className="w-5 h-5" />
          </button>

          {/* Repost */}
          <button
            onClick={toggleReshare}
            className={`p-2 rounded-full hover:bg-emerald-500/10 transition flex items-center gap-1.5 ${
              reshared ? "text-emerald-400" : "hover:text-emerald-400"
            }`}
            title="Repost"
          >
            <Repeat2 className="w-5 h-5" />
          </button>

          {/* Quote Post */}
          <button
            type="button"
            onClick={() =>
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
              )
            }
            className="p-2 rounded-full hover:bg-snap/10 hover:text-snap transition flex items-center gap-1.5"
            title="Quote post"
          >
            <Quote className="w-5 h-5" />
          </button>

          {/* Like */}
          <button
            onClick={toggleLike}
            className={`p-2 rounded-full hover:bg-rose-500/10 transition flex items-center gap-1.5 ${
              liked ? "text-rose-500" : "hover:text-rose-500"
            }`}
            title="Like"
          >
            <Heart className={`w-5 h-5 ${liked ? "fill-rose-500" : ""}`} />
          </button>

          {/* Reactions */}
          <Reactions postId={post.id} authorId={post.author?.id} postContent={cleanContent} />

          {/* Bookmark */}
          <button
            onClick={() => {
              setBookmarked(!bookmarked);
              toast.success(bookmarked ? "Bookmark removed" : "Added to Bookmarks");
            }}
            className={`p-2 rounded-full hover:bg-snap/10 transition flex items-center gap-1.5 ${
              bookmarked ? "text-snap" : "hover:text-snap"
            }`}
            title="Bookmark"
          >
            <Bookmark className={`w-5 h-5 ${bookmarked ? "fill-current" : ""}`} />
          </button>

          {/* Share */}
          <button
            onClick={() => setShareOpen(true)}
            className="p-2 rounded-full hover:bg-sky-500/10 hover:text-sky-400 transition"
            title="Share"
          >
            <Share2 className="w-5 h-5" />
          </button>
        </div>

        {/* Reply Composer (respects Reply Controls) */}
        {!canReply ? (
          <div className="mt-4 p-3.5 rounded-2xl bg-secondary/50 border border-border flex items-center gap-2.5 text-xs text-muted-foreground">
            {postMeta.replyPolicy === "none" ? (
              <>
                <Lock className="w-4 h-4 shrink-0" />
                <span>The author turned off replies for this post.</span>
              </>
            ) : (
              <>
                <Users className="w-4 h-4 shrink-0" />
                <span>Only accounts @{post.author?.handle} follows can reply to this post.</span>
              </>
            )}
          </div>
        ) : (
          <div className="pt-4 flex gap-3 items-start">
            <Avatar url={profile?.avatar_url} name={profile?.display_name || user?.email} size={40} />
            <div className="flex-1 min-w-0">
              <textarea
                ref={commentInputRef}
                value={commentText}
                onChange={(e) => onTypeComment(e.target.value)}
                placeholder={`Post your reply to @${post.author?.handle ?? "user"}…`}
                rows={2}
                className="w-full bg-transparent text-base placeholder:text-muted-foreground resize-none focus:outline-none min-h-[50px]"
              />

              {/* Live Inline Auto-Correct Suggestion Bar */}
              <AutocorrectBar
                currentText={commentText}
                onApplyCorrection={(updated) => onTypeComment(updated, true)}
                className="rounded-xl mb-2"
              />

              <div className="flex items-center justify-between border-t border-border/50 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker((v) => !v)}
                  className="p-1.5 text-zinc-400 hover:text-snap rounded-full transition"
                  title="Add emoji"
                >
                  <Smile className="w-5 h-5" />
                </button>

                <button
                  onClick={submitComment}
                  disabled={!commentText.trim() || submittingComment}
                  className="px-4 py-1.5 rounded-full bg-snap text-black text-sm font-bold disabled:opacity-40 hover:brightness-110 active:scale-95 transition flex items-center gap-1.5 shadow"
                >
                  {submittingComment ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Posting…</span>
                    </>
                  ) : (
                    <>
                      <span>Reply</span>
                      <Send className="w-3.5 h-3.5 stroke-[2.5]" />
                    </>
                  )}
                </button>
              </div>

              {showEmojiPicker && (
                <div className="mt-2 flex justify-center border-t border-border pt-2">
                  <FullEmojiPicker
                    onSelectEmoji={(e) => {
                      setCommentText((prev) => prev + e);
                    }}
                    onClose={() => setShowEmojiPicker(false)}
                    height={240}
                    width="100%"
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </article>

      {/* Threaded Comments / Replies Tree */}
      <section className="divide-y divide-border">
        {/* Subtle Instant Loading Spinner & Skeleton State for Pending Reply */}
        <AnimatePresence>
          {submittingComment && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className="p-4 bg-snap/[0.04] border-l-2 border-snap transition flex gap-3"
            >
              <div className="relative shrink-0">
                <Avatar url={profile?.avatar_url} name={profile?.display_name || user?.email} size={40} />
                <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-background border border-border grid place-items-center shadow-sm">
                  <Loader2 className="w-2.5 h-2.5 animate-spin text-snap" />
                </span>
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-bold text-foreground">
                    {profile?.display_name ?? "You"}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    @{profile?.handle ?? "user"}
                  </span>
                  <span className="text-muted-foreground text-xs">·</span>
                  <span className="inline-flex items-center gap-1.5 text-xs text-snap font-medium">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Posting…</span>
                  </span>
                </div>
                {pendingCommentText ? (
                  <p className="text-sm text-foreground/80 whitespace-pre-wrap break-words leading-relaxed">
                    {pendingCommentText}
                  </p>
                ) : (
                  <div className="space-y-1.5 pt-1">
                    <div className="h-3.5 bg-muted/60 rounded w-4/5 animate-pulse" />
                    <div className="h-3.5 bg-muted/40 rounded w-1/2 animate-pulse" />
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {comments.length === 0 && !submittingComment ? (
          <div className="text-center py-12 px-4 text-muted-foreground space-y-2">
            <MessageCircle className="w-10 h-10 mx-auto text-muted-foreground/40 stroke-[1.5]" />
            <h3 className="font-bold text-base text-foreground">No replies yet</h3>
            <p className="text-xs">Be the first to reply to @{post.author?.handle ?? "this flick"}.</p>
          </div>
        ) : (
          comments.map((comment) => {
            const isMyComment = !!user && user.id === comment.author_id;
            return (
              <div key={comment.id} className="p-4 hover:bg-secondary/15 transition flex gap-3">
                <Link to={comment.author?.handle ? `/u/${comment.author.handle}` : "#"}>
                  <Avatar url={comment.author?.avatar_url} name={comment.author?.display_name} size={40} />
                </Link>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-bold text-foreground truncate">
                      {comment.author?.display_name ?? "User"}
                    </span>
                    <span className="text-muted-foreground text-xs truncate">
                      @{comment.author?.handle ?? "user"}
                    </span>
                    <span className="text-muted-foreground text-xs">·</span>
                    <span className="text-muted-foreground text-xs">
                      {formatDistanceToNowStrict(new Date(comment.created_at))}
                    </span>
                    {isMyComment && (
                      <button
                        onClick={() => deleteComment(comment.id)}
                        className="ml-auto p-1 text-muted-foreground hover:text-destructive transition"
                        title="Delete reply"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-foreground whitespace-pre-wrap break-words">
                    {comment.content}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Share Sheet */}
      <ShareSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        postId={post.id}
        postPreview={cleanContent || "Check this flick"}
      />

      {/* Post Actions */}
      <PostActions
        postId={post.id}
        mediaUrl={mediaSrc}
        mediaType={post.media_type}
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        onShare={() => setShareOpen(true)}
        isAuthor={isAuthor}
        authorId={post.author?.id}
        authorHandle={post.author?.handle}
        postContent={cleanContent}
        onDelete={() => {
          navigate("/");
          toast.success("Post deleted");
        }}
      />

      {/* FYOP Animated Post Data Tree & Open-Web Intelligence */}
      <PostIntelTreeModal
        open={intelOpen}
        onClose={() => setIntelOpen(false)}
        target={{
          postId: post.id,
          content: cleanContent,
          authorId: post.author?.id || post.author_id,
          authorName: post.author?.display_name,
          authorHandle: post.author?.handle,
          mediaUrl: mediaSrc,
          mediaType: post.media_type,
          createdAt: post.created_at,
        }}
      />
    </div>
  );
}
