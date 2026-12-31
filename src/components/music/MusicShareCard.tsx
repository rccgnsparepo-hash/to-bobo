import { useNavigate } from "react-router-dom";
import { Headphones, Link2, Play } from "lucide-react";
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
        onClick={(e) => {
          e.stopPropagation();
          const path =
            payload.kind === "artist"
              ? `/music/artist/${payload.id}`
              : payload.kind === "playlist"
                ? `/music/playlist/${payload.id}`
                : `/music/track/${payload.id}`;
          const origin =
            typeof window !== "undefined" && window.location.origin.startsWith("http")
              ? window.location.origin
              : "https://itzflick.vercel.app";
          void navigator.clipboard
            ?.writeText(`${origin}${path}`)
            .then(() => toast.success("Music link copied!"))
            .catch(() => toast.error("Could not copy link."));
        }}
        aria-label={`Copy link to ${payload.title}`}
        title="Copy link"
        className="w-8 h-8 rounded-full bg-white/10 text-zinc-300 hover:text-white hover:bg-white/20 flex items-center justify-center shrink-0 transition"
      >
        <Link2 className="w-3.5 h-3.5" />
      </button>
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
