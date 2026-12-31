import { useNavigate } from "react-router-dom";
import { Headphones, Play } from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { fetchTrackById, formatTrackDuration } from "@/lib/music/audiusClient";
import { playTrack } from "@/lib/music/musicPlayerEngine";
import type { MusicSharePayload } from "@/lib/music/types";
import { toast } from "sonner";

export function MusicShareCard({
  payload,
  compact = false,
}: {
  payload: MusicSharePayload;
  compact?: boolean;
}) {
  const navigate = useNavigate();

  const handleOpen = () => {
    if (payload.kind === "artist") {
      navigate(`/music/artist/${payload.id}`);
    } else if (payload.kind === "playlist") {
      navigate(`/music/playlist/${payload.id}`);
    } else {
      navigate(`/music/track/${payload.id}`);
    }
  };

  const handlePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (payload.kind !== "track") {
      handleOpen();
      return;
    }
    try {
      const full = await fetchTrackById(payload.id);
      if (!full) {
        toast.error("Track is no longer available.");
        return;
      }
      await playTrack(full, { openFullPlayer: true });
    } catch {
      toast.error("Could not load track right now.");
    }
  };

  return (
    <div
      onClick={handleOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") handleOpen();
      }}
      className={`flex items-center gap-3 rounded-2xl bg-[#101318] border border-white/10 text-white cursor-pointer hover:border-[#C5E863]/50 transition ${
        compact ? "p-2.5 max-w-[260px]" : "p-3 max-w-[300px]"
      }`}
    >
      <MusicArtwork
        src={payload.artworkUrl}
        alt={payload.title}
        variant={payload.kind === "artist" ? "artist" : "track"}
        className="w-12 h-12 rounded-xl shrink-0"
      />
      <div className="flex-1 min-w-0">
        <div className="text-[11px] text-[#C5E863] flex items-center gap-1">
          <Headphones className="w-3 h-3" />
          <span>Flick Music · {payload.kind}</span>
        </div>
        <div className="text-sm font-semibold truncate">{payload.title}</div>
        <div className="text-xs text-zinc-400 truncate">
          {payload.subtitle}
          {payload.durationSec ? ` · ${formatTrackDuration(payload.durationSec)}` : ""}
        </div>
      </div>
      <button
        type="button"
        onClick={(e) => void handlePlay(e)}
        aria-label={`Play ${payload.title}`}
        className="w-9 h-9 rounded-full bg-[#C5E863] text-[#090a0c] flex items-center justify-center shrink-0 hover:opacity-90"
      >
        <Play className="w-4 h-4 fill-current translate-x-[1px]" />
      </button>
    </div>
  );
}
