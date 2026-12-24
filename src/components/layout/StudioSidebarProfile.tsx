import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MapPin, Plus } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/supabase/client";
import { getFlickerUserIds, getFollowedUserIds, FOLLOWING_EVENT } from "@/lib/follow";
import { FlickVerifiedBadge } from "@/components/FlickVerifiedBadge";
import { isUserVerified } from "@/lib/verification";
import { openNearbyDiscovery, useUserLocation } from "@/lib/location/userLocation";

type MiniHighlight = {
  id: string;
  image_url: string;
  media_type: string | null;
  caption: string | null;
};

function formatCompact(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function StudioSidebarProfile() {
  const { user, profile } = useAuth();
  const { location } = useUserLocation(user?.id);
  const [postsCount, setPostsCount] = useState(0);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [highlights, setHighlights] = useState<MiniHighlight[]>([]);

  useEffect(() => {
    if (!user?.id) return;
    let alive = true;

    const load = async () => {
      try {
        const [{ count: pCount }, followerIds, followingIds, { data: myStories }] = await Promise.all([
          supabase
            .from("posts")
            .select("id", { count: "exact", head: true })
            .eq("author_id", user.id),
          getFlickerUserIds(user.id).catch(() => []),
          getFollowedUserIds(user.id).catch(() => []),
          supabase
            .from("stories")
            .select("id, image_url, media_type, caption")
            .eq("author_id", user.id)
            .order("created_at", { ascending: false })
            .limit(3),
        ]);

        if (!alive) return;
        setPostsCount(pCount ?? 0);
        setFollowersCount(followerIds.length);
        setFollowingCount(followingIds.length);
        setHighlights((myStories ?? []) as MiniHighlight[]);
      } catch {
        /* ignore offline errors */
      }
    };

    void load();

    const onFollowUpdate = (e: Event) => {
      const custom = e as CustomEvent<{ following?: string[] }>;
      if (custom.detail?.following) {
        setFollowingCount(custom.detail.following.length);
      }
    };
    const onFeedRefresh = () => void load();
    window.addEventListener(FOLLOWING_EVENT, onFollowUpdate);
    window.addEventListener("flick:feed-refresh", onFeedRefresh);

    return () => {
      alive = false;
      window.removeEventListener(FOLLOWING_EVENT, onFollowUpdate);
      window.removeEventListener("flick:feed-refresh", onFeedRefresh);
    };
  }, [user?.id]);

  if (!profile) return null;

  return (
    <div className="hidden xl:flex flex-col items-center text-center pt-2 pb-5 border-b border-border/70 mb-4">
      <Link to="/profile" className="group focus:outline-none">
        <div className="studio-story-ring group-hover:scale-[1.03] transition-transform">
          <div className="p-[2.5px] rounded-full bg-[var(--studio-sidebar,var(--card))]">
            <Avatar url={profile.avatar_url} name={profile.display_name} size={74} />
          </div>
        </div>
      </Link>

      <Link
        to="/profile"
        className="mt-3 font-display font-bold text-[15px] text-foreground hover:text-snap transition truncate max-w-full flex items-center justify-center gap-1"
      >
        <span className="truncate">{profile.display_name}</span>
        {isUserVerified(profile.id) && <FlickVerifiedBadge size={14} />}
      </Link>
      <p className="text-xs text-muted-foreground truncate max-w-full">@{profile.handle}</p>
      <button
        type="button"
        onClick={() => openNearbyDiscovery()}
        className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary/70 hover:bg-secondary border border-border/70 text-[11px] text-muted-foreground hover:text-snap transition max-w-full cursor-pointer"
        title={location ? "Open live spots around you" : "Set live location & discover nearby"}
      >
        <MapPin className="w-3 h-3 text-snap shrink-0" />
        <span className="truncate">{location ? location.label : "Add live location"}</span>
      </button>

      {/* Flick Stats Row */}
      <div className="w-full grid grid-cols-3 gap-2 mt-4 pt-1">
        <Link to="/profile" className="group">
          <div className="text-sm font-bold text-foreground tabular-nums group-hover:text-snap transition">
            {formatCompact(postsCount)}
          </div>
          <div className="text-[11px] text-muted-foreground">Flicks</div>
        </Link>
        <Link to="/profile" className="group border-x border-border/60">
          <div className="text-sm font-bold text-foreground tabular-nums group-hover:text-snap transition">
            {formatCompact(followersCount)}
          </div>
          <div className="text-[11px] text-muted-foreground">Flickers</div>
        </Link>
        <Link to="/profile" className="group">
          <div className="text-sm font-bold text-foreground tabular-nums group-hover:text-snap transition">
            {formatCompact(followingCount)}
          </div>
          <div className="text-[11px] text-muted-foreground">Flicking</div>
        </Link>
      </div>

      {/* Bio */}
      {profile.bio && (
        <p className="mt-3 text-xs text-muted-foreground leading-relaxed line-clamp-2 px-1">
          {profile.bio}
        </p>
      )}

      {/* Flick Moments Row */}
      <div className="w-full mt-4 text-left">
        <div className="text-[11px] font-semibold text-foreground mb-2">Flick Moments</div>
        <div className="flex items-center gap-2.5">
          <Link
            to="/stories/new"
            className="flex flex-col items-center gap-1 shrink-0 group"
            title="Share a moment"
          >
            <div className="w-10 h-10 rounded-full bg-secondary group-hover:bg-accent grid place-items-center text-muted-foreground group-hover:text-snap transition">
              <Plus className="w-4 h-4" />
            </div>
            <span className="text-[10px] text-muted-foreground">New</span>
          </Link>

          {highlights.map((item, idx) => (
            <Link
              key={item.id}
              to="/profile"
              className="flex flex-col items-center gap-1 shrink-0 group"
              title={item.caption || "Flick moment"}
            >
              <div className="w-10 h-10 rounded-full overflow-hidden bg-secondary ring-1 ring-border group-hover:ring-snap transition">
                {item.media_type === "video" ? (
                  <video
                    src={item.image_url}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img
                    src={item.image_url}
                    alt={item.caption || "Flick moment"}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground truncate max-w-[44px]">
                {item.caption ? item.caption.slice(0, 8) : `Flick ${idx + 1}`}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
