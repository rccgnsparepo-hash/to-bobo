import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export type InstitutionNewsCategoryId =
  | "campus"
  | "official"
  | "sports"
  | "tech"
  | "events"
  | "safety"
  | "local"
  | "culture";

export type InstitutionType =
  | "University / Faculty"
  | "Media / Press"
  | "Student Org / Club"
  | "Civic / Public Agency"
  | "Organization / Brand";

export type NewsUrgency = "standard" | "breaking";

export interface InstitutionCategoryMeta {
  id: InstitutionNewsCategoryId;
  label: string;
  hashtag: string;
  accentHex: string;
  description: string;
}

export const INSTITUTION_NEWS_CATEGORIES: InstitutionCategoryMeta[] = [
  {
    id: "campus",
    label: "Campus & Academic",
    hashtag: "#CampusNews",
    accentHex: "#c5e863",
    description: "Lectures, timetables, academic calendars & department notices",
  },
  {
    id: "official",
    label: "Official Notice",
    hashtag: "#OfficialNotice",
    accentHex: "#38bdf8",
    description: "Administrative directives, policy updates & formal releases",
  },
  {
    id: "sports",
    label: "Sports & Athletics",
    hashtag: "#SportsWire",
    accentHex: "#34d399",
    description: "Fixtures, match scores, leagues & athletics updates",
  },
  {
    id: "tech",
    label: "Tech & Innovation",
    hashtag: "#TechWire",
    accentHex: "#a78bfa",
    description: "Hackathons, lab releases, engineering & product updates",
  },
  {
    id: "events",
    label: "Events & Seminars",
    hashtag: "#Events",
    accentHex: "#fbbf24",
    description: "Town halls, workshops, orientations & live schedules",
  },
  {
    id: "safety",
    label: "Safety & Alerts",
    hashtag: "#SafetyAlert",
    accentHex: "#f43f5e",
    description: "Urgent advisories, weather alerts & campus security",
  },
  {
    id: "local",
    label: "Local & Civic",
    hashtag: "#CivicNews",
    accentHex: "#2dd4bf",
    description: "Community affairs, transit, municipal & regional bulletins",
  },
  {
    id: "culture",
    label: "Arts & Culture",
    hashtag: "#Culture",
    accentHex: "#fb7185",
    description: "Music, exhibitions, media & creative showcases",
  },
];

export const INSTITUTION_TYPES: InstitutionType[] = [
  "University / Faculty",
  "Media / Press",
  "Student Org / Club",
  "Civic / Public Agency",
  "Organization / Brand",
];

export interface InstitutionProfile {
  enabled: boolean;
  institutionName: string;
  institutionType: InstitutionType;
  defaultCategory: InstitutionNewsCategoryId;
  updatedAt: string;
}

export interface ParsedInstitutionalNews {
  category: InstitutionNewsCategoryId;
  categoryLabel: string;
  accentHex: string;
  institutionName: string;
  institutionType: string;
  urgency: NewsUrgency;
  headline: string;
  body: string;
}

const STORAGE_PREFIX = "flick:institution_profile:";
const FOLLOWED_CATS_PREFIX = "flick:followed_news_cats:";

export function getCategoryMeta(id: string | null | undefined): InstitutionCategoryMeta {
  return (
    INSTITUTION_NEWS_CATEGORIES.find((c) => c.id === id) ||
    INSTITUTION_NEWS_CATEGORIES[0]
  );
}

export function isValidNewsCategory(id: string | null | undefined): id is InstitutionNewsCategoryId {
  return INSTITUTION_NEWS_CATEGORIES.some((c) => c.id === id);
}

export function isInstitutionalNewsPost(content: string | null | undefined): boolean {
  return Boolean(content && content.startsWith("[FLICK_NEWS|"));
}

export function readLocalInstitutionProfile(userId?: string | null): InstitutionProfile | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as InstitutionProfile;
  } catch {
    return null;
  }
}

export async function fetchInstitutionProfile(
  userId: string
): Promise<InstitutionProfile | null> {
  const local = readLocalInstitutionProfile(userId);
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj = (data?.theme as Record<string, unknown> | null) || null;
    const remote = themeObj?.institution_profile as InstitutionProfile | undefined;
    if (remote && typeof remote.enabled === "boolean") {
      try {
        localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(remote));
      } catch {
        /* noop */
      }
      return remote;
    }
  } catch {
    /* fallback to local cache */
  }
  return local;
}

