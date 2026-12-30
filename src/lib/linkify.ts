/**
 * Safe link parser recognizing http(s)://, www., and naked social/domain links
 * such as t.me/faratechinc, instagram.com/user, x.com/handle, github.com/org, itzflick.vercel.app.
 * Strictly blocks dangerous schemes (javascript:, data:, vbscript:, file:).
 */

export type LinkifyToken =
  | { type: "text"; value: string }
  | { type: "link"; display: string; href: string };

const COMMON_TLDS =
  "com|org|net|io|co|me|app|dev|ai|gg|tv|fm|xyz|info|biz|tech|site|online|store|shop|cloud|link|page|ly|to|be|uk|us|ng|ca|de|fr|jp|in|edu|gov|vercel\\.app|netlify\\.app|github\\.io";

const LINK_PATTERN = new RegExp(
  `(https?:\\/\\/[^\\s<>"')\\]]+|www\\.[^\\s<>"')\\]]+|(?<![@\\w/.-])(?:[a-zA-Z0-9-]+\\.)+(?:${COMMON_TLDS})(?:\\/[^\\s<>"')\\]]*)?)`,
  "gi",
);

const DANGEROUS_SCHEME = /^(?:javascript|data|vbscript|file):/i;
const TRAILING_PUNCT = /[.,;:!?]+$/;

export function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || DANGEROUS_SCHEME.test(trimmed)) return null;

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function tokenizeMessageLinks(text: string): LinkifyToken[] {
  if (!text) return [];
  const tokens: LinkifyToken[] = [];
  let lastIndex = 0;

  LINK_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_PATTERN.exec(text)) !== null) {
    const start = match.index;
    const rawMatch = match[0];

    if (start > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, start) });
    }

    // Separate trailing sentence punctuation (e.g. "Check t.me/faratechinc.")
    const punctMatch = rawMatch.match(TRAILING_PUNCT);
    const trailingPunct = punctMatch ? punctMatch[0] : "";
    const candidate = trailingPunct
      ? rawMatch.slice(0, rawMatch.length - trailingPunct.length)
      : rawMatch;

    const href = sanitizeHref(candidate);
    if (href) {
      tokens.push({ type: "link", display: candidate, href });
      if (trailingPunct) {
        tokens.push({ type: "text", value: trailingPunct });
      }
    } else {
      tokens.push({ type: "text", value: rawMatch });
    }

    lastIndex = start + rawMatch.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }

  return tokens;
}
