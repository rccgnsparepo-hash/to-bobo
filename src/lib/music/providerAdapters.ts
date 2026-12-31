/**
 * Dual-provider adapter registry & unified search for Flick Music.
 *
 * - Runs Audius and Audiomack independently in parallel so a failure or
 *   missing credential on one provider never breaks the other.
 * - Deduplicates tracks conservatively ONLY when metadata strongly proves
 *   the same recording (exact ISRC, or normalized exact title + artist +
 *   duration within 4 seconds).
 * - Separates stream resolution by provider adapter so playback gating stays
 *   strictly enforced for Audiomack while Audius continues streaming normally.
 */

import { buildAudiusStreamUrl, searchAudiusCatalog } from "@/lib/music/audiusClient";
import {
  requestAudiomackPlayUrl,
  searchAudiomackCatalog,
} from "@/lib/music/audiomackClient";
import type {
  MusicArtist,
  MusicPlaylist,
  MusicProviderFilter,
  MusicProviderId,
  MusicTrack,
  ProviderSearchOutcome,
  UnifiedSearchResponse,
} from "@/lib/music/types";

export interface StreamResolutionResult {
  url: string | null;
  error?: string;
}

export async function resolveAuthorizedStreamUrl(
  track: MusicTrack,
  signal?: AbortSignal,
): Promise<StreamResolutionResult> {
  if (track.provider === "audiomack") {
    const res = await requestAudiomackPlayUrl(track.id, signal);
    if (!res.authorized || !res.streamUrl) {
      return {
        url: null,
        error:
          res.error ||
          "Audiomack playback is disabled until official API credentials and territorial permissions are confirmed.",
      };
    }
    return { url: res.streamUrl };
  }

  // Audius (default preserved path)
  if (!track.streamable) {
    return {
      url: null,
      error: track.isGated
        ? "This track is gated on Audius and cannot be streamed directly."
        : "This track is currently unavailable for streaming.",
    };
  }
  return { url: track.streamUrl || buildAudiusStreamUrl(track.id) };
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\((feat|ft)\.?\s+[^)]*\)/g, "")
    .replace(/\[(feat|ft)\.?\s+[^\]]*\]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isSameRecording(a: MusicTrack, b: MusicTrack): boolean {
  const isrcA = a.isrc?.trim().toUpperCase();
  const isrcB = b.isrc?.trim().toUpperCase();
  if (isrcA && isrcB && isrcA === isrcB) return true;

  const titleA = normalizeMatchText(a.title);
  const titleB = normalizeMatchText(b.title);
  if (!titleA || titleA !== titleB) return false;

  const artistA = normalizeMatchText(a.artist.name);
  const artistB = normalizeMatchText(b.artist.name);
  if (!artistA || artistA !== artistB) return false;

  if (a.durationSec > 0 && b.durationSec > 0) {
    return Math.abs(a.durationSec - b.durationSec) <= 4;
  }
  return false;
}

function deduplicateTracksConservatively(tracks: MusicTrack[]): MusicTrack[] {
  const kept: MusicTrack[] = [];
  for (const candidate of tracks) {
    const existing = kept.find((k) => k.provider !== candidate.provider && isSameRecording(k, candidate));
    if (existing) {
      const alts = new Set<MusicProviderId>(existing.alternateProviders || []);
      alts.add(candidate.provider);
      existing.alternateProviders = Array.from(alts);
      continue;
    }
    if (kept.some((k) => k.provider === candidate.provider && k.id === candidate.id)) {
      continue;
    }
    kept.push({ ...candidate });
  }
  return kept;
}

export function getProviderLabel(provider: MusicProviderId | "flick"): string {
  switch (provider) {
    case "audius":
      return "Audius";
    case "audiomack":
      return "Audiomack";
    case "jamendo":
      return "Jamendo";
    case "navidrome":
      return "Navidrome";
    default:
      return "Flick";
  }
}

export async function unifiedMusicSearch(
  query: string,
  filter: MusicProviderFilter,
  signal?: AbortSignal,
): Promise<UnifiedSearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { tracks: [], artists: [], playlists: [], outcomes: [] };
  }

  const runAudius = filter === "all" || filter === "audius";
  const runAudiomack = filter === "all" || filter === "audiomack";

  const outcomes: ProviderSearchOutcome[] = [];
  const tracks: MusicTrack[] = [];
  const artists: MusicArtist[] = [];
  const playlists: MusicPlaylist[] = [];

  const tasks: Promise<void>[] = [];

  if (runAudius) {
    tasks.push(
      (async () => {
        const started = performance.now();
        try {
          const res = await searchAudiusCatalog(trimmed, signal);
          const latencyMs = Math.round(performance.now() - started);
          tracks.push(
            ...res.tracks.map((t) => ({
              ...t,
              playbackStatus: t.streamable
                ? ("playable" as const)
                : t.isGated
                  ? ("gated" as const)
                  : ("unavailable" as const),
            })),
          );
          artists.push(...res.artists);
          playlists.push(...res.playlists);
          outcomes.push({
            provider: "audius",
            ok: true,
            status: 200,
            authorizationStatus: "open",
            latencyMs,
            trackCount: res.tracks.length,
            artistCount: res.artists.length,
            playlistCount: res.playlists.length,
          });
        } catch (err) {
          if (signal?.aborted) return;
          outcomes.push({
            provider: "audius",
            ok: false,
            status: 0,
            authorizationStatus: "error",
            latencyMs: Math.round(performance.now() - started),
            trackCount: 0,
            artistCount: 0,
            playlistCount: 0,
            error: err instanceof Error ? err.message : "Audius search failed.",
          });
        }
      })(),
    );
  }

  if (runAudiomack) {
    tasks.push(
      (async () => {
        try {
          const res = await searchAudiomackCatalog(trimmed, 15, signal);
          tracks.push(...res.results.tracks);
          artists.push(...res.results.artists);
          playlists.push(...res.results.playlists);
          outcomes.push({
            provider: "audiomack",
            ok: res.ok,
            status: res.status,
            authorizationStatus: res.authorizationStatus,
            latencyMs: res.latencyMs,
            trackCount: res.results.tracks.length,
            artistCount: res.results.artists.length,
            playlistCount: res.results.playlists.length,
            error: res.error,
          });
        } catch (err) {
          if (signal?.aborted) return;
          outcomes.push({
            provider: "audiomack",
            ok: false,
            status: 0,
            authorizationStatus: "error",
            latencyMs: 0,
            trackCount: 0,
            artistCount: 0,
            playlistCount: 0,
            error: err instanceof Error ? err.message : "Audiomack search failed.",
          });
        }
      })(),
    );
  }

  await Promise.allSettled(tasks);

  // Preserve consistent ordering in outcomes: Audius first, then Audiomack
  outcomes.sort((a, b) => (a.provider === b.provider ? 0 : a.provider === "audius" ? -1 : 1));

  return {
    tracks: deduplicateTracksConservatively(tracks),
    artists,
    playlists,
    outcomes,
  };
}
