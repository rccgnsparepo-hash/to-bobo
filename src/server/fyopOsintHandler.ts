import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Zero-AI, Open-Source Discovery Middleware for Flick.
 *
 * Strict guarantees:
 * - Zero LLMs, zero GEMINI_API_KEY, zero paid or commercial API keys.
 * - Cross-platform public discovery via optional self-hosted SearXNG,
 *   public Reddit JSON search, Hacker News Algolia, Wikipedia OpenSearch,
 *   Internet Archive Wayback CDX, and OpenStreetMap (Nominatim / Overpass).
 * - Blocks SSRF targets (loopback, private RFC1918, IPv6 unique-local/link-local).
 */

export interface DiscoverySource {
  title: string;
  url: string;
  host: string;
  platform: string;
  source: string;
  publishedAt: string | null;
  observedAt: string;
  snippet: string;
}

const MAX_BODY_BYTES = 48 * 1024;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !h ||
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80:") ||
    h.startsWith("::ffff:127.") ||
    h.startsWith("::ffff:10.") ||
    h.startsWith("::ffff:169.254.") ||
    h.startsWith("::ffff:192.168.")
  ) {
    return true;
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function isInternalStorageUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const low = raw.trim().toLowerCase();
  if (low.includes("/storage/v1/object/")) return true;
  try {
    const h = new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
    return (
      h.endsWith(".supabase.co") ||
      h.endsWith(".supabase.in") ||
      h.endsWith(".supabase.net") ||
      h === "supabase.co"
    );
  } catch {
    return (
      low.includes(".supabase.co") ||
      low.includes(".supabase.in") ||
      low.includes(".supabase.net")
    );
  }
}

function safePublicHttpUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (isPrivateOrBlockedHost(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

export function classifyPlatform(urlStr: string): string {
  const host = (() => {
    try {
      return new URL(urlStr).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      return "";
    }
  })();
  if (host.includes("instagram.com")) return "instagram";
  if (host.includes("facebook.com") || host.includes("fb.com") || host.includes("fb.watch")) return "facebook";
  if (host === "x.com" || host.endsWith(".x.com") || host.includes("twitter.com")) return "x";
  if (host.includes("tiktok.com")) return "tiktok";
  if (host.includes("reddit.com") || host.includes("redd.it")) return "reddit";
  if (host.includes("youtube.com") || host.includes("youtu.be")) return "youtube";
  if (host.includes("pinterest.") || host.includes("pin.it")) return "pinterest";
  if (host.includes("linkedin.com")) return "linkedin";
  if (host.includes("web.archive.org")) return "archive";
  if (host.includes("wikipedia.org")) return "wiki";
  if (
    host.includes("news.") ||
    host.includes("bbc.") ||
    host.includes("cnn.") ||
    host.includes("reuters.") ||
    host.includes("apnews.") ||
    host.includes("theguardian.") ||
    host.includes("nytimes.") ||
    host.includes("punchng.") ||
    host.includes("vanguardngr.") ||
    host.includes("premiumtimesng.") ||
    host.includes("ycombinator.com")
  ) {
    return "news";
  }
  return "web";
}

function buildSearchSeed(input: {
  content?: string;
  authorHandle?: string;
  hashtags?: string[];
  query?: string;
}): string {
  if (input.query && input.query.trim()) return input.query.trim().slice(0, 140);
  const cleanedContent = String(input.content || "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleanedContent.length >= 4) return cleanedContent.slice(0, 110);
  const tags = (input.hashtags || []).map((t) => t.replace(/^#/, "")).filter(Boolean);
  if (tags.length > 0) return tags.slice(0, 4).join(" ");
  if (input.authorHandle) return input.authorHandle.replace(/^@/, "");
  return "";
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed && typeof preParsed === "object" && !Buffer.isBuffer(preParsed)) {
    return preParsed as Record<string, unknown>;
  }
  if (typeof preParsed === "string") {
    const trimmed = preParsed.trim();
    return trimmed ? (JSON.parse(trimmed) as Record<string, unknown>) : {};
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.end(JSON.stringify(payload));
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))<\\/${tag}>`, "i");
  const m = block.match(re);
  return (m?.[1] ?? m?.[2] ?? "").replace(/<[^>]+>/g, "").trim();
}

async function querySearXNG(query: string): Promise<DiscoverySource[]> {
  const base = (process.env.SEARXNG_BASE_URL || "").trim().replace(/\/$/, "");
  if (!base) return [];
  const u = safePublicHttpUrl(`${base}/search?q=${encodeURIComponent(query)}&format=json`);
  if (!u) return [];
  try {
    const res = await fetch(u.toString(), {
      headers: { Accept: "application/json", "User-Agent": "FlickLookup/1.0" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string; publishedDate?: string; engine?: string }>;
    };
    const now = new Date().toISOString();
    return (data.results ?? []).slice(0, 14).flatMap((r) => {
      const parsed = r.url ? safePublicHttpUrl(r.url) : null;
      if (!parsed) return [];
      const fullUrl = parsed.toString();
      return [
        {
          title: String(r.title || parsed.hostname).slice(0, 160),
          url: fullUrl,
          host: parsed.hostname.replace(/^www\./, ""),
          platform: classifyPlatform(fullUrl),
          source: `SearXNG (${r.engine || "web"})`,
          publishedAt: r.publishedDate || null,
          observedAt: now,
          snippet: String(r.content || "").slice(0, 220),
        },
      ];
    });
  } catch {
    return [];
  }
}

async function queryReddit(query: string): Promise<DiscoverySource[]> {
  try {
    const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(query)}&limit=6&sort=relevance`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "FlickWebLookup/1.0 (public search)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: {
        children?: Array<{
          data?: {
            title?: string;
            permalink?: string;
            url?: string;
            subreddit_name_prefixed?: string;
            selftext?: string;
            created_utc?: number;
          };
        }>;
      };
    };
    const now = new Date().toISOString();
    return (data.data?.children ?? []).flatMap((child) => {
      const d = child.data;
      if (!d?.title) return [];
      const rawUrl = d.permalink ? `https://www.reddit.com${d.permalink}` : d.url || "";
      const parsed = safePublicHttpUrl(rawUrl);
      if (!parsed) return [];
      return [
        {
          title: String(d.title).slice(0, 160),
          url: parsed.toString(),
          host: "reddit.com",
          platform: "reddit",
          source: d.subreddit_name_prefixed || "Reddit",
          publishedAt: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : null,
          observedAt: now,
          snippet: String(d.selftext || "").slice(0, 220),
        },
      ];
    });
  } catch {
    return [];
  }
}

