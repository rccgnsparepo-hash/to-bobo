import { supabase } from "@/integrations/supabase/client";

export type AnonymousCategoryId =
  | "confession"
  | "hot_take"
  | "roast"
  | "campus_tea"
  | "crush"
  | "dare";

export type AnonymousRatingKey = "anon_deadly" | "anon_savage" | "anon_wild" | "anon_weak";

export interface AnonymousCategoryMeta {
  id: AnonymousCategoryId;
  label: string;
  description: string;
  placeholder: string;
}

export const ANONYMOUS_CATEGORIES: AnonymousCategoryMeta[] = [
  {
    id: "confession",
    label: "Confession",
    description: "Unfiltered secrets you never say out loud",
    placeholder: "Drop the secret nobody knows about you…",
  },
  {
    id: "hot_take",
    label: "Hot Take",
    description: "Unpopular opinions that start debates",
    placeholder: "What opinion would get you cancelled in the group chat?",
  },
  {
    id: "roast",
    label: "Savage Roast",
    description: "Sharp, ruthless truths & callouts",
    placeholder: "Drop a ruthless truth (keep it smart, no threats)…",
  },
  {
    id: "campus_tea",
    label: "Tea & Rumors",
    description: "Late-night whispers around your circle",
    placeholder: "What is everyone pretending not to notice?",
  },
  {
    id: "crush",
    label: "Secret Crush",
    description: "Anonymous shoot-your-shot messages",
    placeholder: "Tell them what you’re too shy to DM…",
  },
  {
    id: "dare",
    label: "Dare & Prompt",
    description: "Questions and dares for anyone brave enough",
    placeholder: "Leave an anonymous question or dare…",
  },
];

export const ANONYMOUS_RATINGS: {
  key: AnonymousRatingKey;
  label: string;
  heatWeight: number;
  starValue: number;
  accentClass: string;
  activeClass: string;
}[] = [
  {
    key: "anon_deadly",
    label: "Deadly",
    heatWeight: 5,
    starValue: 5,
    accentClass: "text-rose-400",
    activeClass: "bg-rose-500/20 border-rose-500/60 text-rose-300",
  },
  {
    key: "anon_savage",
    label: "Savage",
    heatWeight: 3,
    starValue: 4,
    accentClass: "text-orange-400",
    activeClass: "bg-orange-500/20 border-orange-500/60 text-orange-300",
  },
  {
    key: "anon_wild",
    label: "Wild",
    heatWeight: 2,
    starValue: 3,
    accentClass: "text-amber-300",
    activeClass: "bg-amber-400/20 border-amber-400/60 text-amber-200",
  },
  {
    key: "anon_weak",
    label: "Weak",
    heatWeight: -1,
    starValue: 1,
    accentClass: "text-sky-300",
    activeClass: "bg-sky-500/15 border-sky-400/50 text-sky-200",
  },
];

const RATING_META_BY_KEY = new Map(ANONYMOUS_RATINGS.map((r) => [r.key, r]));
const RATING_KEYS = new Set<string>(ANONYMOUS_RATINGS.map((r) => r.key));

export interface ParsedAnonymousDrop {
  category: AnonymousCategoryId;
  categoryLabel: string;
  prompt: string;
  body: string;
  isBoxDrop: boolean;
  boxToken: string | null;
}

export interface AnonymousDrop {
  id: string;
  alias: string;
  category: AnonymousCategoryId;
  categoryLabel: string;
  prompt: string;
  body: string;
  createdAt: string;
  isBoxDrop: boolean;
  boxToken: string | null;
  counts: Record<AnonymousRatingKey, number>;
  myRating: AnonymousRatingKey | null;
  totalVotes: number;
  heatScore: number;
  avgRating: number | null;
  replyCount: number;
  rank: number;
}

export interface AnonymousReply {
  id: string;
  postId: string;
  alias: string;
  content: string;
  createdAt: string;
}

const ENVELOPE_PREFIX = "[FLICK_ANON|";
const sanitizeField = (val: string) =>
  val.replace(/[\r\n|[\]]+/g, " ").replace(/\s+/g, " ").trim();

export function isAnonymousPost(content: string | null | undefined): boolean {
  return Boolean(content && content.startsWith(ENVELOPE_PREFIX));
}

export function isValidAnonymousCategory(val: string | null | undefined): val is AnonymousCategoryId {
  return ANONYMOUS_CATEGORIES.some((c) => c.id === val);
}

export function getAnonymousCategoryMeta(id: string | null | undefined): AnonymousCategoryMeta {
  return ANONYMOUS_CATEGORIES.find((c) => c.id === id) || ANONYMOUS_CATEGORIES[0];
}

/** Deterministic non-reversible alias strictly derived from post/comment ID — never user ID. */
export function buildMaskedAlias(entityId: string, kind: "Drop" | "Anon" = "Drop"): string {
  let hash = 0;
  for (let i = 0; i < entityId.length; i++) {
    hash = (hash * 31 + entityId.charCodeAt(i)) >>> 0;
  }
  const code = hash.toString(16).toUpperCase().padStart(4, "0").slice(-4);
  return `${kind} #${code}`;
}

