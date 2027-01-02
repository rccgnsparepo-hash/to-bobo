import { searchMusicBrainzMetadata } from "@/lib/music/musicBrainzClient";
import type { MusicPlaybackAvailability, MusicTrack } from "@/lib/music/types";

/**
 * Unified Music Discovery & Playback Rights boundary for Flick Music.
 *
 * Clearly distinguishes:
 * - Metadata catalogue sources (MusicBrainz — canonical recording info, NEVER audio streams)
 * - Authorised streaming providers (Audius today; clean adapter point for licensed preview/full APIs)
 * - Official video embeds (YouTube Data API / IFrame Player ONLY — no audio extraction, no downloads)
 */

export function getPlaybackAvailabilityLabel(track: MusicTrack): string {
  const avail: MusicPlaybackAvailability =
    track.playbackAvailability ??
    (track.streamable && !track.isGated ? "full" : "metadata_only");
  switch (avail) {
    case "full":
      return "Full stream";
    case "preview":
      return "Preview only";
    case "metadata_only":
      return "Metadata only";
    case "unavailable":
    default:
      return "Unavailable for playback";
  }
}

export function isDownloadPermitted(track: MusicTrack | null | undefined): boolean {
  if (!track || !track.id || !track.streamable || track.isGated) return false;
  if (track.downloadAllowed === false) return false;
  if (track.provider === "musicbrainz" || track.playbackAvailability === "metadata_only") {
    return false;
  }
  const url = String(track.streamUrl || "").toLowerCase();
  if (
    url.includes("youtube.com") ||
    url.includes("youtu.be") ||
    url.includes("googlevideo.com") ||
    url.includes("ytimg.com")
  ) {
    return false;
  }
  // Only authorised direct streaming sources (e.g., Audius/Jamendo/user-hosted Navidrome) may cache offline.
  return track.provider === "audius" || track.provider === "jamendo" || track.provider === "navidrome";
}

export async function discoverCatalogMetadata(
  query: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<MusicTrack[]> {
  return searchMusicBrainzMetadata(query, limit, signal);
}

/**
 * Honest provider capability summary for settings / documentation UI.
 */
export const MUSIC_PROVIDER_CAPABILITIES = {
  audius: {
    role: "Authorised streaming",
    playback: "full" as MusicPlaybackAvailability,
    offlineDownload: true,
    note: "Free creator-uploaded full streams via official Audius API.",
  },
  musicbrainz: {
    role: "Metadata discovery only",
    playback: "metadata_only" as MusicPlaybackAvailability,
    offlineDownload: false,
    note: "Canonical track, artist, album, and ISRC metadata. Does not provide audio playback rights.",
  },
  youtube: {
    role: "Official embedded video only",
    playback: "unavailable" as MusicPlaybackAvailability,
    offlineDownload: false,
    note: "Official YouTube IFrame Player embeds inside Discover. Audio extraction and downloads are strictly disabled.",
  },
} as const;
