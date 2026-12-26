// FYOP (Find Your Own Pattern) Discovery Engine
// Indexes real Flick post metadata, cached media URLs, file extensions, timestamps,
// hashtags, @mentions, and author fingerprints to find matching people or content.
import type { PostRow } from "@/components/PostCard";

export const FYOP_CACHE_KEY = "flick:fyop_pattern_cache_v1";

export const KNOWN_EXTENSIONS = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
  "mp4",
  "mov",
  "webm",
  "mp3",
  "wav",
  "pdf",
] as const;

export interface FyopIndexedPost {
  postId: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string | null;
  createdAt: string;
  hourBucket: number;
  dayOfWeek: number;
  mediaType: string;
  fileExt: string | null;
  mediaHost: string | null;
  mediaUrl: string | null;
  content: string;
  hashtags: string[];
  mentions: string[];
  tokens: string[];
}

export interface FyopMatch {
  post: FyopIndexedPost;
  score: number;
  signals: string[];
}

export interface FyopPersonMatch {
  authorId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  score: number;
  postCount: number;
  extensions: string[];
  topSignals: string[];
  samplePostId: string;
}

export function extractFileExtension(url?: string | null): string | null {
  if (!url) return null;
  try {
    const clean = url.split("?")[0].split("#")[0];
    const lastSeg = clean.split("/").pop() || "";
    const dot = lastSeg.lastIndexOf(".");
    if (dot < 0 || dot === lastSeg.length - 1) return null;
    const ext = lastSeg.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
    return ext && ext.length <= 5 ? ext : null;
  } catch {
    return null;
  }
}

export function isInternalMediaHost(urlOrHost?: string | null): boolean {
  if (!urlOrHost) return false;
  const raw = urlOrHost.trim().toLowerCase();
  if (raw.includes("/storage/v1/object/")) return true;
  let host = raw;
  try {
    if (/^https?:\/\//.test(raw)) {
      host = new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
    }
  } catch {
    host = raw.split("/")[0].replace(/^www\./, "");
  }
  return (
    host.endsWith(".supabase.co") ||
    host.endsWith(".supabase.in") ||
    host.endsWith(".supabase.net") ||
    host === "supabase.co"
  );
}

function extractHost(url?: string | null): string | null {
  if (!url || isInternalMediaHost(url)) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return isInternalMediaHost(host) ? null : host;
  } catch {
    return null;
  }
}

function tokenize(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9@#._\s-]/g, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ).slice(0, 60);
}