export function encodeAnonymousPost(input: {
  category: AnonymousCategoryId;
  prompt?: string;
  body: string;
  boxToken?: string | null;
}): string {
  const cat = getAnonymousCategoryMeta(input.category);
  const parts = [`cat=${cat.id}`];
  const cleanPrompt = sanitizeField(input.prompt || "");
  if (cleanPrompt) parts.push(`prompt=${cleanPrompt.slice(0, 80)}`);
  const cleanBox = sanitizeField(input.boxToken || "");
  if (cleanBox) parts.push(`box=${cleanBox.slice(0, 24)}`);
  return `[FLICK_ANON|${parts.join("|")}]\n${input.body.trim()}`;
}

export function parseAnonymousPost(
  content: string | null | undefined
): ParsedAnonymousDrop | null {
  if (!content) return null;
  const match = content.match(/^\[FLICK_ANON\|([^\]]+)\]\s*\n?([\s\S]*)$/);
  if (!match) return null;

  const fields: Record<string, string> = {};
  for (const pair of match[1].split("|")) {
    const eq = pair.indexOf("=");
    if (eq > 0) {
      fields[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
    }
  }

  const meta = getAnonymousCategoryMeta(fields.cat);
  const boxToken = fields.box ? fields.box : null;
  return {
    category: meta.id,
    categoryLabel: meta.label,
    prompt: fields.prompt || "",
    body: (match[2] || "").trim(),
    isBoxDrop: Boolean(boxToken),
    boxToken,
  };
}

/** Generate a short non-identifiable link code for someone's anonymous drop box (stored locally). */
export function getOrCreateAnonymousBoxCode(userId?: string | null): string {
  const key = userId ? `flick:anon_box_code:${userId}` : "flick:anon_box_code:guest";
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[A-Z0-9]{6,10}$/.test(existing)) return existing;
    const raw = crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
    localStorage.setItem(key, raw);
    return raw;
  } catch {
    return "VAULT001";
  }
}

export function computeHeatAndRating(counts: Record<AnonymousRatingKey, number>): {
  totalVotes: number;
  heatScore: number;
  avgRating: number | null;
} {
  let totalVotes = 0;
  let heatScore = 0;
  let starSum = 0;

  for (const r of ANONYMOUS_RATINGS) {
    const c = counts[r.key] || 0;
    totalVotes += c;
    heatScore += c * r.heatWeight;
    starSum += c * r.starValue;
  }

  const avgRating = totalVotes > 0 ? Math.round((starSum / totalVotes) * 10) / 10 : null;
  return { totalVotes, heatScore, avgRating };
}

