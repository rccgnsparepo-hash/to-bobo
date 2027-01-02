import { useEffect, useState } from "react";
import { Check, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import type { DiscoverCreator } from "@/lib/discover/types";
import { toggleFollowCreator } from "@/lib/discover/recommendationEngine";

interface CreatorBarProps {
  creators: DiscoverCreator[];
  followedIds?: string[];
  onSelectCreator?: (creator: DiscoverCreator) => void;
}

export function DiscoverCreatorBar({
  creators,
  followedIds = [],
  onSelectCreator,
}: CreatorBarProps) {
  const [localFollowed, setLocalFollowed] = useState<string[]>(followedIds);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLocalFollowed(followedIds);
  }, [followedIds]);

  const handleToggleFollow = (e: React.MouseEvent, c: DiscoverCreator) => {
    e.stopPropagation();
    const nowFollowing = toggleFollowCreator(c.id);
    if (nowFollowing) {
      setLocalFollowed((prev) => (prev.includes(c.id) ? prev : [...prev, c.id]));
      toast.success(`Following ${c.name}! We'll show their videos in your feed`);
    } else {
      setLocalFollowed((prev) => prev.filter((id) => id !== c.id));
      toast(`Unfollowed ${c.name}`);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-snap" />
          <h3 className="text-sm font-bold uppercase tracking-wider text-muted-foreground">
            Featured Creators
          </h3>
        </div>
      </div>

      <div className="flex items-center gap-3 overflow-x-auto no-scrollbar py-1 px-1">
        {creators.map((c) => {
          const isFollowing = localFollowed.includes(c.id);
          const showAvatar = Boolean(c.avatarUrl) && !failedAvatars[c.id];
          const initial = (c.name || "C")[0]?.toUpperCase() || "C";

          return (
            <div
              key={c.id}
              onClick={() => onSelectCreator?.(c)}
              className="shrink-0 w-36 sm:w-40 rounded-2xl bg-card border border-border/70 p-3 flex flex-col items-center text-center space-y-2 hover:border-border transition-all duration-200 cursor-pointer shadow-sm group"
            >
              <div className="relative">
                {showAvatar ? (
                  <img
                    src={c.avatarUrl}
                    alt={c.name}
                    className="w-14 h-14 rounded-full object-cover ring-2 ring-border group-hover:ring-snap transition-all"
                    onError={() =>
                      setFailedAvatars((prev) => ({ ...prev, [c.id]: true }))
                    }
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-secondary ring-2 ring-border group-hover:ring-snap transition-all grid place-items-center text-lg font-bold text-foreground">
                    {initial}
                  </div>
                )}
                {c.verified && (
                  <span className="absolute bottom-0 right-0 w-4 h-4 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center ring-2 ring-card">
                    ✓
                  </span>
                )}
              </div>

              <div className="w-full">
                <div className="text-xs font-bold text-foreground truncate">{c.name}</div>
                <div className="text-[11px] text-muted-foreground truncate">{c.category}</div>
                {c.subscriberCount && (
                  <div className="text-[10px] font-semibold text-muted-foreground mt-0.5">
                    {c.subscriberCount}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => handleToggleFollow(e, c)}
                className={`w-full py-1 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                  isFollowing
                    ? "bg-secondary text-foreground hover:bg-secondary/80"
                    : "bg-snap text-snap-foreground hover:brightness-105 shadow-sm"
                }`}
              >
                {isFollowing ? (
                  <>
                    <Check className="w-3 h-3 stroke-[2.5]" />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3 h-3 stroke-[2.5]" />
                    <span>Follow</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
