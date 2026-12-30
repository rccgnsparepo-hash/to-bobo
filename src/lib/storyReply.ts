/**
 * Structured Story Reply encoder/decoder stored inside message `reply_snippet`
 * (zero database schema migration required, 100% backwards-compatible with plain-text snippets).
 *
 * Format:
 *   [STORY_REPLY|id=<storyId>|author=<handle>|thumb=<encodedUrl>|caption=<encodedText>]
 */

export interface StoryReplyMeta {
  storyId: string;
  authorHandle: string;
  thumbUrl: string | null;
  caption: string;
}

const PREFIX = "[STORY_REPLY|";
const SUFFIX = "]";

function safeThumbUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("/")) {
    return trimmed;
  }
  return null;
}

export function encodeStoryReplySnippet(meta: {
  storyId: string;
  authorHandle?: string | null;
  thumbUrl?: string | null;
  caption?: string | null;
}): string {
  const id = encodeURIComponent(String(meta.storyId || "").trim().slice(0, 120));
  const author = encodeURIComponent(String(meta.authorHandle || "").trim().replace(/^@+/, "").slice(0, 48));
  const thumb = encodeURIComponent(String(safeThumbUrl(meta.thumbUrl || "") || "").slice(0, 400));
  const caption = encodeURIComponent(String(meta.caption || "").trim().slice(0, 100));
  return `${PREFIX}id=${id}|author=${author}|thumb=${thumb}|caption=${caption}${SUFFIX}`;
}

export function parseStoryReplySnippet(snippet: string | null | undefined): StoryReplyMeta | null {
  if (!snippet || typeof snippet !== "string") return null;
  if (!snippet.startsWith(PREFIX) || !snippet.endsWith(SUFFIX)) return null;

  const inner = snippet.slice(PREFIX.length, -SUFFIX.length);
  const fields: Record<string, string> = {};
  for (const part of inner.split("|")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1);
    try {
      fields[key] = decodeURIComponent(rawVal);
    } catch {
      fields[key] = rawVal;
    }
  }

  if (!fields.id) return null;
  return {
    storyId: fields.id,
    authorHandle: fields.author || "",
    thumbUrl: safeThumbUrl(fields.thumb || ""),
    caption: fields.caption || "",
  };
}

export function storyDeepLinkPath(storyId: string): string {
  return `/?story=${encodeURIComponent(storyId)}`;
}