export async function saveInstitutionProfile(
  userId: string,
  profile: Omit<InstitutionProfile, "updatedAt">
): Promise<InstitutionProfile> {
  const full: InstitutionProfile = {
    ...profile,
    institutionName: profile.institutionName.trim(),
    updatedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(full));
  } catch {
    /* noop */
  }

  try {
    const { data: current } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const currentTheme = (current?.theme as Record<string, unknown>) || {};
    await supabase.from("user_settings").upsert(
      {
        user_id: userId,
        theme: {
          ...currentTheme,
          institution_profile: full,
        } as unknown as Json,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
  } catch (err) {
    console.warn("[institutionalNews] could not persist institution profile remotely:", err);
  }

  window.dispatchEvent(new CustomEvent("flick:institution-updated", { detail: full }));
  return full;
}

export function readLocalFollowedNewsCategories(
  userId?: string | null
): InstitutionNewsCategoryId[] {
  if (!userId || typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${FOLLOWED_CATS_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is InstitutionNewsCategoryId => isValidNewsCategory(c));
  } catch {
    return [];
  }
}

export async function fetchFollowedNewsCategories(
  userId: string
): Promise<InstitutionNewsCategoryId[]> {
  const local = readLocalFollowedNewsCategories(userId);
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj = (data?.theme as Record<string, unknown> | null) || null;
    const remote = themeObj?.followed_news_categories;
    if (Array.isArray(remote)) {
      const cleaned = remote.filter((c): c is InstitutionNewsCategoryId =>
        isValidNewsCategory(typeof c === "string" ? c : null)
      );
      try {
        localStorage.setItem(`${FOLLOWED_CATS_PREFIX}${userId}`, JSON.stringify(cleaned));
      } catch {
        /* noop */
      }
      return cleaned;
    }
  } catch {
    /* fallback to local cache */
  }
  return local;
}

export async function saveFollowedNewsCategories(
  userId: string,
  categories: InstitutionNewsCategoryId[]
): Promise<InstitutionNewsCategoryId[]> {
  const deduped = Array.from(
    new Set(categories.filter((c): c is InstitutionNewsCategoryId => isValidNewsCategory(c)))
  );

  try {
    localStorage.setItem(`${FOLLOWED_CATS_PREFIX}${userId}`, JSON.stringify(deduped));
  } catch {
    /* noop */
  }

  try {
    const { data: current } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const currentTheme = (current?.theme as Record<string, unknown>) || {};
    await supabase.from("user_settings").upsert(
      {
        user_id: userId,
        theme: {
          ...currentTheme,
          followed_news_categories: deduped,
        } as unknown as Json,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
  } catch (err) {
    console.warn("[institutionalNews] could not persist followed news categories:", err);
  }

  window.dispatchEvent(
    new CustomEvent("flick:news-categories-updated", { detail: deduped })
  );
  return deduped;
}

const sanitizeField = (val: string) =>
  val.replace(/[\r\n|[\]]+/g, " ").replace(/\s+/g, " ").trim();

export function encodeInstitutionalNewsPost(input: {
  category: InstitutionNewsCategoryId;
  institutionName: string;
  institutionType: string;
  urgency: NewsUrgency;
  headline: string;
  body: string;
}): string {
  const catMeta = getCategoryMeta(input.category);
  const header = `[FLICK_NEWS|cat=${catMeta.id}|inst=${sanitizeField(input.institutionName)}|type=${sanitizeField(input.institutionType)}|urgency=${input.urgency}|title=${sanitizeField(input.headline)}]`;
  const trimmedBody = input.body.trim();
  const hasCategoryHashtag = trimmedBody.toLowerCase().includes(catMeta.hashtag.toLowerCase());
  const footer = hasCategoryHashtag ? "" : `\n\n${catMeta.hashtag}`;
  return `${header}\n${trimmedBody}${footer}`;
}

export function parseInstitutionalNewsPost(
  content: string | null | undefined
): ParsedInstitutionalNews | null {
  if (!content) return null;
  const match = content.match(/^\[FLICK_NEWS\|([^\]]+)\]\s*\n?([\s\S]*)$/);
  if (!match) return null;

  const metaPairs = match[1].split("|");
  const fields: Record<string, string> = {};
  for (const pair of metaPairs) {
    const eqIdx = pair.indexOf("=");
    if (eqIdx > 0) {
      const k = pair.slice(0, eqIdx).trim();
      const v = pair.slice(eqIdx + 1).trim();
      fields[k] = v;
    }
  }

  const catMeta = getCategoryMeta(fields.cat);
  const urgency: NewsUrgency = fields.urgency === "breaking" ? "breaking" : "standard";

  return {
    category: catMeta.id,
    categoryLabel: catMeta.label,
    accentHex: catMeta.accentHex,
    institutionName: fields.inst || "Official Institution",
    institutionType: fields.type || "Organization",
    urgency,
    headline: fields.title || "Official Bulletin",
    body: (match[2] || "").trim(),
  };
}
