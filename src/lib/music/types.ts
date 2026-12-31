/**
 * Provider-agnostic music domain models for Flick Music.
 * Audius and Audiomack operate as independent providers behind adapter modules
 * so UI and player components remain decoupled from provider quirks.
 */

export type MusicProviderId = "audius" | "audiomack" | "jamendo" | "navidrome";

export type MusicProviderFilter = "all" | "audius" | "audiomack";

export type PlaybackAuthStatus =
  | "playable"
  | "credentials_required"
  | "playback_not_authorized"
  | "gated"
  | "unavailable";

export interface MusicArtist {
  id: string;
  provider: MusicProviderId;
  handle: string;
  name: string;
  bio?: string | null;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  followerCount?: number;
  followingCount?: number;
  trackCount?: number;
  playlistCount?: number;
  isVerified?: boolean;
  location?: string | null;
}

export interface MusicTrack {
  id: string;
  provider: MusicProviderId;
  title: string;
  artist: {
    id: string;
    name: string;
    handle: string;
    avatarUrl?: string | null;
    isVerified?: boolean;
  };
  artworkUrl?: string | null;
  artworkLargeUrl?: string | null;
  durationSec: number;
  genre?: string | null;
  mood?: string | null;
  releaseDate?: string | null;
  releaseYear?: number | null;
  albumTitle?: string | null;
  description?: string | null;
  lyrics?: string | null;
  isrc?: string | null;
  tags?: string[];
  playCount?: number;
  favoriteCount?: number;
  repostCount?: number;
  streamable: boolean;
  isGated?: boolean;
  playbackStatus?: PlaybackAuthStatus;
  permalink?: string | null;
  streamUrl?: string | null;
  /** Additional providers that matched the same recording during conservative deduplication. */
  alternateProviders?: MusicProviderId[];
}

export interface MusicPlaylist {
  id: string;
  provider: MusicProviderId | "flick";
  name: string;
  description?: string | null;
  isAlbum?: boolean;
  isUserCreated?: boolean;
  artworkUrl?: string | null;
  owner: {
    id: string;
    name: string;
    handle: string;
    avatarUrl?: string | null;
    isVerified?: boolean;
  };
  trackCount: number;
  favoriteCount?: number;
  repostCount?: number;
  totalDurationSec?: number;
  tracks?: MusicTrack[];
  createdAt?: string;
  updatedAt?: string;
}

export interface MusicSearchResults {
  tracks: MusicTrack[];
  artists: MusicArtist[];
  playlists: MusicPlaylist[];
}

export interface ProviderSearchOutcome {
  provider: "audius" | "audiomack";
  ok: boolean;
  status: number;
  authorizationStatus: "authorized" | "open" | "credentials_required" | "playback_not_authorized" | "error";
  latencyMs: number;
  trackCount: number;
  artistCount: number;
  playlistCount: number;
  error?: string;
}

export interface UnifiedSearchResponse extends MusicSearchResults {
  outcomes: ProviderSearchOutcome[];
}

export type RepeatMode = "off" | "all" | "one";

export interface MusicSharePayload {
  kind: "track" | "artist" | "playlist";
  id: string;
  provider: MusicProviderId | "flick";
  title: string;
  subtitle: string;
  artworkUrl?: string | null;
  durationSec?: number;
}
