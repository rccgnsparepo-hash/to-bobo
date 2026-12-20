import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { formatDistanceToNowStrict } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "@/components/Avatar";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { parsePostMeta } from "@/lib/postMeta";
import { parseInstitutionalNewsPost } from "@/lib/institutionalNews";

export interface QuotedPostData {
  id: string;
  content: string;
  image_url: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  author: {
    id: string;
    handle: string;
    display_name: string;
    avatar_url: string | null;
  } | null;
}

interface QuotedPostPreviewProps {
  postId?: string;
  post?: QuotedPostData | null;
  compact?: boolean;
  clickable?: boolean;
}

const quotedCache = new Map<string, QuotedPostData | null>();

export function QuotedPostPreview({
  postId,
  post: initialPost,
  compact = false,
  clickable = true,
}: QuotedPostPreviewProps) {
  const navigate = useNavigate();
  const [post, setPost] = useState<QuotedPostData | null>(initialPost ?? null);
  const [loading, setLoading] = useState(!initialPost && Boolean(postId));

  useEffect(() => {
    if (initialPost) {
      setPost(initialPost);
      setLoading(false);
      return;
    }
    if (!postId) {
      setPost(null);
      setLoading(false);
      return;
    }
    if (quotedCache.has(postId)) {
      setPost(quotedCache.get(postId) ?? null);
      setLoading(false);
      return;
    }

    let alive = true;
    setLoading(true);
    const loadQuoted = async () => {
      try {
        const { data } = await supabase
          .from("posts")
          .select(
            "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey(id, handle, display_name, avatar_url)"
          )
          .eq("id", postId)
          .maybeSingle();

        if (!alive) return;
        const row = (data as unknown as QuotedPostData) || null;
        if (row?.content?.startsWith("[FLICK_ANON|")) {
          quotedCache.set(postId, null);
          setPost(null);
        } else {
          quotedCache.set(postId, row);
          setPost(row);
        }
      } catch {
        // ignore transient errors
      } finally {
        if (alive) setLoading(false);
      }
    };
    void loadQuoted();

    return () => {
      alive = false;
    };
  }, [postId, initialPost]);

  if (loading) {
    return (
      <div className="mt-2.5 rounded-2xl border border-border/80 bg-secondary/30 p-3 space-y-2 animate-pulse">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-full bg-muted/60" />
          <div className="h-3 w-28 rounded bg-muted/60" />
        </div>
        <div className="h-3 w-4/5 rounded bg-muted/40" />
      </div>
    );
  }

  if (!post) {
    if (!postId) return null;
    return (
      <div className="mt-2.5 rounded-2xl border border-border/70 bg-secondary/25 px-3 py-2.5 text-xs text-muted-foreground">
        Original flick is unavailable.
      </div>
    );
  }

  const parsed = parsePostMeta(post.content);
  const bulletin = parseInstitutionalNewsPost(parsed.text);
  const displayText = bulletin ? `${bulletin.headline}${bulletin.body ? ` — ${bulletin.body}` : ""}` : parsed.text;
  const mediaSrc = post.media_url ?? post.image_url;

  return (
    <div
      onClick={(e) => {
        if (!clickable) return;
        e.stopPropagation();
        navigate(`/post/${post.id}`);
      }}
      className={`mt-2.5 rounded-2xl border border-border bg-secondary/25 hover:bg-secondary/40 transition overflow-hidden ${
        clickable ? "cursor-pointer" : ""
      }`}
    >
      <div className={compact ? "p-2.5 space-y-1.5" : "p-3 space-y-1.5"}>
        <div className="flex items-center gap-1.5 text-xs min-w-0">
          <Avatar url={post.author?.avatar_url} name={post.author?.display_name} size={18} />
          <span className="font-bold text-foreground truncate flex items-center gap-1">
            <span>{post.author?.display_name ?? "Unknown"}</span>
            {isUserVerified(post.author?.id) && <FlickVerifiedBadge size={11} />}
          </span>
          <span className="text-muted-foreground truncate">@{post.author?.handle ?? "user"}</span>
          <span className="text-muted-foreground shrink-0">·</span>
          <span className="text-muted-foreground shrink-0">
            {formatDistanceToNowStrict(new Date(post.created_at))}
          </span>
        </div>

        {displayText && (
          <p className="text-xs sm:text-sm text-foreground/90 whitespace-pre-wrap break-anywhere line-clamp-3 leading-relaxed">
            {displayText}
          </p>
        )}
      </div>

      {mediaSrc && !compact && (
        <div className="border-t border-border/60 bg-black/40">
          {post.media_type === "video" ? (
            <video
              src={mediaSrc}
              muted
              playsInline
              preload="metadata"
              className="w-full max-h-52 object-cover"
            />
          ) : post.media_type === "image" || (!post.media_type && post.image_url) ? (
            <img
              src={mediaSrc}
              alt={parsed.meta.altText || ""}
              className="w-full max-h-52 object-cover"
              loading="lazy"
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
