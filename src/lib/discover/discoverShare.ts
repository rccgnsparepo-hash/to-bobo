import type { DiscoverVideoItem } from "./types";

const PREFIX = "[[FLICK_DISCOVER:";
const SUFFIX = "]]";

export interface DiscoverSharePayload {
  id: string;
  videoId: string;
  title: string;
  creatorName: string;
  creatorHandle?: string;
  creatorAvatar?: string;
  posterUrl: string;
  category: string;
  durationFormatted?: string;
  sourceLabel?: string;
  origin?: "youtube" | "flick_native";
}

export function encodeDiscoverShareMessage(item: DiscoverVideoItem): string {
  const safe: DiscoverSharePayload = {
    id: item.id,
    videoId: item.videoId,
    title: item.title.slice(0, 120),
    creatorName: item.creator.name.slice(0, 60),
    creatorHandle: item.creator.handle,
    creatorAvatar: item.creator.avatarUrl,
    posterUrl: item.posterLargeUrl || item.posterUrl,
    category: item.category,
    durationFormatted: item.durationFormatted,
    sourceLabel: item.sourceLabel || "YouTube",
    origin: item.origin,
  };
  return `${PREFIX}${JSON.stringify(safe)}${SUFFIX}`;
}

export function parseDiscoverShareMessage(
  text: string | null | undefined,
): DiscoverSharePayload | null {
  if (!text) return null;
  const start = text.indexOf(PREFIX);
  if (start === -1) return null;
  const end = text.indexOf(SUFFIX, start + PREFIX.length);
  if (end === -1) return null;

  try {
    const raw = text.slice(start + PREFIX.length, end);
    const parsed = JSON.parse(raw) as Partial<DiscoverSharePayload>;
    if (!parsed?.videoId || !parsed?.title) return null;
    return {
      id: parsed.id || `yt_${parsed.videoId}`,
      videoId: parsed.videoId,
      title: parsed.title,
      creatorName: parsed.creatorName || "Creator",
      creatorHandle: parsed.creatorHandle,
      creatorAvatar: parsed.creatorAvatar,
      posterUrl: parsed.posterUrl || `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
      category: parsed.category || "Entertainment",
      durationFormatted: parsed.durationFormatted,
      sourceLabel: parsed.sourceLabel || "YouTube",
      origin: parsed.origin || "youtube",
    };
  } catch {
    return null;
  }
}

export function stripDiscoverShareToken(text: string | null | undefined): string {
  if (!text) return "";
  const start = text.indexOf(PREFIX);
  if (start === -1) return text;
  const end = text.indexOf(SUFFIX, start + PREFIX.length);
  if (end === -1) return text.slice(0, start).trim();
  return `${text.slice(0, start)} ${text.slice(end + SUFFIX.length)}`.trim();
}

export function formatDiscoverSharePreview(
  input: string | DiscoverSharePayload | null | undefined,
): string | null {
  if (!input) return null;
  const payload = typeof input === "string" ? parseDiscoverShareMessage(input) : input;
  if (!payload) return null;
  return `🎬 ${payload.title} — ${payload.creatorName}`;
}
