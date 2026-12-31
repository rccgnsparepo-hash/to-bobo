import type { MusicSharePayload } from "@/lib/music/types";

const PREFIX = "[[FLICK_MUSIC:";
const SUFFIX = "]]";

export function encodeMusicShareMessage(payload: MusicSharePayload): string {
  const safe: MusicSharePayload = {
    kind: payload.kind,
    id: payload.id,
    provider: payload.provider,
    title: payload.title.slice(0, 120),
    subtitle: payload.subtitle.slice(0, 120),
    artworkUrl: payload.artworkUrl ?? null,
    durationSec: payload.durationSec,
  };
  return `${PREFIX}${JSON.stringify(safe)}${SUFFIX}`;
}

export function parseMusicShareMessage(text: string | null | undefined): MusicSharePayload | null {
  if (!text) return null;
  const start = text.indexOf(PREFIX);
  if (start === -1) return null;
  const end = text.indexOf(SUFFIX, start + PREFIX.length);
  if (end === -1) return null;
  try {
    const raw = text.slice(start + PREFIX.length, end);
    const parsed = JSON.parse(raw) as Partial<MusicSharePayload>;
    if (!parsed?.id || !parsed?.title || !parsed?.kind) return null;
    return {
      kind: parsed.kind,
      id: String(parsed.id),
      provider: parsed.provider || "audius",
      title: String(parsed.title),
      subtitle: String(parsed.subtitle || ""),
      artworkUrl: parsed.artworkUrl ?? null,
      durationSec: typeof parsed.durationSec === "number" ? parsed.durationSec : undefined,
    };
  } catch {
    return null;
  }
}

export function stripMusicShareToken(text: string | null | undefined): string {
  if (!text) return "";
  const start = text.indexOf(PREFIX);
  if (start === -1) return text;
  const end = text.indexOf(SUFFIX, start + PREFIX.length);
  if (end === -1) return text;
  return `${text.slice(0, start)} ${text.slice(end + SUFFIX.length)}`.trim();
}