async function queryHackerNews(query: string): Promise<DiscoverySource[]> {
  try {
    const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=6`;
    const res = await fetch(url, {
      headers: { "User-Agent": "FlickWebLookup/1.0" },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      hits?: Array<{ objectID?: string; title?: string; url?: string; created_at?: string; story_text?: string }>;
    };
    const now = new Date().toISOString();
    return (data.hits ?? []).flatMap((h) => {
      if (!h.title) return [];
      const rawUrl = h.url || `https://news.ycombinator.com/item?id=${h.objectID || ""}`;
      const parsed = safePublicHttpUrl(rawUrl);
      if (!parsed) return [];
      const fullUrl = parsed.toString();
      return [
        {
          title: String(h.title).slice(0, 160),
          url: fullUrl,
          host: parsed.hostname.replace(/^www\./, ""),
          platform: classifyPlatform(fullUrl),
          source: "News & Web",
          publishedAt: h.created_at || null,
          observedAt: now,
          snippet: String(h.story_text || "").replace(/<[^>]+>/g, "").slice(0, 220),
        },
      ];
    });
  } catch {
    return [];
  }
}

async function queryWikipedia(query: string): Promise<DiscoverySource[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=4&namespace=0&format=json`;
    const res = await fetch(url, {
      headers: { "User-Agent": "FlickWebLookup/1.0" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as [string, string[], string[], string[]];
    const titles = Array.isArray(data?.[1]) ? data[1] : [];
    const descs = Array.isArray(data?.[2]) ? data[2] : [];
    const urls = Array.isArray(data?.[3]) ? data[3] : [];
    const now = new Date().toISOString();
    return titles.flatMap((t, idx) => {
      const parsed = urls[idx] ? safePublicHttpUrl(urls[idx]) : null;
      if (!parsed) return [];
      return [
        {
          title: String(t).slice(0, 160),
          url: parsed.toString(),
          host: "en.wikipedia.org",
          platform: "wiki",
          source: "Wikipedia",
          publishedAt: null,
          observedAt: now,
          snippet: String(descs[idx] || "").slice(0, 220),
        },
      ];
    });
  } catch {
    return [];
  }
}

async function queryWaybackHistory(targetUrls: string[]): Promise<DiscoverySource[]> {
  const safeTargets = targetUrls
    .map((raw) => safePublicHttpUrl(raw))
    .filter((u): u is URL => Boolean(u))
    .slice(0, 2);
  if (safeTargets.length === 0) return [];
  const now = new Date().toISOString();
  const out: DiscoverySource[] = [];
  await Promise.all(
    safeTargets.map(async (target) => {
      try {
        const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(target.toString())}&output=json&limit=3&fl=timestamp,original,statuscode`;
        const res = await fetch(cdx, {
          headers: { "User-Agent": "FlickWebLookup/1.0" },
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) return;
        const rows = (await res.json()) as string[][];
        for (const row of rows.slice(1)) {
          const ts = row?.[0] || "";
          const orig = row?.[1] || target.toString();
          if (!/^\d{14}$/.test(ts)) continue;
          const iso = `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}T${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}Z`;
          out.push({
            title: `Archived snapshot on ${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`,
            url: `https://web.archive.org/web/${ts}/${orig}`,
            host: "web.archive.org",
            platform: "archive",
            source: "Wayback Machine",
            publishedAt: iso,
            observedAt: now,
            snippet: `Earlier archived copy of ${target.hostname}`,
          });
        }
      } catch {
        /* ignore timeout */
      }
    }),
  );
  return out;
}

