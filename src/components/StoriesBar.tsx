import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Plus, Radio, Mic, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Avatar } from "./Avatar";
import { SpaceService } from "@/lib/space/spaceService";
import type { LiveBroadcastSession, AudioRoom } from "@/lib/space/types";
import { useAuth } from "@/lib/auth";
import { useUiTheme } from "@/lib/themeMode";
import { GraffitiArrowDecal } from "@/components/theme/ThemeChrome";
import { canUserViewStory, decodeStoryCaption } from "@/lib/storyMeta";

export type StorySegment = {
  id: string;
  author_id: string;
  image_url: string;
  media_type: string | null;
  caption: string | null;
  created_at: string;
  expires_at: string;
};

export type StoryGroup = {
  author: { id: string; handle: string; display_name: string; avatar_url: string | null };
  segments: StorySegment[];
};

type Row = {
  id: string;
  author_id: string;
  image_url: string;
  media_type: string | null;
  caption: string | null;
  created_at: string;
  expires_at: string;
  author: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
};

export function StoriesBar({
  onView,
  onWatchLive,
}: {
  onView: (groups: StoryGroup[], index: number) => void;
  onWatchLive?: (session: LiveBroadcastSession) => void;
}) {
  const navigate = useNavigate();
  const { profile, session, user } = useAuth();
  const { isStudio, isScrapbook, isGraffiti } = useUiTheme();
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [liveSessions, setLiveSessions] = useState<LiveBroadcastSession[]>(() =>
    SpaceService.getActiveLiveSessions()
  );
  const [audioRooms, setAudioRooms] = useState<AudioRoom[]>(() =>
    SpaceService.getAudioRooms().filter((r) => r.isActive)
  );

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const { data } = await supabase
        .from("stories")
        .select("id, author_id, image_url, media_type, caption, created_at, expires_at, author:profiles!stories_author_id_fkey (id, handle, display_name, avatar_url)")
        .order("created_at", { ascending: true })
        .limit(200);
      const rows = (data ?? []) as unknown as Row[];
      const byAuthor = new Map<string, StoryGroup>();
      rows.forEach((r) => {
        const meta = decodeStoryCaption(r.caption);
        if (!canUserViewStory(meta, r.author_id, user?.id)) return;
        const author = r.author || { id: r.author_id, handle: "user", display_name: "Flicker", avatar_url: null };
        const g = byAuthor.get(r.author_id) ?? { author, segments: [] };
        g.segments.push({
          id: r.id,
          author_id: r.author_id,
          image_url: r.image_url,
          media_type: r.media_type,
          caption: r.caption,
          created_at: r.created_at,
          expires_at: r.expires_at,
        });
        byAuthor.set(r.author_id, g);
      });
      // newest authors first by latest segment
      setGroups([...byAuthor.values()].sort((a, b) =>
        new Date(b.segments[b.segments.length - 1].created_at).getTime() -
        new Date(a.segments[a.segments.length - 1].created_at).getTime()
      ));
      setRefreshTick((t) => t + 1);
    } finally {
      if (showSpinner) {
        window.setTimeout(() => setRefreshing(false), 320);
      }
    }
  }, [user?.id]);

  useEffect(() => {
    void load(false);
    const onFeedRefresh = () => {
      void load(true);
    };
    const onAuthReady = () => {
      void load(false);
    };
    window.addEventListener("flick:feed-refresh", onFeedRefresh);
    window.addEventListener("flick:auth-ready", onAuthReady);
    const ch = supabase.channel("stories-feed")
      .on("postgres_changes", { event: "*", schema: "public", table: "stories" }, () => {
        void load(true);
      })
      .subscribe();

    const unsubLive = SpaceService.subscribeToLiveSessions((sessions) => {
      setLiveSessions(sessions.filter((s) => s.status === "live" || s.status === "starting"));
    });

    const unsubRooms = SpaceService.subscribeToRooms((rooms) => {
      setAudioRooms(rooms.filter((r) => r.isActive));
    });

    return () => {
      window.removeEventListener("flick:feed-refresh", onFeedRefresh);
      window.removeEventListener("flick:auth-ready", onAuthReady);
      supabase.removeChannel(ch);
      unsubLive();
      unsubRooms();
    };
  }, [load, session?.access_token, user?.id]);

  return (
    <div
      className={
        isStudio
          ? "pt-2 pb-4"
          : isGraffiti
            ? "pt-3 pb-4 border-b-2 border-[var(--gf-outline)]"
            : isScrapbook
              ? "pt-3 pb-4 border-b border-dashed border-border"
              : "border-b border-border"
      }
    >
      {(isStudio || isGraffiti || isScrapbook) && (
        <div className="px-4 sm:px-6 xl:px-0 mb-3 flex items-center justify-between gap-2">
          {isGraffiti ? (
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-2xl leading-none text-foreground -rotate-2 drop-shadow-[2px_2px_0_#ff3e9d]">
                STORIES
              </h2>
              <span className="graffiti-poster-label px-2 py-0.5 text-[10px] rounded bg-[#ff6a1a] text-[#070709] border-[1.5px] border-[#070709] shadow-[2px_2px_0_#070709] rotate-2">
                FRESH TAGS
              </span>
              <GraffitiArrowDecal className="hidden sm:block w-10 h-6 -rotate-6" />
            </div>
          ) : isScrapbook ? (
            <div className="flex items-center gap-2">
              <h2 className="font-display text-3xl leading-none text-foreground">Stories</h2>
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-[3px] bg-[#eab308]/80 text-[#1f1b16] border border-[#1f1b16]/25 -rotate-2">
                Pinned
              </span>
            </div>
          ) : (
            <h2 className="font-display text-lg text-foreground">Stories</h2>
          )}
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            onClick={() => void load(true)}
            aria-label="Refresh stories"
            title="Refresh stories"
            className={`w-8 h-8 grid place-items-center transition cursor-pointer ${
              isGraffiti
                ? "rounded-lg bg-[#84f526] text-[#0a0f04] border-2 border-[#070709] shadow-[2px_2px_0_#ff3e9d]"
                : "rounded-full bg-secondary/70 hover:bg-secondary text-muted-foreground hover:text-snap"
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 transition-transform duration-500 ${refreshing ? "animate-spin" : ""}`} />
          </motion.button>
        </div>
      )}
      <motion.div
        animate={{ opacity: refreshing ? 0.62 : 1 }}
        transition={{ duration: 0.22, ease: "easeOut" }}
        className={`flex gap-4 overflow-x-auto no-scrollbar items-start ${
          isStudio || isGraffiti || isScrapbook ? "px-4 sm:px-6 xl:px-0 py-1" : "px-4 py-4"
        }`}
      >
        {/* Your story / Post to Story */}
        <button
          type="button"
          onClick={() => navigate("/stories/new")}
          className="flex flex-col items-center gap-1.5 shrink-0 group text-center cursor-pointer"
          title="Post to Story"
        >
          {isStudio ? (
            <div className="relative w-16 h-16">
              <div className="w-full h-full rounded-full overflow-hidden ring-2 ring-border bg-card p-0.5">
                {profile?.avatar_url ? (
                  <Avatar url={profile.avatar_url} name={profile.display_name} size={58} className="!rounded-full" />
                ) : (
                  <div className="w-full h-full rounded-full bg-secondary grid place-items-center text-muted-foreground">
                    <Plus className="w-5 h-5" />
                  </div>
                )}
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-snap text-snap-foreground grid place-items-center ring-2 ring-background shadow-sm">
                <Plus className="w-3 h-3 stroke-[3]" />
              </span>
            </div>
          ) : isGraffiti ? (
            <div className="w-16 h-16 rounded-2xl bg-[#1a1a22] border-2 border-dashed border-[#84f526] shadow-[3px_3px_0_#ff3e9d] grid place-items-center -rotate-2 group-hover:rotate-0 transition-transform">
              <Plus className="w-7 h-7 text-[#84f526] stroke-[2.8]" />
            </div>
          ) : isScrapbook ? (
            <div className="w-16 h-16 rounded-xl bg-card border-2 border-dashed border-[#1d4ed8] shadow-[2px_2px_0_rgba(31,27,22,0.16)] grid place-items-center rotate-1 group-hover:rotate-0 transition-transform">
              <Plus className="w-6 h-6 text-[#1d4ed8]" />
            </div>
          ) : (
            <div className="w-16 h-16 rounded-full bg-secondary border border-dashed border-snap grid place-items-center group-hover:bg-snap/10 transition shadow-xs">
              <Plus className="w-6 h-6 text-snap group-hover:scale-110 transition-transform" />
            </div>
          )}
          <span
            className={`text-[11px] truncate max-w-[76px] text-foreground group-hover:text-snap transition ${
              isGraffiti ? "graffiti-poster-label text-[10px]" : "font-medium"
            }`}
          >
            {isGraffiti ? "TAG IT +" : "What's flickering?"}
          </span>
        </button>

        {/* Active Live Broadcasts */}
        {liveSessions.map((live) => (
          <button
            key={live.id}
            type="button"
            onClick={() => {
              if (onWatchLive) onWatchLive(live);
              else navigate(`/space?tab=live`);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0 group text-center cursor-pointer"
            title={`${live.hostName} is LIVE: "${live.title}"`}
          >
            <div
              className={`w-16 h-16 rounded-full p-[2.5px] relative shadow-sm ${
                isStudio
                  ? "studio-story-ring"
                  : "bg-gradient-to-tr from-rose-500 via-red-600 to-amber-500 animate-pulse"
              }`}
            >
              <div className="w-full h-full rounded-full bg-background p-0.5 overflow-hidden relative">
                <Avatar url={live.hostAvatar} name={live.hostName} size={56} className="!rounded-full" />
              </div>
              <span className={`absolute -bottom-1 left-1/2 -translate-x-1/2 ${isStudio ? "bg-emerald-600" : "bg-rose-600"} text-white font-bold text-[8.5px] tracking-wider px-1.5 py-0.5 rounded-md uppercase shadow-xs flex items-center gap-0.5 ring-2 ring-background leading-none`}>
                <Radio className="w-2 h-2" />
                LIVE
              </span>
            </div>
            <span className="text-[11px] font-medium text-foreground/85 truncate max-w-[68px]">
              @{live.hostHandle}
            </span>
          </button>
        ))}

        {/* Active Audio Rooms */}
        {audioRooms.map((room) => (
          <button
            key={room.id}
            type="button"
            onClick={() => navigate(`/space?tab=rooms`)}
            className="flex flex-col items-center gap-1.5 shrink-0 group text-center cursor-pointer"
            title={`Audio Room: "${room.title}" hosted by ${room.hostName}`}
          >
            <div
              className={`w-16 h-16 rounded-full p-[2px] relative shadow-sm ${
                isStudio ? "studio-story-ring" : "bg-gradient-to-tr from-purple-500 to-snap"
              }`}
            >
              <div className="w-full h-full rounded-full bg-background p-0.5 overflow-hidden relative">
                <Avatar url={room.hostAvatar} name={room.hostName} size={56} className="!rounded-full" />
              </div>
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 bg-purple-600 text-white font-bold text-[8px] px-1.5 py-0.5 rounded-md tracking-wide shadow-xs flex items-center gap-0.5 ring-2 ring-background leading-none">
                <Mic className="w-2 h-2" />
                ROOM
              </span>
            </div>
            <span className="text-[11px] font-medium text-muted-foreground truncate max-w-[68px]">
              @{room.hostHandle}
            </span>
          </button>
        ))}

        {/* Stories from creators with staggered spring + fade refresh physics */}
        {groups.map((g, i) => (
          <motion.button
            key={`${g.author.id}-${refreshTick}`}
            initial={{ opacity: refreshTick > 1 ? 0.2 : 0, scale: 0.88, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.94 }}
            transition={{
              type: "spring",
              stiffness: 400,
              damping: 26,
              mass: 0.75,
              delay: Math.min(i * 0.032, 0.22),
            }}
            onClick={() => onView(groups, i)}
            className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
          >
            <div
              className={`${
                isStudio
                  ? "studio-story-ring"
                  : isGraffiti
                    ? "graffiti-story-ring"
                    : "story-ring"
              } w-16 h-16 group-hover:scale-[1.03] transition-transform`}
            >
              <div
                className={`w-full h-full bg-background p-[2px] relative overflow-hidden ${
                  isGraffiti ? "rounded-[13px]" : isScrapbook ? "rounded-[11px]" : "rounded-full"
                }`}
              >
                {(() => {
                  const latest = g.segments[g.segments.length - 1];
                  const mediaRadius = isGraffiti ? "rounded-[10px]" : isScrapbook ? "rounded-[9px]" : "rounded-full";
                  if (latest.media_type === "video" && latest.image_url) {
                    return (
                      <video
                        src={latest.image_url}
                        muted
                        playsInline
                        preload="metadata"
                        className={`w-full h-full ${mediaRadius} object-cover`}
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = "none";
                        }}
                      />
                    );
                  }
                  if (latest.image_url) {
                    return <img src={latest.image_url} alt="" className={`w-full h-full ${mediaRadius} object-cover`} />;
                  }
                  return <Avatar url={g.author.avatar_url} name={g.author.display_name} size={56} className={isGraffiti || isScrapbook ? "!rounded-lg" : "!rounded-full"} />;
                })()}
                <div className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-background">
                  <Avatar url={g.author.avatar_url} name={g.author.display_name} size={20} className="!rounded-full" />
                </div>
                {g.segments.length > 1 && (
                  <span className={`absolute top-0 right-0 text-[9px] font-bold rounded-full min-w-[16px] h-4 px-1 grid place-items-center leading-none ${
                    isGraffiti ? "bg-[#ff3e9d] text-white border border-[#070709]" : "bg-snap text-snap-foreground"
                  }`}>
                    {g.segments.length}
                  </span>
                )}
              </div>
            </div>
            <span className={`text-[11px] text-foreground/85 truncate max-w-[68px] ${isGraffiti ? "graffiti-poster-label text-[10px]" : "font-medium"}`}>
              @{g.author.handle}
            </span>
          </motion.button>
        ))}

        {/* Compact inline refresh trigger on Classic bar */}
        {!isStudio && !isGraffiti && !isScrapbook && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            onClick={() => void load(true)}
            className="flex flex-col items-center gap-1.5 shrink-0 group text-center cursor-pointer"
            aria-label="Refresh stories"
            title="Refresh stories"
          >
            <div className="w-16 h-16 rounded-full bg-secondary/70 border border-border grid place-items-center group-hover:border-snap transition">
              <RefreshCw className={`w-5 h-5 text-muted-foreground group-hover:text-snap transition ${refreshing ? "animate-spin text-snap" : ""}`} />
            </div>
            <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground transition">
              Refresh
            </span>
          </motion.button>
        )}
      </motion.div>
    </div>
  );
}