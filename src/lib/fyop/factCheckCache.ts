/**
 * Persistent Fact-Check Verdict Cache for feed badges.
 * Never fabricates verdicts — stores only real grounded results returned by /api/gemini/verify-post.
 */

export type FactCheckVerdict =
  | "true"
  | "partly_true"
  | "unverified"
  | "misleading"
  | "opinion"
  | "satire";

export interface CachedFactCheck {
  postId: string;
  verdict: FactCheckVerdict;
  label: string;
  sourceCount: number;
  summary: string;
  checkedAt: string;
}

const CACHE_KEY = "flick:factcheck_cache_v1";
export const FACTCHECK_EVENT = "flick:factcheck-updated";

export function parseVerdictFromText(text: string): { verdict: FactCheckVerdict; label: string } {
  const lower = (text || "").toLowerCase();
  if (/misleading|false|debunked|fabricated|hoax/.test(lower)) {
    return { verdict: "misleading", label: "Misleading" };
  }
  if (/partly\s+true|partially\s+true|mixed/.test(lower)) {
    return { verdict: "partly_true", label: "Partly True" };
  }
  if (/satire|parody|meme/.test(lower)) {
    return { verdict: "satire", label: "Satire" };
  }
  if (/opinion|subjective/.test(lower)) {
    return { verdict: "opinion", label: "Opinion" };
  }
  if (/\btrue\b|verified|confirmed|accurate|supported by/.test(lower)) {
    return { verdict: "true", label: "Verified" };
  }
  return { verdict: "unverified", label: "Unverified" };
}

function readMap(): Record<string, CachedFactCheck> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CachedFactCheck>) : {};
  } catch {
    return {};
  }
}

export function getCachedFactCheck(postId?: string): CachedFactCheck | null {
  if (!postId) return null;
  const map = readMap();
  return map[postId] || null;
}

export function saveFactCheckResult(params: {
  postId: string;
  text: string;
  sourceCount: number;
}): CachedFactCheck {
  const { verdict, label } = parseVerdictFromText(params.text);
  const entry: CachedFactCheck = {
    postId: params.postId,
    verdict,
    label,
    sourceCount: params.sourceCount,
    summary: params.text.replace(/[#*`]/g, "").trim().slice(0, 220),
    checkedAt: new Date().toISOString(),
  };
  const map = readMap();
  map[params.postId] = entry;
  // Keep latest 180 checks
  const entries = Object.values(map)
    .sort((a, b) => new Date(b.checkedAt).getTime() - new Date(a.checkedAt).getTime())
    .slice(0, 180);
  const trimmed: Record<string, CachedFactCheck> = {};
  for (const e of entries) trimmed[e.postId] = e;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
  } catch {}
  window.dispatchEvent(new CustomEvent(FACTCHECK_EVENT, { detail: entry }));
  return entry;
}

export function getVerdictBadgeStyle(verdict: FactCheckVerdict): string {
  switch (verdict) {
    case "true":
      return "bg-emerald-500/15 text-emerald-400 border-emerald-500/35";
    case "partly_true":
      return "bg-amber-500/15 text-amber-400 border-amber-500/35";
    case "misleading":
      return "bg-rose-500/15 text-rose-400 border-rose-500/35";
    case "satire":
    case "opinion":
      return "bg-sky-500/15 text-sky-400 border-sky-500/35";
    default:
      return "bg-secondary text-muted-foreground border-border";
  }
}
