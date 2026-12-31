/**
 * Server-side Audius Developer API proxy for Flick Music.
 *
 * Security:
 * - Reads AUDIUS_API_KEY and AUDIUS_BEARER_TOKEN exclusively from process.env.
 * - Never exposes privileged bearer tokens to browser bundles or Android APKs.
 * - Strictly allowlists actions and sanitizes IDs/query params to prevent SSRF.
 * - Falls back cleanly to public read-only Audius v1 endpoints when keys aren't set.
 */

const AUDIUS_BASE = "https://api.audius.co/v1";
const APP_NAME = "Flick";
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CACHE_TTL_MS = 90_000;

interface CacheEntry {
  status: number;
  body: string;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry>();

function pruneCache() {
  if (responseCache.size < 250) return;
  const now = Date.now();
  for (const [k, v] of responseCache.entries()) {
    if (v.expiresAt <= now) responseCache.delete(k);
  }
}

export interface AudiusProxyResult {
  status: number;
  body: string;
  cacheControl: string;
}

function buildAudiusHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "FlickMusic/1.0",
  };
  const apiKey = process.env.AUDIUS_API_KEY?.trim();
  const bearer = process.env.AUDIUS_BEARER_TOKEN?.trim();
  if (apiKey) headers["x-api-key"] = apiKey;
  if (bearer) headers["Authorization"] = `Bearer ${bearer}`;
  return headers;
}

function appendCommonParams(url: URL) {
  url.searchParams.set("app_name", APP_NAME);
  const apiKey = process.env.AUDIUS_API_KEY?.trim();
  if (apiKey && !url.searchParams.has("api_key")) {
    url.searchParams.set("api_key", apiKey);
  }
}

function jsonError(status: number, error: string): AudiusProxyResult {
  return {
    status,
    body: JSON.stringify({ data: null, error }),
    cacheControl: "no-store",
  };
}

export async function handleAudiusProxyQuery(
  params: Record<string, string | undefined>,
): Promise<AudiusProxyResult> {
  const action = String(params.action || "").trim();
  const limit = Math.min(50, Math.max(1, Number(params.limit || 20) || 20));
  const offset = Math.max(0, Math.min(500, Number(params.offset || 0) || 0));

  let targetUrl: URL | null = null;
  let cacheTtl = CACHE_TTL_MS;

  switch (action) {
    case "trending": {
      targetUrl = new URL(`${AUDIUS_BASE}/tracks/trending`);
      const genre = (params.genre || "").trim();
      const time = (params.time || "week").trim();
      if (genre && genre.toLowerCase() !== "all") {
        targetUrl.searchParams.set("genre", genre.slice(0, 48));
      }
      if (["week", "month", "year", "allTime"].includes(time)) {
        targetUrl.searchParams.set("time", time);
      }
      targetUrl.searchParams.set("limit", String(limit));
      targetUrl.searchParams.set("offset", String(offset));
      cacheTtl = 120_000;
      break;
    }

    case "underground": {
      targetUrl = new URL(`${AUDIUS_BASE}/tracks/trending/underground`);
      targetUrl.searchParams.set("limit", String(limit));
      targetUrl.searchParams.set("offset", String(offset));
      cacheTtl = 180_000;
      break;
    }

    case "trending_playlists": {
      targetUrl = new URL(`${AUDIUS_BASE}/playlists/trending`);
      const time = (params.time || "week").trim();
      if (["week", "month", "year", "allTime"].includes(time)) {
        targetUrl.searchParams.set("time", time);
      }
      targetUrl.searchParams.set("limit", String(limit));
      cacheTtl = 180_000;
      break;
    }

    case "search": {
      const q = (params.q || "").trim().slice(0, 120);
      const kind = (params.kind || "tracks").trim();
      if (!q) return jsonError(400, "Search query is required.");
      if (kind === "users") {
        targetUrl = new URL(`${AUDIUS_BASE}/users/search`);
      } else if (kind === "playlists") {
        targetUrl = new URL(`${AUDIUS_BASE}/playlists/search`);
      } else {
        targetUrl = new URL(`${AUDIUS_BASE}/tracks/search`);
      }
      targetUrl.searchParams.set("query", q);
      targetUrl.searchParams.set("limit", String(limit));
      targetUrl.searchParams.set("offset", String(offset));
      cacheTtl = 60_000;
      break;
    }

    case "track": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid track ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/tracks/${encodeURIComponent(id)}`);
      cacheTtl = 180_000;
      break;
    }

    case "user": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid artist ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/users/${encodeURIComponent(id)}`);
      cacheTtl = 180_000;
      break;
    }

    case "user_tracks": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid artist ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/users/${encodeURIComponent(id)}/tracks`);
      targetUrl.searchParams.set("limit", String(limit));
      targetUrl.searchParams.set("offset", String(offset));
      cacheTtl = 120_000;
      break;
    }

    case "user_playlists": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid artist ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/users/${encodeURIComponent(id)}/playlists`);
      targetUrl.searchParams.set("limit", String(limit));
      cacheTtl = 180_000;
      break;
    }

    case "playlist": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid playlist ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/playlists/${encodeURIComponent(id)}`);
      cacheTtl = 120_000;
      break;
    }

    case "playlist_tracks": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonError(400, "Invalid playlist ID.");
      targetUrl = new URL(`${AUDIUS_BASE}/playlists/${encodeURIComponent(id)}/tracks`);
      targetUrl.searchParams.set("limit", String(limit));
      cacheTtl = 120_000;
      break;
    }

    case "config": {
      return {
        status: 200,
        body: JSON.stringify({
          provider: "audius",
          hasApiKey: Boolean(process.env.AUDIUS_API_KEY?.trim()),
          hasBearerToken: Boolean(process.env.AUDIUS_BEARER_TOKEN?.trim()),
        }),
        cacheControl: "no-store",
      };
    }

    default:
      return jsonError(400, "Unsupported Audius proxy action.");
  }

  appendCommonParams(targetUrl);
  const cacheKey = targetUrl.toString();
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      status: cached.status,
      body: cached.body,
      cacheControl: "public, max-age=60, s-maxage=120",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: "GET",
      headers: buildAudiusHeaders(),
      signal: controller.signal,
    });
    const text = await upstream.text();
    if (upstream.status === 429) {
      return jsonError(429, "Audius rate limit reached. Please try again shortly.");
    }
    if (!upstream.ok) {
      return jsonError(
        upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        `Audius API returned ${upstream.status}.`,
      );
    }
    pruneCache();
    responseCache.set(cacheKey, {
      status: 200,
      body: text,
      expiresAt: Date.now() + cacheTtl,
    });
    return {
      status: 200,
      body: text,
      cacheControl: "public, max-age=60, s-maxage=120",
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Audius request timed out."
        : "Could not reach Audius right now.";
    return jsonError(502, msg);
  } finally {
    clearTimeout(timer);
  }
}

export async function handleAudiusMiddleware(
  req: { url?: string; method?: string; headers?: { host?: string } },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (body: string) => void;
  },
): Promise<boolean> {
  const rawUrl = String(req.url || "");
  if (!rawUrl.startsWith("/api/audius")) return false;

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end("");
    return true;
  }

  if (req.method !== "GET") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return true;
  }

  const parsed = new URL(rawUrl, `http://${req.headers?.host || "localhost"}`);
  const params: Record<string, string | undefined> = {};
  parsed.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  const result = await handleAudiusProxyQuery(params);
  res.statusCode = result.status;
  res.setHeader("Cache-Control", result.cacheControl);
  res.end(result.body);
  return true;
}
