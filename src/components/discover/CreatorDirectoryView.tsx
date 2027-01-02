import { useEffect, useState } from "react";
import { Check, ExternalLink, Plus, Search, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import type { DiscoverCreator } from "@/lib/discover/types";
import { toggleFollowCreator } from "@/lib/discover/recommendationEngine";

interface CreatorDirectoryProps {
  creators: DiscoverCreator[];
  followedIds?: string[];
  onSelectCreatorCategory?: (category: string) => void;
}

export function CreatorDirectoryView({
  creators,
  followedIds = [],
  onSelectCreatorCategory,
}: CreatorDirectoryProps) {
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedCat, setSelectedCat] = useState("All");
  const [followed, setFollowed] = useState<string[]>(followedIds);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setFollowed(followedIds);
  }, [followedIds]);

  const categories = ["All", ...Array.from(new Set(creators.map((c) => c.category)))];

  const filtered = creators.filter((c) => {
    const matchQ =
      c.name.toLowerCase().includes(filterQuery.toLowerCase()) ||
      c.handle.toLowerCase().includes(filterQuery.toLowerCase()) ||
      c.bio.toLowerCase().includes(filterQuery.toLowerCase());
    const matchCat = selectedCat === "All" || c.category === selectedCat;
    return matchQ && matchCat;
  });

  const handleToggleFollow = (creator: DiscoverCreator) => {
    const nowFollowing = toggleFollowCreator(creator.id);
    if (nowFollowing) {
      setFollowed((prev) => (prev.includes(creator.id) ? prev : [...prev, creator.id]));
      toast.success(`Following ${creator.name}! Their videos will appear in For You`);
    } else {
      setFollowed((prev) => prev.filter((id) => id !== creator.id));
      toast(`Unfollowed ${creator.name}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Directory Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-display font-extrabold text-foreground flex items-center gap-2">
            <Users className="w-6 h-6 text-snap" />
            <span>Discover Creators</span>
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Follow your favorite creators to personalize your daily feed on Flick.
          </p>
        </div>

        {/* Filter Input */}
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter creators…"
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-secondary/80 border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          />
        </div>
      </div>

      {/* Category Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCat(cat)}
            className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
              selectedCat === cat
                ? "bg-foreground text-background shadow-sm"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Creators Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {filtered.map((creator) => {
          const isFollowing = followed.includes(creator.id);
          const showAvatar = Boolean(creator.avatarUrl) && !failedAvatars[creator.id];
          const initial = (creator.name || "C")[0]?.toUpperCase() || "C";
          const channelUrl = creator.channelId
            ? `https://www.youtube.com/channel/${creator.channelId}`
            : `https://www.youtube.com/results?search_query=${encodeURIComponent(creator.name)}`;

          return (
            <div
              key={creator.id}
              className="rounded-3xl bg-card border border-border/70 p-4 flex flex-col items-center text-center space-y-3 hover:border-border transition shadow-sm group"
            >
              <div className="relative">
                {showAvatar ? (
                  <img
                    src={creator.avatarUrl}
                    alt={creator.name}
                    className="w-20 h-20 rounded-full object-cover ring-2 ring-border group-hover:ring-snap transition-all"
                    onError={() =>
                      setFailedAvatars((prev) => ({ ...prev, [creator.id]: true }))
                    }
                  />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-secondary ring-2 ring-border group-hover:ring-snap transition-all grid place-items-center text-2xl font-bold text-foreground">
                    {initial}
                  </div>
                )}
                {creator.verified && (
                  <span className="absolute bottom-0.5 right-0.5 w-5 h-5 rounded-full bg-snap text-snap-foreground text-xs font-bold grid place-items-center ring-2 ring-card shadow-sm">
                    ✓
                  </span>
                )}
              </div>

              <div className="w-full space-y-1">
                <div className="font-display text-sm font-bold text-foreground truncate flex items-center justify-center gap-1">
                  <span>{creator.name}</span>
                </div>
                <div className="text-xs text-muted-foreground font-mono">{creator.handle}</div>
                <div className="inline-block px-2 py-0.5 rounded-full bg-secondary text-[10.5px] font-semibold text-foreground/80 mt-1">
                  {creator.category}
                  {creator.subscriberCount ? ` · ${creator.subscriberCount}` : ""}
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2 mt-2 leading-relaxed px-1">
                  {creator.bio}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="w-full flex items-center gap-2 pt-2 border-t border-border/50">
                <button
                  type="button"
                  onClick={() => handleToggleFollow(creator)}
                  className={`flex-1 py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    isFollowing
                      ? "bg-secondary text-foreground hover:bg-secondary/80"
                      : "bg-snap text-snap-foreground hover:brightness-105 shadow-sm"
                  }`}
                >
                  {isFollowing ? (
                    <>
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>Following</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>Follow</span>
                    </>
                  )}
                </button>

                {onSelectCreatorCategory && (
                  <button
                    type="button"
                    onClick={() => onSelectCreatorCategory(creator.category)}
                    title={`View ${creator.category} videos`}
                    className="w-8 h-8 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>
                )}

                <a
                  href={channelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open official YouTube channel"
                  className="w-8 h-8 rounded-xl bg-secondary hover:bg-secondary/80 text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