async function queryPublicRss(feedUrl: string, query: string): Promise<DiscoverySource[]> {
  const parsedFeed = safePublicHttpUrl(feedUrl);
  if (!parsedFeed) return [];
  try {
    const res = await fetch(parsedFeed.toString(), {
      headers: { "User-Agent": "FlickWebLookup/1.0", Accept: "application/rss+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = xml.match(/<item[\s\S]*?<\/item>/gi) ?? [];
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    const now = new Date().toISOString();
    const out: DiscoverySource[] = [];
    for (const block of items) {
      const title = extractXmlTag(block, "title");
      const link = extractXmlTag(block, "link");
      const pubDate = extractXmlTag(block, "pubDate") || null;
      const desc = extractXmlTag(block, "description");
      const hay = `${title} ${desc}`.toLowerCase();
      if (tokens.length > 0 && !tokens.some((t) => hay.includes(t))) continue;
      const parsedLink = safePublicHttpUrl(link);
      if (!parsedLink) continue;
      const fullUrl = parsedLink.toString();
      out.push({
        title: (title || parsedLink.hostname).slice(0, 160),
        url: fullUrl,
        host: parsedLink.hostname.replace(/^www\./, ""),
        platform: classifyPlatform(fullUrl),
        source: `RSS (${parsedFeed.hostname})`,
        publishedAt: pubDate,
        observedAt: now,
        snippet: desc.slice(0, 220),
      });
      if (out.length >= 6) break;
    }
    return out;
  } catch {
    return [];
  }
}

interface ServerOriginClues {
  createdAt: string | null;
  detectedPlatforms: string[];
  embeddedUrls: string[];
  videoIds: string[];
  handles: string[];
  creatorText: string | null;
}

interface MediaProbeResult {
  url: string | null;
  host: string | null;
  filename: string | null;
  isInternalHost: boolean;
  status: number;
  mimeType: string | null;
  byteSize: number | null;
  lastModified: string | null;
  etag: string | null;
  serverHeader: string | null;
  sha256: string | null;
  container: string | null;
  encoderMarkers: string[];
  originClues: ServerOriginClues;
  kind: "image" | "video" | "audio" | "unknown";
  error?: string;
}

const EMPTY_ORIGIN_CLUES: ServerOriginClues = {
  createdAt: null,
  detectedPlatforms: [],
  embeddedUrls: [],
  videoIds: [],
  handles: [],
  creatorText: null,
};

const SERVER_ENCODER_SIGS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /tiktok|musical\.ly|tt_vid|vid:v0/i, label: "TikTok" },
  { pattern: /bytedance|capcut|jianying|com\.bytedance/i, label: "CapCut / ByteDance" },
  { pattern: /instagram|ig_media|com\.instagram/i, label: "Instagram" },
  { pattern: /facebook|fb_video|fbcdn|com\.facebook/i, label: "Facebook / Meta" },
  { pattern: /whatsapp/i, label: "WhatsApp" },
  { pattern: /snapchat/i, label: "Snapchat" },
  { pattern: /twitter|x\.com|twimg/i, label: "X / Twitter" },
  { pattern: /youtube|googlevideo|youtu\.be/i, label: "YouTube" },
  { pattern: /Lavf[\d.]*/i, label: "FFmpeg / Lavf" },
  { pattern: /Lavc[\d.]*/i, label: "FFmpeg Codec" },
  { pattern: /HandBrake/i, label: "HandBrake" },
  { pattern: /InShot/i, label: "InShot" },
  { pattern: /Photoshop/i, label: "Adobe Photoshop" },
  { pattern: /Premiere|Adobe\s*Media/i, label: "Adobe Premiere" },
  { pattern: /Canva/i, label: "Canva" },
  { pattern: /GIMP/i, label: "GIMP" },
  { pattern: /DaVinci|Blackmagic/i, label: "DaVinci Resolve" },
  { pattern: /QuickTime|Apple/i, label: "Apple / QuickTime" },
  { pattern: /iPhone|iPad/i, label: "iPhone / iPad" },
  { pattern: /Android/i, label: "Android Media" },
  { pattern: /OpusHead|libopus/i, label: "Opus Audio" },
  { pattern: /LAME[\d.]*/i, label: "LAME MP3" },
  { pattern: /Audacity/i, label: "Audacity" },
  { pattern: /GarageBand/i, label: "GarageBand" },
  { pattern: /obs-studio|OBS/i, label: "OBS Studio" },
  { pattern: /KineMaster/i, label: "KineMaster" },
  { pattern: /VN Video/i, label: "VN Editor" },
];

const SERVER_PLATFORM_MARKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /tiktok|musical\.ly|vid:v0|aigc_info/i, label: "TikTok" },
  { pattern: /bytedance|capcut|jianying/i, label: "CapCut" },
  { pattern: /instagram|ig_media|com\.instagram/i, label: "Instagram" },
  { pattern: /facebook|fb_video|fbcdn|com\.facebook/i, label: "Facebook" },
  { pattern: /whatsapp/i, label: "WhatsApp" },
  { pattern: /snapchat/i, label: "Snapchat" },
  { pattern: /twitter|twimg/i, label: "X / Twitter" },
  { pattern: /youtube|googlevideo/i, label: "YouTube" },
];

