/**
 * Core music domain models for Flick Music (powered by Audius).
 */

export type MusicProviderId = "audius" | "jamendo" | "navidrome" | "musicbrainz";

export type PlaybackAuthStatus = "playable" | "gated" | "unavailable";

export type MusicPlaybackAvailability = "full" | "preview" | "metadata_only" | "unavailable";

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
  /** Honest playback capability separate from catalogue metadata discovery. */
  playbackAvailability?: MusicPlaybackAvailability;
  /** True only when the upstream source explicitly permits offline caching. */
  downloadAllowed?: boolean;
  /** Canonical MusicBrainz recording MBID when enriched from MusicBrainz metadata. */
  musicBrainzId?: string | null;
  metadataSource?: MusicProviderId;
  permalink?: string | null;
  streamUrl?: string | null;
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

export type RepeatMode = "off" | "all" | "one";

export interface MusicSharePayload {
  kind: "track" | "artist" | "playlist" | "room";
  id: string;
  provider: MusicProviderId | "flick";
  title: string;
  subtitle: string;
  artworkUrl?: string | null;
  durationSec?: number;
}
