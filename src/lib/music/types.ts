/**
 * Provider-agnostic music domain models for Flick Music.
 * Audius is the primary live provider; Jamendo or Navidrome can implement
 * MusicProviderClient without rewriting UI or player components.
 */

export type MusicProviderId = "audius" | "jamendo" | "navidrome";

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
  description?: string | null;
  tags?: string[];
  playCount?: number;
  favoriteCount?: number;
  repostCount?: number;
  streamable: boolean;
  isGated?: boolean;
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
  kind: "track" | "artist" | "playlist";
  id: string;
  provider: MusicProviderId | "flick";
  title: string;
  subtitle: string;
  artworkUrl?: string | null;
  durationSec?: number;
}