function parseMp4MvhdDate(buf: Buffer): string | null {
  const limit = Math.min(buf.length - 20, 512 * 1024);
  const macEpochMs = Date.UTC(1904, 0, 1);
  for (let i = 4; i < limit; i++) {
    if (buf[i] === 0x6d && buf[i + 1] === 0x76 && buf[i + 2] === 0x68 && buf[i + 3] === 0x64) {
      const version = buf[i + 4];
      let secs = 0;
      if (version === 0 && i + 12 <= buf.length) {
        secs = buf.readUInt32BE(i + 8);
      } else if (version === 1 && i + 16 <= buf.length) {
        const hi = buf.readUInt32BE(i + 8);
        const lo = buf.readUInt32BE(i + 12);
        secs = hi * 4294967296 + lo;
      }
      if (secs > 3000000000) {
        const ms = macEpochMs + secs * 1000;
        const year = new Date(ms).getUTCFullYear();
        if (year >= 2005 && year <= new Date().getUTCFullYear() + 1) {
          return new Date(ms).toISOString();
        }
      }
    }
  }
  return null;
}

function extractServerOriginClues(buf: Buffer, asciiScan: string): ServerOriginClues {
  const detectedPlatforms = Array.from(
    new Set(SERVER_PLATFORM_MARKERS.filter((m) => m.pattern.test(asciiScan)).map((m) => m.label)),
  );

  const rawUrls = asciiScan.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s"'<>\\){}\]]{0,140})?/g) || [];
  const embeddedUrls = Array.from(
    new Set(
      rawUrls
        .map((u) => u.replace(/[.,;:'")\]}>]+$/, ""))
        .filter((u) => {
          const low = u.toLowerCase();
          if (isInternalStorageUrl(low)) return false;
          if (
            low.includes("w3.org") ||
            low.includes("ns.adobe.com") ||
            low.includes("purl.org") ||
            low.includes("iptc.org") ||
            low.includes("schema.org") ||
            low.includes("c2pa.org") ||
            low.includes("exif.org")
          ) {
            return false;
          }
          return true;
        }),
    ),
  ).slice(0, 6);

  const videoIdMatches = asciiScan.match(/\b(?:vid:)?v[0-9a-f]{12,32}\b/gi) || [];
  const videoIds = Array.from(new Set(videoIdMatches.map((id) => id.replace(/^vid:/i, "")))).slice(0, 4);

  const handleMatches = asciiScan.match(/(?:^|[\s"'(=[:])@([a-zA-Z][a-zA-Z0-9_.]{3,28})\b/g) || [];
  const handles = Array.from(
    new Set(
      handleMatches
        .map((m) => m.replace(/^[^@]*@/, "@"))
        .filter((h) => !/@(gmail|yahoo|outlook|hotmail|icloud|proton|adobe|apple|google)/i.test(h)),
    ),
  ).slice(0, 4);

  let creatorText: string | null = null;
  const xmpCreator =
    asciiScan.match(/<dc:creator[^>]*>[\s\S]{0,60}?<rdf:li[^>]*>([^<]{2,60})<\/rdf:li>/i) ||
    asciiScan.match(/xmp:CreatorTool="([^"]{2,60})"/i) ||
    asciiScan.match(/<dc:title[^>]*>[\s\S]{0,60}?<rdf:li[^>]*>([^<]{2,80})<\/rdf:li>/i);
  if (xmpCreator?.[1]) {
    creatorText = xmpCreator[1].trim();
  }

  return {
    createdAt: parseMp4MvhdDate(buf),
    detectedPlatforms,
    embeddedUrls,
    videoIds,
    handles,
    creatorText,
  };
}

function detectServerContainer(bytes: Uint8Array): { container: string | null; kind: MediaProbeResult["kind"] } {
  if (bytes.length < 12) return { container: null, kind: "unknown" };
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.slice(start, Math.min(bytes.length, start + len)));

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { container: "JPEG Image", kind: "image" };
  if (bytes[0] === 0x89 && ascii(1, 3) === "PNG") return { container: "PNG Image", kind: "image" };
  if (ascii(0, 4) === "GIF8") return { container: "GIF Animation", kind: "image" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return { container: "WebP Image", kind: "image" };
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE") return { container: "WAV Audio", kind: "audio" };
  if (ascii(0, 4) === "OggS") {
    const head = ascii(28, 12);
    if (head.includes("OpusHead")) return { container: "OGG / Opus Voice Note", kind: "audio" };
    return { container: "OGG Audio / Stream", kind: "audio" };
  }
  if (ascii(0, 4) === "fLaC") return { container: "FLAC Audio", kind: "audio" };
  if (ascii(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { container: "MP3 Audio", kind: "audio" };
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { container: "WebM / MKV Media", kind: "video" };
  }
  if (ascii(4, 4) === "ftyp") {
    const brand = ascii(8, 4).trim();
    if (/^(M4A|m4a|M4B)$/i.test(brand)) return { container: `M4A Audio (${brand})`, kind: "audio" };
    if (/^qt$/i.test(brand)) return { container: "QuickTime MOV Video", kind: "video" };
    return { container: `MP4 / ISO-BMFF (${brand || "isom"})`, kind: "video" };
  }
  return { container: null, kind: "unknown" };
}

function extractFilenameFromUrl(u: URL): string | null {
  const seg = u.pathname.split("/").filter(Boolean).pop() || "";
  if (!seg) return null;
  try {
    return decodeURIComponent(seg).slice(0, 140);
  } catch {
    return seg.slice(0, 140);
  }
}

function isMeaningfulAssetFilename(filename: string | null): boolean {
  if (!filename) return false;
  const stem = filename.replace(/\.[a-z0-9]{2,5}$/i, "");
  if (stem.length < 5) return false;
  if (/^[0-9a-f-]{16,}$/i.test(stem)) return false;
  if (/^\d{8,}$/.test(stem)) return false;
  if (/^(image|video|audio|file|upload|media|blob|voice|recording)[-_]?\d*$/i.test(stem)) return false;
  return true;
}

async function probeMediaSource(mediaUrl: string): Promise<MediaProbeResult | null> {
  const parsed = safePublicHttpUrl(mediaUrl);
  if (!parsed) return null;
  const isInternalHost = isInternalStorageUrl(parsed.toString());
  const rawHost = parsed.hostname.replace(/^www\./, "").toLowerCase();
  const rawFilename = extractFilenameFromUrl(parsed);

  // Never expose internal storage URLs, project subdomains, or upload filenames to clients
  const safeUrl = isInternalHost ? null : parsed.toString();
  const safeHost = isInternalHost ? null : rawHost;
  const safeFilename = isInternalHost ? null : rawFilename;

  try {
    const res = await fetch(parsed.toString(), {
      method: "GET",
      headers: {
        "User-Agent": "FlickMediaInspector/1.0",
        Range: "bytes=0-524287",
      },
      signal: AbortSignal.timeout(5000),
    });

    const mimeType = res.headers.get("content-type");
    const lastModified = res.headers.get("last-modified");
    const etag = res.headers.get("etag");
    const serverHeader = isInternalHost ? null : res.headers.get("server");
    const rangeHeader = res.headers.get("content-range");
    const lenHeader = res.headers.get("content-length");

    let byteSize: number | null = null;
    if (rangeHeader && rangeHeader.includes("/")) {
      const total = parseInt(rangeHeader.split("/")[1] || "", 10);
      if (Number.isFinite(total)) byteSize = total;
    } else if (lenHeader) {
      const total = parseInt(lenHeader, 10);
      if (Number.isFinite(total)) byteSize = total;
    }

    if (!res.ok && res.status !== 206) {
      return {
        url: safeUrl,
        host: safeHost,
        filename: safeFilename,
        isInternalHost,
        status: res.status,
        mimeType,
        byteSize,
        lastModified,
        etag,
        serverHeader,
        sha256: null,
        container: null,
        encoderMarkers: [],
        originClues: EMPTY_ORIGIN_CLUES,
        kind: "unknown",
        error: `Media fetch returned HTTP ${res.status}`,
      };
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const sliced = buf.subarray(0, 512 * 1024);
    if (byteSize === null) byteSize = buf.byteLength;

    const sha256 = createHash("sha256").update(sliced).digest("hex").toUpperCase();
    const { container, kind: detectedKind } = detectServerContainer(new Uint8Array(sliced));

    let kind: MediaProbeResult["kind"] = detectedKind;
    if (kind === "unknown" && mimeType) {
      if (mimeType.startsWith("image/")) kind = "image";
      else if (mimeType.startsWith("video/")) kind = "video";
      else if (mimeType.startsWith("audio/")) kind = "audio";
    }

    let asciiScan = "";
    const maxScan = Math.min(sliced.length, 327680);
    for (let i = 0; i < maxScan; i++) {
      const c = sliced[i];
      asciiScan += c >= 32 && c <= 126 ? String.fromCharCode(c) : " ";
    }
    const encoderMarkers = Array.from(
      new Set(
        SERVER_ENCODER_SIGS.filter((s) => s.pattern.test(asciiScan)).map((s) => s.label),
      ),
    );
    const originClues = extractServerOriginClues(sliced, asciiScan);

    return {
      url: safeUrl,
      host: safeHost,
      filename: safeFilename,
      isInternalHost,
      status: res.status,
      mimeType,
      byteSize,
      lastModified,
      etag,
      serverHeader,
      sha256,
      container,
      encoderMarkers,
      originClues,
      kind,
    };
  } catch (err) {
    return {
      url: safeUrl,
      host: safeHost,
      filename: safeFilename,
      isInternalHost,
      status: 0,
      mimeType: null,
      byteSize: null,
      lastModified: null,
      etag: null,
      serverHeader: null,
      sha256: null,
      container: null,
      encoderMarkers: [],
      originClues: EMPTY_ORIGIN_CLUES,
      kind: "unknown",
      error: (err as Error).message,
    };
  }
}

function buildReverseImageLinks(mediaUrl?: string | null) {
  // Never leak internal Supabase storage URLs to third-party reverse-image engines
  if (!mediaUrl || isInternalStorageUrl(mediaUrl)) return [];
  const parsed = safePublicHttpUrl(mediaUrl);
  if (!parsed) return [];
  const encoded = encodeURIComponent(parsed.toString());
  return [
    { label: "Google Lens", url: `https://lens.google.com/uploadbyurl?url=${encoded}` },
    { label: "Yandex Images", url: `https://yandex.com/images/search?rpt=imageview&url=${encoded}` },
    { label: "TinEye", url: `https://tineye.com/search?url=${encoded}` },
    { label: "Bing Visual", url: `https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:${encoded}` },
    { label: "SauceNAO", url: `https://saucenao.com/search.php?url=${encoded}` },
    { label: "IQDB", url: `https://iqdb.org/?url=${encoded}` },
  ];
}

function buildPlatformSearchLinks(seed: string) {
  const clean = seed.trim();
  if (!clean || isInternalStorageUrl(clean)) return [];
  const q = encodeURIComponent(clean);
  return [
    { label: "TikTok", platform: "tiktok", url: `https://www.tiktok.com/search?q=${q}` },
    { label: "Instagram", platform: "instagram", url: `https://duckduckgo.com/?q=site:instagram.com+${q}` },
    { label: "Facebook", platform: "facebook", url: `https://duckduckgo.com/?q=site:facebook.com+${q}` },
    { label: "X / Twitter", platform: "x", url: `https://duckduckgo.com/?q=site:x.com+${q}` },
    { label: "YouTube", platform: "youtube", url: `https://www.youtube.com/results?search_query=${q}` },
    { label: "Reddit", platform: "reddit", url: `https://www.reddit.com/search/?q=${q}` },
    { label: "Google", platform: "web", url: `https://www.google.com/search?q=${q}` },
  ];
}

async function handleNearbyOsm(req: IncomingMessage, res: ServerResponse) {
  const body = await readJsonBody(req);
  const lat = Number(body.latitude);
  const lng = Number(body.longitude);
  const city = String(body.city || "").trim();
  const category = String(body.category || "cafes and fun spots").toLowerCase();

  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    sendJson(res, 400, { ok: false, error: "Valid coordinates are required." });
    return;
  }

  let searchTerm = "cafe";
  if (category.includes("concert") || category.includes("music") || category.includes("nightlife")) {
    searchTerm = "music venue nightclub";
  } else if (category.includes("hangout") || category.includes("arcade") || category.includes("bowling") || category.includes("market")) {
    searchTerm = "entertainment park market";
  }

  const delta = 0.08;
  const viewbox = `${lng - delta},${lat + delta},${lng + delta},${lat - delta}`;
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
    city ? `${searchTerm} ${city}` : searchTerm,
  )}&limit=8&bounded=1&viewbox=${encodeURIComponent(viewbox)}`;

  try {
    const osmRes = await fetch(url, {
      headers: { "User-Agent": "FlickNearby/1.0", Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    const rows = osmRes.ok
      ? ((await osmRes.json()) as Array<{ display_name?: string; lat?: string; lon?: string; type?: string; name?: string }>)
      : [];
    const places = rows.slice(0, 8).map((r) => {
      const pLat = Number(r.lat || lat);
      const pLon = Number(r.lon || lng);
      return {
        name: r.name || (r.display_name || "Nearby place").split(",")[0],
        url: `https://www.openstreetmap.org/?mlat=${pLat}&mlon=${pLon}#map=16/${pLat}/${pLon}`,
        reviewSnippets: r.display_name ? [r.display_name] : [],
      };
    });
    sendJson(res, 200, {
      ok: true,
      headline: places.length > 0 ? `${places.length} spots around ${city || "you"}` : `Explore around ${city || "you"}`,
      places,
      text:
        places.length > 0
          ? `Showing live places from OpenStreetMap near ${city || "your location"} — no paid API keys required.`
          : `No spots matched right now. Try switching categories or refreshing.`,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    sendJson(res, 200, {
      ok: true,
      headline: `Explore around ${city || "you"}`,
      places: [
        {
          name: `Open ${city || "your area"} on OpenStreetMap`,
          url: `https://www.openstreetmap.org/#map=14/${lat}/${lng}`,
          reviewSnippets: ["Browse nearby venues, cafes, and events directly on the map."],
        },
      ],
      text: "Could not reach OpenStreetMap right now. Tap the link above to browse the area directly.",
      fetchedAt: new Date().toISOString(),
    });
  }
}

export async function handleFyopOsintMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const rawUrl = req.url || "";
  const pathname = rawUrl.split("?")[0];

  if (
    pathname !== "/api/osint/discover" &&
    pathname !== "/api/osint/post-sightings" &&
    pathname !== "/api/osint/robots-check" &&
    pathname !== "/api/osint/nearby"
  ) {
    return false;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.end();
    return true;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return true;
  }

  try {
    if (pathname === "/api/osint/nearby") {
      await handleNearbyOsm(req, res);
      return true;
    }

    const body = await readJsonBody(req);

    if (pathname === "/api/osint/robots-check") {
      const domainUrl = safePublicHttpUrl(String(body.url || ""));
      if (!domainUrl) {
        sendJson(res, 400, { ok: false, error: "Provide a valid public http(s) URL" });
        return true;
      }
      const robotsUrl = `${domainUrl.origin}/robots.txt`;
      try {
        const r = await fetch(robotsUrl, {
          headers: { "User-Agent": "FlickWebLookup/1.0" },
          signal: AbortSignal.timeout(4000),
        });
        if (!r.ok) {
          sendJson(res, 200, { ok: true, robotsUrl, status: r.status, crawlAllowed: true, rules: [] });
          return true;
        }
        const text = await r.text();
        const disallows = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => /^disallow:/i.test(l))
          .slice(0, 20);
        const blocksAll = disallows.some((d) => /^disallow:\s*\/$/i.test(d));
        sendJson(res, 200, { ok: true, robotsUrl, status: r.status, crawlAllowed: !blocksAll, rules: disallows });
      } catch (e) {
        sendJson(res, 200, {
          ok: true,
          robotsUrl,
          status: 0,
          crawlAllowed: false,
          error: (e as Error).message,
          rules: [],
        });
      }
      return true;
    }

    // Shared discovery pipeline for both /api/osint/discover & /api/osint/post-sightings
    const content = typeof body.content === "string" ? body.content : "";
    const authorHandle = typeof body.authorHandle === "string" ? body.authorHandle : "";
    const mediaUrl = typeof body.mediaUrl === "string" ? body.mediaUrl : null;
    const hashtags = Array.isArray(body.hashtags) ? body.hashtags.map(String) : [];
    const rssUrls = Array.isArray(body.rssFeeds) ? body.rssFeeds.map(String).slice(0, 3) : [];
    const requestedMode =
      body.searchMode === "caption"
        ? "caption"
        : body.searchMode === "clue"
          ? "clue"
          : body.searchMode === "media"
            ? "media"
            : null;
    const explicitQuery = typeof body.query === "string" ? body.query.trim() : "";

    const effectiveMode: "media" | "caption" | "clue" =
      requestedMode ?? (explicitQuery && !mediaUrl ? "caption" : mediaUrl ? "media" : "caption");

    const mediaProbe = mediaUrl && effectiveMode === "media" ? await probeMediaSource(mediaUrl) : null;
    const isInternalMedia = Boolean(mediaUrl && isInternalStorageUrl(mediaUrl));

    // In media mode, extract REAL clues from the actual binary media file:
    // embedded TikTok/ByteDance video IDs, embedded external URLs, creator metadata, @handles,
    // or a meaningful EXTERNAL (non-Supabase) filename. NEVER search the Supabase URL or Flick caption!
    const clues = mediaProbe?.originClues || EMPTY_ORIGIN_CLUES;
    const fileOriginSeed =
      clues.videoIds[0] ||
      clues.creatorText ||
      clues.handles[0] ||
      (mediaProbe && !mediaProbe.isInternalHost && isMeaningfulAssetFilename(mediaProbe.filename)
        ? mediaProbe.filename!.replace(/\.[a-z0-9]{2,5}$/i, "")
        : "");

    const searchQuery =
      effectiveMode === "clue"
        ? explicitQuery.slice(0, 140)
        : effectiveMode === "media"
          ? fileOriginSeed
          : buildSearchSeed({
              query: explicitQuery,
              content,
              authorHandle,
              hashtags,
            });

    // Only send genuinely external URLs (embedded inside file metadata, or external non-Supabase media) to Wayback
    const embeddedContentUrls = Array.from(new Set(content.match(/https?:\/\/[^\s)]+/gi) || [])).filter(
      (u) => !isInternalStorageUrl(u),
    );
    const archiveTargets =
      effectiveMode === "media"
        ? [
            ...clues.embeddedUrls,
            ...(mediaUrl && !isInternalMedia ? [mediaUrl] : []),
          ].slice(0, 2)
        : effectiveMode === "clue"
          ? []
          : [
              ...(mediaUrl && !isInternalMedia ? [mediaUrl] : []),
              ...embeddedContentUrls,
            ].slice(0, 2);

    const [searx, reddit, hn, wiki, archive, ...rssLists] = await Promise.all([
      searchQuery ? querySearXNG(searchQuery) : Promise.resolve([]),
      searchQuery ? queryReddit(searchQuery) : Promise.resolve([]),
      searchQuery ? queryHackerNews(searchQuery) : Promise.resolve([]),
      effectiveMode === "caption" && searchQuery ? queryWikipedia(searchQuery) : Promise.resolve([]),
      queryWaybackHistory(archiveTargets),
      ...(effectiveMode === "caption"
        ? rssUrls.map((feed) => queryPublicRss(feed, searchQuery))
        : []),
    ]);

    const seen = new Set<string>();
    const sources: DiscoverySource[] = [];
    for (const item of [...archive, ...searx, ...reddit, ...hn, ...wiki, ...rssLists.flat()]) {
      if (seen.has(item.url) || isInternalStorageUrl(item.url)) continue;
      seen.add(item.url);
      sources.push(item);
    }

    const platformCounts: Record<string, number> = {};
    for (const s of sources) {
      platformCounts[s.platform] = (platformCounts[s.platform] || 0) + 1;
    }

    const dated = sources
      .filter((s) => s.publishedAt && !Number.isNaN(new Date(s.publishedAt).getTime()))
      .sort((a, b) => new Date(a.publishedAt as string).getTime() - new Date(b.publishedAt as string).getTime());

    // Build platform links ONLY from genuine clues (never internal Supabase URLs!)
    const linkSeed = searchQuery || clues.embeddedUrls[0] || "";

    sendJson(res, 200, {
      ok: true,
      engine: "open-media-forensics",
      searchMode: effectiveMode,
      aiUsed: false,
      searxngConfigured: Boolean(process.env.SEARXNG_BASE_URL),
      query: searchQuery,
      observedAt: new Date().toISOString(),
      checkedAt: new Date().toISOString(),
      mediaProbe,
      platformCounts,
      sources: sources.slice(0, 24),
      earliestObserved: dated[0]
        ? { title: dated[0].title, url: dated[0].url, host: dated[0].host, at: dated[0].publishedAt }
        : null,
      reverseImageLinks: buildReverseImageLinks(mediaUrl),
      platformSearchLinks: linkSeed ? buildPlatformSearchLinks(linkSeed) : [],
    });
    return true;
  } catch (e) {
    sendJson(res, 400, { ok: false, error: (e as Error).message });
    return true;
  }
}
