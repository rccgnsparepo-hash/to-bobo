export type StoryAudienceMode = "all" | "exclude";

export type StoryMusicAttachment = {
  id: string;
  title: string;
  artist: string;
  artworkUrl?: string | null;
  streamUrl?: string | null;
};

export type StoryMetaPayload = {
  caption?: string | null;
  mentions?: string[];
  music?: StoryMusicAttachment | null;
  audience?: StoryAudienceMode;
  excludedIds?: string[];
};

export type DecodedStoryMeta = {
  caption: string;
  mentions: string[];
  music: StoryMusicAttachment | null;
  audience: StoryAudienceMode;
  excludedIds: string[];
};

export type StoryPrivacyPrefs = {
  excludedIds: string[];
  lastMode: StoryAudienceMode;
};

const MARKER_REGEX = /\n?\u2063?\[\[FLICK_STORY_META:([A-Za-z0-9+/=_-]+)\]\]\s*$/;

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function extractMentionHandles(text: string): string[] {
  if (!text) return [];
  const matches = text.matchAll(/(?:^|\s)@([a-zA-Z0-9._-]{2,32})/g);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const h = m[1]?.trim().toLowerCase();
    if (h && !seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

export function encodeStoryCaption(payload: StoryMetaPayload): string | null {
  const cleanCaption = (payload.caption || "").replace(MARKER_REGEX, "").trim();
  const audience: StoryAudienceMode = payload.audience === "exclude" ? "exclude" : "all";
  const excludedIds = Array.from(new Set((payload.excludedIds || []).filter(Boolean)));
  const mentions = Array.from(
    new Set([
      ...extractMentionHandles(cleanCaption),
      ...(payload.mentions || [])
        .map((h) => h.replace(/^@/, "").trim().toLowerCase())
        .filter(Boolean),
    ])
  );
  const music = payload.music && payload.music.id ? payload.music : null;

  const hasExtras =
    Boolean(music) ||
    audience !== "all" ||
    excludedIds.length > 0 ||
    mentions.length > 0;

  if (!hasExtras) {
    return cleanCaption || null;
  }

  const compact: Record<string, unknown> = {};
  if (music) compact.m = music;
  if (audience !== "all") compact.a = audience;
  if (audience === "exclude" && excludedIds.length > 0) compact.x = excludedIds;
  if (mentions.length > 0) compact.t = mentions;

  const token = encodeBase64Utf8(JSON.stringify(compact));
  return `${cleanCaption}${cleanCaption ? "\n" : ""}\u2063[[FLICK_STORY_META:${token}]]`;
}

export function decodeStoryCaption(raw: string | null | undefined): DecodedStoryMeta {
  if (!raw) {
    return {
      caption: "",
      mentions: [],
      music: null,
      audience: "all",
      excludedIds: [],
    };
  }

  const match = raw.match(MARKER_REGEX);
  const cleanCaption = raw.replace(MARKER_REGEX, "").trim();
  let music: StoryMusicAttachment | null = null;
  let audience: StoryAudienceMode = "all";
  let excludedIds: string[] = [];
  let storedMentions: string[] = [];

  if (match?.[1]) {
    try {
      const parsed = JSON.parse(decodeBase64Utf8(match[1])) as {
        m?: StoryMusicAttachment | null;
        a?: string;
        x?: string[];
        t?: string[];
      };
      if (parsed.m && typeof parsed.m.id === "string") {
        music = parsed.m;
      }
      if (parsed.a === "exclude") {
        audience = "exclude";
      }
      if (Array.isArray(parsed.x)) {
        excludedIds = parsed.x.filter((v): v is string => typeof v === "string" && Boolean(v));
      }
      if (Array.isArray(parsed.t)) {
        storedMentions = parsed.t.filter((v): v is string => typeof v === "string" && Boolean(v));
      }
    } catch {
      /* ignore malformed meta cleanly */
    }
  }

  const mentions = Array.from(new Set([...extractMentionHandles(cleanCaption), ...storedMentions]));

  return {
    caption: cleanCaption,
    mentions,
    music,
    audience,
    excludedIds,
  };
}

export function canUserViewStory(
  meta: DecodedStoryMeta,
  authorId: string,
  viewerId?: string | null
): boolean {
  if (!viewerId || viewerId === authorId || meta.audience === "all") {
    return true;
  }
  if (meta.audience === "exclude") {
    return !meta.excludedIds.includes(viewerId);
  }
  return true;
}

const PRIVACY_PREFS_PREFIX = "flick:story_privacy_prefs:";

export function loadStoryPrivacyPrefs(userId?: string | null): StoryPrivacyPrefs {
  if (!userId || typeof window === "undefined") {
    return { excludedIds: [], lastMode: "all" };
  }
  try {
    const raw = localStorage.getItem(`${PRIVACY_PREFS_PREFIX}${userId}`);
    if (!raw) return { excludedIds: [], lastMode: "all" };
    const parsed = JSON.parse(raw) as Partial<StoryPrivacyPrefs>;
    return {
      excludedIds: Array.isArray(parsed.excludedIds)
        ? parsed.excludedIds.filter((v): v is string => typeof v === "string")
        : [],
      lastMode: parsed.lastMode === "exclude" ? "exclude" : "all",
    };
  } catch {
    return { excludedIds: [], lastMode: "all" };
  }
}

export function saveStoryPrivacyPrefs(userId: string | undefined | null, prefs: StoryPrivacyPrefs): void {
  if (!userId || typeof window === "undefined") return;
  try {
    localStorage.setItem(`${PRIVACY_PREFS_PREFIX}${userId}`, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}