export function buildFyopRecord(post: PostRow): FyopIndexedPost | null {
  if (!post.author?.id || post.content?.startsWith("[FLICK_ANON|")) return null;
  const text = post.content || "";
  const mediaUrl = post.media_url || post.image_url || null;
  const ext = extractFileExtension(mediaUrl);
  const dt = new Date(post.created_at);
  const hashtags = Array.from(
    new Set((text.match(/#([a-zA-Z0-9_]{2,32})/g) || []).map((t) => t.toLowerCase())),
  );
  const mentions = Array.from(
    new Set((text.match(/@([a-zA-Z0-9_.]{2,32})/g) || []).map((t) => t.toLowerCase())),
  );
  return {
    postId: post.id,
    authorId: post.author.id,
    authorHandle: post.author.handle || "user",
    authorName: post.author.display_name || post.author.handle || "Flicker",
    authorAvatar: post.author.avatar_url ?? null,
    createdAt: post.created_at,
    hourBucket: Number.isNaN(dt.getTime()) ? -1 : dt.getHours(),
    dayOfWeek: Number.isNaN(dt.getTime()) ? -1 : dt.getDay(),
    mediaType: post.media_type || (mediaUrl ? "media" : "text"),
    fileExt: ext,
    mediaHost: extractHost(mediaUrl),
    mediaUrl,
    content: text.slice(0, 400),
    hashtags,
    mentions,
    tokens: tokenize(`${text} ${post.author.handle || ""} ${post.author.display_name || ""} ${ext ? `.${ext}` : ""}`),
  };
}

export function loadFyopCache(): FyopIndexedPost[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(FYOP_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FyopIndexedPost[]) : [];
  } catch {
    return [];
  }
}

export function mergeAndSaveFyopCache(posts: PostRow[]): FyopIndexedPost[] {
  const map = new Map<string, FyopIndexedPost>();
  for (const prev of loadFyopCache()) {
    if (prev?.postId) map.set(prev.postId, prev);
  }
  for (const p of posts) {
    const rec = buildFyopRecord(p);
    if (rec) map.set(rec.postId, rec);
  }
  const merged = Array.from(map.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 250);
  try {
    localStorage.setItem(FYOP_CACHE_KEY, JSON.stringify(merged));
  } catch {}
  return merged;
}

export function getExtensionStats(index: FyopIndexedPost[]): Array<{ ext: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of index) {
    if (!item.fileExt) continue;
    counts.set(item.fileExt, (counts.get(item.fileExt) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([ext, count]) => ({ ext, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

export function runFyopSearch(
  index: FyopIndexedPost[],
  rawQuery: string,
  extFilter: string | null,
): { posts: FyopMatch[]; people: FyopPersonMatch[] } {
  const q = rawQuery.trim().toLowerCase();
  const qTokens = q ? tokenize(q) : [];
  const normalizedExt = extFilter ? extFilter.replace(/^\./, "").toLowerCase() : null;

  const postMatches: FyopMatch[] = [];

  for (const item of index) {
    if (normalizedExt && item.fileExt !== normalizedExt) continue;

    let score = 0;
    const signals: string[] = [];

    if (normalizedExt && item.fileExt === normalizedExt) {
      score += 4;
      signals.push(`.${item.fileExt} file`);
    }

    if (q) {
      // Direct extension query like ".mp4"
      if (q.startsWith(".") && item.fileExt === q.slice(1)) {
        score += 6;
        signals.push(`Extension .${item.fileExt}`);
      }
      if (item.authorHandle.toLowerCase().includes(q.replace(/^@/, ""))) {
        score += 6;
        signals.push(`@${item.authorHandle}`);
      }
      if (item.authorName.toLowerCase().includes(q)) {
        score += 5;
        signals.push("Creator name");
      }
      if (item.mediaHost && item.mediaHost.includes(q)) {
        score += 4;
        signals.push(`Host: ${item.mediaHost}`);
      }
      if (item.mediaType.toLowerCase() === q) {
        score += 4;
        signals.push(`Type: ${item.mediaType}`);
      }

      for (const tok of qTokens) {
        const cleanTok = tok.replace(/^\./, "");
        if (item.fileExt === cleanTok && tok.startsWith(".")) {
          score += 5;
          signals.push(`.${item.fileExt}`);
        } else if (item.hashtags.some((h) => h.includes(tok))) {
          score += 4;
          signals.push(`Tag match`);
        } else if (item.mentions.some((m) => m.includes(tok))) {
          score += 4;
          signals.push(`Mention match`);
        } else if (item.content.toLowerCase().includes(tok)) {
          score += 2.5;
          signals.push(`Keyword: ${tok}`);
        } else if (item.tokens.some((t) => t.startsWith(tok))) {
          score += 1.5;
          signals.push(`Pattern: ${tok}`);
        }
      }
    } else if (!normalizedExt) {
      // Browse mode: rank richer metadata records first
      score = (item.fileExt ? 2 : 0) + item.hashtags.length + (item.mediaUrl ? 1 : 0);
      if (item.fileExt) signals.push(`.${item.fileExt}`);
      if (item.hashtags[0]) signals.push(item.hashtags[0]);
      if (item.mediaHost) signals.push(item.mediaHost);
    }

    if (score > 0 || (!q && !normalizedExt)) {
      postMatches.push({
        post: item,
        score,
        signals: Array.from(new Set(signals)).slice(0, 3),
      });
    }
  }

  postMatches.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.post.createdAt).getTime() - new Date(a.post.createdAt).getTime();
  });

  // Group matched posts by creator fingerprint
  const peopleMap = new Map<string, FyopPersonMatch>();
  for (const m of postMatches) {
    const existing = peopleMap.get(m.post.authorId);
    if (!existing) {
      peopleMap.set(m.post.authorId, {
        authorId: m.post.authorId,
        handle: m.post.authorHandle,
        displayName: m.post.authorName,
        avatarUrl: m.post.authorAvatar,
        score: m.score,
        postCount: 1,
        extensions: m.post.fileExt ? [m.post.fileExt] : [],
        topSignals: [...m.signals],
        samplePostId: m.post.postId,
      });
    } else {
      existing.score += m.score * 0.6;
      existing.postCount += 1;
      if (m.post.fileExt && !existing.extensions.includes(m.post.fileExt)) {
        existing.extensions.push(m.post.fileExt);
      }
      for (const s of m.signals) {
        if (!existing.topSignals.includes(s) && existing.topSignals.length < 3) {
          existing.topSignals.push(s);
        }
      }
    }
  }

  return {
    posts: postMatches.slice(0, 30),
    people: Array.from(peopleMap.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 12),
  };
}
