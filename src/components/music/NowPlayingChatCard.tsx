import { Headphones, Heart, Play, Sparkles } from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { addToQueue, playTrack } from "@/lib/music/musicPlayerEngine";
import { toggleLikeTrack } from "@/lib/music/musicLibraryStore";
import type { MusicTrack } from "@/lib/music/types";
import { toast } from "sonner";

export interface NowPlayingCardProps {
  userName: string;
  userAvatar?: string | null;
  track: MusicTrack;
  isPlaying: boolean;
  activeLyricLine?: string | null;
}

export function NowPlayingChatCard({
  userName,
  userAvatar,
  track,
  isPlaying,
  activeLyricLine,
}: NowPlayingCardProps) {
  const handlePlay = () => {
    void playTrack(track);
    toast.success(`Playing "${track.title}"`);
  };

  const handleQueue = () => {
    addToQueue(track);
    toast.success("Added to queue");
  };

  const handleLike = () => {
    const liked = toggleLikeTrack(track);
    toast.success(liked ? "Added to Liked Songs" : "Removed from Liked Songs");
  };

  return (
    <div className="w-full max-w-[340px] rounded-2xl bg-gradient-to-br from-[#181a24] via-[#12141c] to-[#0d0f14] border border-white/15 p-3.5 shadow-2xl space-y-3">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-lg bg-[#ff375f]/20 text-[#ff375f] flex items-center justify-center">
            <Headphones className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs font-semibold text-zinc-300">
            {userName} is listening
          </span>
        </div>
        <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-emerald-400 bg-emerald-500/15 px-2 py-0.5 rounded-full">
          <span className={`w-1.5 h-1.5 rounded-full bg-emerald-400 ${isPlaying ? "animate-ping" : ""}`} />
          {isPlaying ? "LIVE" : "PAUSED"}
        </span>
      </div>

      {/* Track info card */}
      <div className="flex items-center gap-3 p-2 rounded-xl bg-white/[0.06] border border-white/[0.08]">
        <div className="relative w-14 h-14 rounded-xl overflow-hidden shrink-0 shadow-lg">
          <MusicArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
          <button
            type="button"
            onClick={handlePlay}
            aria-label="Play track"
            className="absolute inset-0 bg-black/40 hover:bg-black/20 flex items-center justify-center text-white transition"
          >
            <Play className="w-5 h-5 fill-current translate-x-[1px]" />
          </button>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-white truncate">{track.title}</p>
          <p className="text-xs text-zinc-400 truncate mt-0.5">{track.artist.name}</p>
          <p className="text-[10px] text-[#ff375f] font-medium mt-1">Flick Music</p>
        </div>
      </div>

      {/* Active Lyric preview */}
      {activeLyricLine && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/[0.06] text-xs text-zinc-200 italic">
          <Sparkles className="w-3.5 h-3.5 text-[#ff375f] shrink-0" />
          <span className="truncate">&ldquo;{activeLyricLine}&rdquo;</span>
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center justify-between pt-1 border-t border-white/[0.07]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePlay}
            className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-bold hover:bg-zinc-200 transition"
          >
            Play
          </button>
          <button
            type="button"
            onClick={handleQueue}
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition"
          >
            Queue
          </button>
        </div>
        <button
          type="button"
          onClick={handleLike}
          aria-label="Like song"
          className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-[#ff375f] transition"
        >
          <Heart className="w-4 h-4 fill-current" />
        </button>
      </div>
    </div>
  );
}
