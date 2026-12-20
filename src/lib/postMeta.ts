/**
 * Lightweight inline metadata encoding for Flick posts & community notes.
 * Stores optional X-inspired metadata (reply controls, image alt text, quote post reference,
 * and community context notes) cleanly inside existing `posts.content` / `comments.content`
 * fields with zero schema changes required.
 */

export type ReplyPolicy = "everyone" | "following" | "none";

export interface PostMeta {
  replyPolicy: ReplyPolicy;
  altText?: string;
  quotedPostId?: string;
}

export interface ParsedPostContent {
  text: string;
  meta: PostMeta;
}

const META_REGEX = /\n?\[\[FLICK_META:([A-Za-z0-9+/=]+)\]\]$/;
const NOTE_PREFIX = "[FLICK_NOTE]";
const NOTE_VOTE_PREFIX = "[FLICK_NOTE_VOTE|";

function toBase64(str: string): string {
  try {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  } catch {
    return "";
  }
}

function fromBase64(b64: string): string {
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

export function encodePostMeta(text: string, meta?: Partial<PostMeta>): string {
  const cleanText = stripPostMeta(text);
  const payload: Record<string, string> = {};

  if (meta?.replyPolicy && meta.replyPolicy !== "everyone") {
    payload.rp = meta.replyPolicy;
  }
  if (meta?.altText && meta.altText.trim()) {
    payload.alt = meta.altText.trim().slice(0, 480);
  }
  if (meta?.quotedPostId && meta.quotedPostId.trim()) {
    payload.qt = meta.quotedPostId.trim();
  }

  if (Object.keys(payload).length === 0) return cleanText;
  const encoded = toBase64(JSON.stringify(payload));
  if (!encoded) return cleanText;
  return `${cleanText}\n[[FLICK_META:${encoded}]]`;
}

export function parsePostMeta(rawContent: string | null | undefined): ParsedPostContent {
  const raw = rawContent || "";
  const match = raw.match(META_REGEX);
  if (!match) {
    return { text: raw, meta: { replyPolicy: "everyone" } };
  }

  const text = raw.replace(META_REGEX, "").trimEnd();
  try {
    const parsed = JSON.parse(fromBase64(match[1])) as Record<string, unknown>;
    const rp =
      parsed.rp === "following" || parsed.rp === "none" ? (parsed.rp as ReplyPolicy) : "everyone";
    const altText = typeof parsed.alt === "string" && parsed.alt.trim() ? parsed.alt.trim() : undefined;
    const quotedPostId = typeof parsed.qt === "string" && parsed.qt.trim() ? parsed.qt.trim() : undefined;
    return {
      text,
      meta: { replyPolicy: rp, altText, quotedPostId },
    };
  } catch {
    return { text, meta: { replyPolicy: "everyone" } };
  }
}

export function stripPostMeta(rawContent: string | null | undefined): string {
  return (rawContent || "").replace(META_REGEX, "").trimEnd();
}

export function getReplyPolicyLabel(policy: ReplyPolicy): string {
  if (policy === "following") return "People you follow";
  if (policy === "none") return "No one can reply";
  return "Everyone can reply";
}

// ---------- Community Context Notes (stored cleanly in `comments`) ----------

export function isCommunityNoteComment(content: string | null | undefined): boolean {
  return Boolean(content && content.startsWith(NOTE_PREFIX));
}

export function isNoteVoteComment(content: string | null | undefined): boolean {
  return Boolean(content && content.startsWith(NOTE_VOTE_PREFIX));
}

export function encodeCommunityNote(text: string): string {
  return `${NOTE_PREFIX}${text.trim().slice(0, 400)}`;
}

export function parseCommunityNoteText(content: string): string {
  return content.startsWith(NOTE_PREFIX) ? content.slice(NOTE_PREFIX.length).trim() : content;
}

export function encodeNoteVote(noteId: string, helpful: boolean): string {
  return `${NOTE_VOTE_PREFIX}${noteId}|${helpful ? "up" : "down"}]`;
}

export function parseNoteVote(content: string): { noteId: string; helpful: boolean } | null {
  if (!isNoteVoteComment(content)) return null;
  const match = content.match(/^\[FLICK_NOTE_VOTE\|([^|\]]+)\|(up|down)\]$/);
  if (!match) return null;
  return { noteId: match[1], helpful: match[2] === "up" };
}

export function isRegularComment(content: string | null | undefined): boolean {
  return !isCommunityNoteComment(content) && !isNoteVoteComment(content);
}