export function computeRankings(drops: AnonymousDrop[]): AnonymousDrop[] {
  const ranked = [...drops].sort((a, b) => {
    if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
    if (b.totalVotes !== a.totalVotes) return b.totalVotes - a.totalVotes;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
  return ranked.map((d, idx) => ({ ...d, rank: idx + 1 }));
}

export async function fetchAnonymousDrops(currentUserId?: string | null): Promise<AnonymousDrop[]> {
  // STRICT PRIVACY: never select author_id or join profiles
  const { data: postRows, error } = await supabase
    .from("posts")
    .select("id, content, created_at")
    .ilike("content", "[FLICK_ANON|%")
    .order("created_at", { ascending: false })
    .limit(120);

  if (error) throw error;
  const rows = (postRows || []) as { id: string; content: string; created_at: string }[];
  const postIds = rows.map((r) => r.id);

  const countsMap = new Map<string, Record<AnonymousRatingKey, number>>();
  const myRatingMap = new Map<string, AnonymousRatingKey>();
  const replyCountMap = new Map<string, number>();

  if (postIds.length > 0) {
    const [reactRes, commentRes] = await Promise.all([
      supabase
        .from("reactions")
        .select("post_id, emoji, user_id")
        .in("post_id", postIds),
      supabase
        .from("comments")
        .select("post_id")
        .in("post_id", postIds),
    ]);

    for (const row of (reactRes.data || []) as { post_id: string; emoji: string; user_id: string }[]) {
      if (!RATING_KEYS.has(row.emoji)) continue;
      const key = row.emoji as AnonymousRatingKey;
      const curr = countsMap.get(row.post_id) || {
        anon_deadly: 0,
        anon_savage: 0,
        anon_wild: 0,
        anon_weak: 0,
      };
      curr[key] = (curr[key] || 0) + 1;
      countsMap.set(row.post_id, curr);
      if (currentUserId && row.user_id === currentUserId) {
        myRatingMap.set(row.post_id, key);
      }
    }

    for (const row of (commentRes.data || []) as { post_id: string }[]) {
      replyCountMap.set(row.post_id, (replyCountMap.get(row.post_id) || 0) + 1);
    }
  }

  const parsedDrops: AnonymousDrop[] = [];
  for (const row of rows) {
    const parsed = parseAnonymousPost(row.content);
    if (!parsed) continue;
    const counts: Record<AnonymousRatingKey, number> = countsMap.get(row.id) || {
      anon_deadly: 0,
      anon_savage: 0,
      anon_wild: 0,
      anon_weak: 0,
    };
    const { totalVotes, heatScore, avgRating } = computeHeatAndRating(counts);
    parsedDrops.push({
      id: row.id,
      alias: buildMaskedAlias(row.id, "Drop"),
      category: parsed.category,
      categoryLabel: parsed.categoryLabel,
      prompt: parsed.prompt,
      body: parsed.body,
      createdAt: row.created_at,
      isBoxDrop: parsed.isBoxDrop,
      boxToken: parsed.boxToken,
      counts,
      myRating: myRatingMap.get(row.id) || null,
      totalVotes,
      heatScore,
      avgRating,
      replyCount: replyCountMap.get(row.id) || 0,
      rank: 0,
    });
  }

  const ranked = computeRankings(parsedDrops);
  const rankById = new Map(ranked.map((d) => [d.id, d.rank]));
  return parsedDrops.map((d) => ({ ...d, rank: rankById.get(d.id) || 0 }));
}

export async function publishAnonymousDrop(input: {
  userId: string;
  category: AnonymousCategoryId;
  prompt?: string;
  body: string;
  boxToken?: string | null;
}): Promise<AnonymousDrop> {
  const content = encodeAnonymousPost({
    category: input.category,
    prompt: input.prompt,
    body: input.body,
    boxToken: input.boxToken,
  });

  // Never emit public notifications or link profile details in UI
  const { data, error } = await supabase
    .from("posts")
    .insert({
      author_id: input.userId,
      content,
      media_type: "text",
      image_url: null,
      media_url: null,
    })
    .select("id, content, created_at")
    .single();

  if (error || !data) throw error || new Error("Could not drop anonymous message");

  const parsed = parseAnonymousPost(data.content)!;
  return {
    id: data.id,
    alias: buildMaskedAlias(data.id, "Drop"),
    category: parsed.category,
    categoryLabel: parsed.categoryLabel,
    prompt: parsed.prompt,
    body: parsed.body,
    createdAt: data.created_at,
    isBoxDrop: parsed.isBoxDrop,
    boxToken: parsed.boxToken,
    counts: { anon_deadly: 0, anon_savage: 0, anon_wild: 0, anon_weak: 0 },
    myRating: null,
    totalVotes: 0,
    heatScore: 0,
    avgRating: null,
    replyCount: 0,
    rank: 0,
  };
}

export async function toggleAnonymousRating(input: {
  postId: string;
  userId: string;
  rating: AnonymousRatingKey;
  currentRating: AnonymousRatingKey | null;
}): Promise<AnonymousRatingKey | null> {
  const keysToClear = Array.from(RATING_KEYS);
  // Remove any existing anonymous rating by this user on this post
  await supabase
    .from("reactions")
    .delete()
    .eq("post_id", input.postId)
    .eq("user_id", input.userId)
    .in("emoji", keysToClear);

  if (input.currentRating === input.rating) {
    return null;
  }

  const { error } = await supabase.from("reactions").insert({
    post_id: input.postId,
    user_id: input.userId,
    emoji: input.rating,
  });
  if (error) throw error;
  return input.rating;
}

export async function fetchAnonymousReplies(postId: string): Promise<AnonymousReply[]> {
  // STRICT PRIVACY: never select author_id or join profiles
  const { data, error } = await supabase
    .from("comments")
    .select("id, post_id, content, created_at")
    .eq("post_id", postId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return (data || []).map((row) => ({
    id: row.id,
    postId: row.post_id,
    alias: buildMaskedAlias(row.id, "Anon"),
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function addAnonymousReply(input: {
  postId: string;
  userId: string;
  content: string;
}): Promise<AnonymousReply> {
  const { data, error } = await supabase
    .from("comments")
    .insert({
      post_id: input.postId,
      author_id: input.userId,
      content: input.content.trim(),
    })
    .select("id, post_id, content, created_at")
    .single();

  if (error || !data) throw error || new Error("Could not post anonymous reply");
  return {
    id: data.id,
    postId: data.post_id,
    alias: buildMaskedAlias(data.id, "Anon"),
    content: data.content,
    createdAt: data.created_at,
  };
}

export async function reportAnonymousDrop(input: {
  postId: string;
  reporterId: string;
  reason: string;
}): Promise<void> {
  const { error } = await supabase.from("moderation_reports").insert({
    reporter_id: input.reporterId,
    target_id: input.postId,
    target_type: "post",
    reason: input.reason,
    note: "Reported from Flick Anonymous Vault",
  });
  if (error) throw error;
}

export function getHeatTierLabel(heatScore: number): string {
  if (heatScore >= 25) return "Lethal";
  if (heatScore >= 12) return "Ruthless";
  if (heatScore >= 5) return "Heated";
  if (heatScore > 0) return "Warming";
  return "Unrated";
}

export function getRatingMeta(key: AnonymousRatingKey) {
  return RATING_META_BY_KEY.get(key);
}
