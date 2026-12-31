import { useEffect, useMemo, useState } from "react";
import { Play, Pause, Mic } from "lucide-react";
import {
  subscribeGlobalAudio,
  playGlobalAudio,
  toggleGlobalAudio,
  seekGlobalAudio,
  setGlobalAudioPlaybackRate,
  getCachedVoiceDuration,
  formatVoiceTime,
  type GlobalAudioState,
} from "@/lib/globalAudio";

// Pseudo-waveform — stable bars derived from URL so it looks consistent per clip.
function bars(seed: string, count = 36) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    h = (h * 1103515245 + 12345) & 0x7fffffff;
    out.push(0.24 + (h % 76) / 100);
  }
  return out;
}

const SPEED_STEPS = [1, 1.25, 1.5, 2] as const;

export function VoiceMessage({
  src,
  mine,
  senderName,
  senderAvatar,
  durationSec,
}: {
  src: string;
  mine?: boolean;
  senderName?: string;
  senderAvatar?: string | null;
  /** Optional known duration in seconds (captured during recording or parsed from metadata). */
  durationSec?: number;
}) {
  const [globalState, setGlobalState] = useState<GlobalAudioState | null>(null);
  const wf = useMemo(() => bars(src), [src]);

  useEffect(() => {
    const unsub = subscribeGlobalAudio(setGlobalState);
    return unsub;
  }, []);

  const isCurrentAudio = globalState?.src === src;
  const isPlaying = Boolean(isCurrentAudio && globalState?.isPlaying);
  const progress = isCurrentAudio ? globalState?.progress || 0 : 0;
  const liveDuration = isCurrentAudio ? globalState?.duration || 0 : 0;
  const currentTime = isCurrentAudio ? globalState?.currentTime || 0 : 0;
  const rate = isCurrentAudio ? globalState?.playbackRate || 1 : 1;

  const totalDuration = useMemo(() => {
    if (liveDuration > 0 && Number.isFinite(liveDuration)) return liveDuration;
    if (durationSec && durationSec > 0 && Number.isFinite(durationSec)) return durationSec;
    return getCachedVoiceDuration(src);
  }, [liveDuration, durationSec, src]);

  const toggle = () => {
    if (isCurrentAudio) {
      toggleGlobalAudio();
    } else {
      playGlobalAudio({
        src,
        title: "Voice Message",
        senderName: senderName || (mine ? "You" : "Voice Message"),
        senderAvatar: senderAvatar || null,
        fallbackDuration: totalDuration,
      });
    }
  };

  const handleSeek = (i: number) => {
    const frac = i / Math.max(1, wf.length - 1);
    if (isCurrentAudio) {
      seekGlobalAudio(frac);
    } else {
      playGlobalAudio({
        src,
        title: "Voice Message",
        senderName: senderName || (mine ? "You" : "Voice Message"),
        senderAvatar: senderAvatar || null,
        fallbackDuration: totalDuration,
        initialSeekFraction: frac,
      });
    }
  };

  const cycleSpeed = () => {
    const idx = SPEED_STEPS.indexOf(rate as (typeof SPEED_STEPS)[number]);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    setGlobalAudioPlaybackRate(next);
  };

  const hasStarted = isPlaying || currentTime > 0.25;
  const timeLabel = hasStarted
    ? totalDuration > 0
      ? `${formatVoiceTime(currentTime)} / ${formatVoiceTime(totalDuration)}`
      : formatVoiceTime(currentTime)
    : totalDuration > 0
      ? formatVoiceTime(totalDuration)
      : "—:—";

  return (
    <div className="flex items-center gap-2.5 w-full min-w-[205px] max-w-[300px] py-1.5">
      <button
        type="button"
        onClick={toggle}
        className={`w-10 h-10 rounded-full grid place-items-center shrink-0 transition shadow-sm cursor-pointer active:scale-95 ${
          mine
            ? "bg-white/15 text-white hover:bg-white/25"
            : "bg-snap text-snap-foreground hover:opacity-90"
        }`}
        aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
      >
        {isPlaying ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current translate-x-[1px]" />
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div
          className="flex items-end gap-[2px] h-7 cursor-pointer overflow-hidden"
          role="slider"
          aria-label="Voice note progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDuration || 0)}
          aria-valuenow={Math.round(currentTime)}
        >
          {wf.map((h, i) => {
            const active = i / wf.length <= progress;
            return (
              <span
                key={i}
                onClick={() => handleSeek(i)}
                className={`flex-1 min-w-[2px] max-w-[3px] rounded-full transition-colors hover:opacity-80 ${
                  active ? "bg-snap" : mine ? "bg-white/30" : "bg-muted-foreground/40"
                }`}
                style={{ height: `${h * 100}%` }}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] leading-none tabular-nums opacity-85 font-mono">
          <span className="inline-flex items-center gap-1 truncate">
            <Mic className="w-2.5 h-2.5 text-snap shrink-0" />
            <span>{timeLabel}</span>
          </span>

          {isCurrentAudio && (
            <button
              type="button"
              onClick={cycleSpeed}
              className="px-1.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-[9px] font-bold tracking-tight cursor-pointer"
              title="Playback speed"
            >
              {rate}x
            </button>
          )}
        </div>
      </div>
    </div>
  );
}