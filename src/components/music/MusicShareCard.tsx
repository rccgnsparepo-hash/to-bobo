import { useNavigate } from "react-router-dom";
import { Headphones, Link2, Play, Radio } from "lucide-react";
import { MusicArtwork } from "@/components/music/MusicArtwork";
import { fetchTrackById, formatTrackDuration } from "@/lib/music/audiusClient";
import { playTrack } from "@/lib/music/musicPlayerEngine";
import type { MusicSharePayload } from "@/lib/music/types";
import { toast } from "sonner";

function getMusicSharePath(payload: MusicSharePayload): string {
  if (payload.kind === "artist") return `/music/artist/${payload.id}`;
  if (payload.kind === "playlist") return `/music/playlist/${payload.id}`;
  if (payload.kind === "room") return `/music/rooms?room=${encodeURIComponent(payload.id)}`;
  return `/music/track/${payload.id}`;
}

export function MusicShareCard({
  payload,
  compact = false,
}: {
  payload: MusicSharePayload;
  compact?: boolean;
}) {
  const navigate = useNavigate();

  const handleOpen = () => {
    navigate(getMusicSharePath(payload));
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
        variant={payload.kind === "artist" ? "artist" : payload.kind === "playlist" ? "playlist" : "track"}
        className="w-12 h-12 rounded-xl shrink-0"
      />
      <div className="flex-1 min-w-0">
        <div className="text-[11px] text-[#C5E863] flex items-center gap-1">
          {payload.kind === "room" ? (
            <Radio className="w-3 h-3" />
          ) : (
            <Headphones className="w-3 h-3" />
          )}
          <span>
            Flick Music · {payload.kind === "room" ? "Listening Room" : payload.kind}
          </span>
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
          const path = getMusicSharePath(payload);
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
        aria-label={payload.kind === "room" ? `Join ${payload.title}` : `Play ${payload.title}`}
        className="w-9 h-9 rounded-full bg-[#C5E863] text-[#090a0c] flex items-center justify-center shrink-0 hover:opacity-90"
      >
        {payload.kind === "room" ? (
          <Radio className="w-4 h-4" />
        ) : (
          <Play className="w-4 h-4 fill-current translate-x-[1px]" />
        )}
      </button>
    </div>
  );
}
