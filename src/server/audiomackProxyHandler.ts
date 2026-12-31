/**
 * Server-side Audiomack Data API v1 proxy for Flick Music.
 *
 * Verified live behavior against https://api.audiomack.com/v1 (Dec 2026):
 * - Default curl User-Agent/Accept headers receive HTTP 406 from CloudFront/Apache.
 * - With `Accept: application/json` + app User-Agent, unauthenticated requests to
 *   search, charts, track, artist, playlist, request_token, and POST /music/:id/play
 *   all return HTTP 401 `{"errorcode":1003,"message":"Invalid consumer key"}`.
 *
 * Security & Licensing:
 * - Reads AUDIOMACK_CONSUMER_KEY, AUDIOMACK_CONSUMER_SECRET, AUDIOMACK_OAUTH_TOKEN,
 *   AUDIOMACK_OAUTH_TOKEN_SECRET, and AUDIOMACK_PLAYBACK_AUTHORIZED exclusively from
 *   server-side process.env. Never exposes credentials to browser bundles or APKs.
 * - Implements RFC 5849 OAuth 1.0a HMAC-SHA1 signing using Node's built-in crypto.
 * - Strictly allowlists actions and sanitizes IDs/queries to prevent SSRF.
 * - Playback (`POST /v1/music/:id/play`) stays DISABLED unless credentials exist AND
 *   `AUDIOMACK_PLAYBACK_AUTHORIZED=true` is explicitly set after licensing approval.
 */

import crypto from "node:crypto";

const AUDIOMACK_BASE = "https://api.audiomack.com/v1";
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_SLUG_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const CACHE_TTL_MS = 90_000;

interface CacheEntry {
  status: number;
  body: string;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry>();

function pruneCache() {
  if (responseCache.size < 200) return;
  const now = Date.now();
  for (const [k, v] of responseCache.entries()) {
    if (v.expiresAt <= now) responseCache.delete(k);
  }
}

export interface AudiomackProxyResult {
  status: number;
  body: string;
  cacheControl: string;
}

function getAudiomackCreds() {
  const consumerKey = process.env.AUDIOMACK_CONSUMER_KEY?.trim() || "";
  const consumerSecret = process.env.AUDIOMACK_CONSUMER_SECRET?.trim() || "";
  const oauthToken = process.env.AUDIOMACK_OAUTH_TOKEN?.trim() || "";
  const oauthTokenSecret = process.env.AUDIOMACK_OAUTH_TOKEN_SECRET?.trim() || "";
  const playbackAuthorized = process.env.AUDIOMACK_PLAYBACK_AUTHORIZED?.trim().toLowerCase() === "true";
  return {
    consumerKey,
    consumerSecret,
    oauthToken,
    oauthTokenSecret,
    hasConsumerCreds: Boolean(consumerKey && consumerSecret),
    hasUserToken: Boolean(oauthToken && oauthTokenSecret),
    playbackAuthorized,
  };
}

/** RFC 3986 percent-encoding required by OAuth 1.0a (RFC 5849 §3.6). */
function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Builds an RFC 5849 OAuth 1.0a Authorization header (HMAC-SHA1). */
function buildOAuthHeader(params: {
  method: "GET" | "POST";
  url: URL;
  bodyParams?: Record<string, string>;
  consumerKey: string;
  consumerSecret: string;
  oauthToken?: string;
  oauthTokenSecret?: string;
}): string {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: params.consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString("hex"),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_version: "1.0",
  };
  if (params.oauthToken) {
    oauthParams.oauth_token = params.oauthToken;
  }

  // Collect query params + body params + oauth params for signature base string
  const collected: Array<[string, string]> = [];
  params.url.searchParams.forEach((v, k) => {
    collected.push([rfc3986Encode(k), rfc3986Encode(v)]);
  });
  if (params.bodyParams) {
    for (const [k, v] of Object.entries(params.bodyParams)) {
      collected.push([rfc3986Encode(k), rfc3986Encode(v)]);
    }
  }
  for (const [k, v] of Object.entries(oauthParams)) {
    collected.push([rfc3986Encode(k), rfc3986Encode(v)]);
  }

  collected.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const paramString = collected.map(([k, v]) => `${k}=${v}`).join("&");
  const baseUrl = `${params.url.origin}${params.url.pathname}`;
  const signatureBase = `${params.method}&${rfc3986Encode(baseUrl)}&${rfc3986Encode(paramString)}`;
  const signingKey = `${rfc3986Encode(params.consumerSecret)}&${rfc3986Encode(params.oauthTokenSecret || "")}`;

  oauthParams.oauth_signature = crypto
    .createHmac("sha1", signingKey)
    .update(signatureBase)
    .digest("base64");

  const headerParts = Object.entries(oauthParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${rfc3986Encode(k)}="${rfc3986Encode(v)}"`);

  return `OAuth ${headerParts.join(", ")}`;
}

function buildRequestHeaders(authHeader?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "FlickMusic/1.0",
  };
  if (authHeader) headers.Authorization = authHeader;
  return headers;
}

function jsonResponse(
  status: number,
  payload: Record<string, unknown>,
  cacheControl = "no-store",
): AudiomackProxyResult {
  return {
    status,
    body: JSON.stringify(payload),
    cacheControl,
  };
}

export async function handleAudiomackProxyQuery(
  params: Record<string, string | undefined>,
  method = "GET",
): Promise<AudiomackProxyResult> {
  const action = String(params.action || "").trim();
  const limit = Math.min(40, Math.max(1, Number(params.limit || 20) || 20));
  const creds = getAudiomackCreds();

  if (action === "config") {
    return jsonResponse(200, {
      provider: "audiomack",
      baseUrl: AUDIOMACK_BASE,
      hasConsumerCreds: creds.hasConsumerCreds,
      hasUserToken: creds.hasUserToken,
      playbackAuthorized: creds.hasConsumerCreds && creds.playbackAuthorized,
      authorizationStatus: !creds.hasConsumerCreds
        ? "credentials_required"
        : creds.playbackAuthorized
          ? "authorized"
          : "playback_not_authorized",
      docsUrl: "https://audiomack.com/data-api/docs",
      verifiedNote:
        "All Audiomack v1 endpoints require an official OAuth 1.0a consumer key & secret. Playback remains disabled unless AUDIOMACK_PLAYBACK_AUTHORIZED=true.",
    });
  }

  let targetUrl: URL | null = null;
  let upstreamMethod: "GET" | "POST" = "GET";
  let bodyParams: Record<string, string> | undefined;
  let cacheTtl = CACHE_TTL_MS;

  switch (action) {
    case "search": {
      const q = (params.q || "").trim().slice(0, 120);
      if (!q) return jsonResponse(400, { data: null, error: "Search query is required." });
      const show = (params.show || "music").trim();
      const safeShow = ["music", "artists", "songs", "albums", "playlists", "all"].includes(show)
        ? show
        : "music";
      targetUrl = new URL(`${AUDIOMACK_BASE}/search`);
      targetUrl.searchParams.set("q", q);
      targetUrl.searchParams.set("show", safeShow);
      targetUrl.searchParams.set("limit", String(limit));
      cacheTtl = 60_000;
      break;
    }

    case "chart": {
      const chartType = ["song", "album", "playlist"].includes(params.type || "")
        ? String(params.type)
        : "song";
      const period = ["daily", "weekly", "monthly", "total"].includes(params.period || "")
        ? String(params.period)
        : "daily";
      targetUrl = new URL(`${AUDIOMACK_BASE}/chart/${chartType}/${period}`);
      targetUrl.searchParams.set("limit", String(limit));
      cacheTtl = 120_000;
      break;
    }

    case "music": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonResponse(400, { data: null, error: "Invalid track ID." });
      targetUrl = new URL(`${AUDIOMACK_BASE}/music/${encodeURIComponent(id)}`);
      cacheTtl = 180_000;
      break;
    }

    case "artist": {
      const slug = (params.slug || params.id || "").trim();
      if (!SAFE_SLUG_RE.test(slug)) return jsonResponse(400, { data: null, error: "Invalid artist slug." });
      targetUrl = new URL(`${AUDIOMACK_BASE}/artist/${encodeURIComponent(slug)}`);
      cacheTtl = 180_000;
      break;
    }

    case "playlist": {
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonResponse(400, { data: null, error: "Invalid playlist ID." });
      targetUrl = new URL(`${AUDIOMACK_BASE}/playlist/${encodeURIComponent(id)}`);
      cacheTtl = 120_000;
      break;
    }

    case "play": {
      if (method !== "POST" && params.confirm !== "1") {
        // Safe status check so GET probes never trigger side effects or unauthorized play calls
        return jsonResponse(
          creds.hasConsumerCreds ? (creds.playbackAuthorized ? 200 : 403) : 401,
          {
            provider: "audiomack",
            authorized: creds.hasConsumerCreds && creds.playbackAuthorized,
            authorizationStatus: !creds.hasConsumerCreds
              ? "credentials_required"
              : creds.playbackAuthorized
                ? "authorized"
                : "playback_not_authorized",
            error: !creds.hasConsumerCreds
              ? "Audiomack OAuth 1.0a consumer credentials are not configured on the server."
              : !creds.playbackAuthorized
                ? "Audiomack playback is disabled pending commercial/territorial licensing approval (set AUDIOMACK_PLAYBACK_AUTHORIZED=true only when authorized)."
                : undefined,
          },
        );
      }

      if (!creds.hasConsumerCreds) {
        return jsonResponse(401, {
          provider: "audiomack",
          authorized: false,
          authorizationStatus: "credentials_required",
          error:
            "Audiomack POST /v1/music/:id/play requires official OAuth 1.0a credentials on the server.",
        });
      }
      if (!creds.playbackAuthorized) {
        return jsonResponse(403, {
          provider: "audiomack",
          authorized: false,
          authorizationStatus: "playback_not_authorized",
          error:
            "Audiomack track playback is disabled until Flick confirms API streaming & Nigerian territorial permissions.",
        });
      }
      const id = (params.id || "").trim();
      if (!SAFE_ID_RE.test(id)) return jsonResponse(400, { data: null, error: "Invalid track ID." });
      targetUrl = new URL(`${AUDIOMACK_BASE}/music/${encodeURIComponent(id)}/play`);
      upstreamMethod = "POST";
      bodyParams = { hq: "true" };
      if (params.session && SAFE_ID_RE.test(params.session)) {
        bodyParams.session = params.session;
      }
      cacheTtl = 0;
      break;
    }

    default:
      return jsonResponse(400, { data: null, error: "Unsupported Audiomack proxy action." });
  }

  // Defense-in-depth host confinement
  if (targetUrl.origin !== "https://api.audiomack.com") {
    return jsonResponse(400, { data: null, error: "Invalid upstream host." });
  }

  const cacheKey = `${upstreamMethod}:${targetUrl.toString()}:${creds.hasConsumerCreds ? "auth" : "anon"}`;
  if (cacheTtl > 0) {
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        status: cached.status,
        body: cached.body,
        cacheControl: "public, max-age=60, s-maxage=120",
      };
    }
  }

  const authHeader = creds.hasConsumerCreds
    ? buildOAuthHeader({
        method: upstreamMethod,
        url: targetUrl,
        bodyParams,
        consumerKey: creds.consumerKey,
        consumerSecret: creds.consumerSecret,
        oauthToken: creds.oauthToken || undefined,
        oauthTokenSecret: creds.oauthTokenSecret || undefined,
      })
    : undefined;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const started = Date.now();
    const headers = buildRequestHeaders(authHeader);
    let body: string | undefined;
    if (upstreamMethod === "POST" && bodyParams) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(bodyParams).toString();
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: upstreamMethod,
      headers,
      body,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    const text = await upstream.text();

    if (upstream.status === 401) {
      return jsonResponse(401, {
        provider: "audiomack",
        data: null,
        authorizationStatus: "credentials_required",
        errorcode: 1003,
        latencyMs,
        error:
          "Audiomack API requires a valid OAuth 1.0a consumer key (received HTTP 401). Set AUDIOMACK_CONSUMER_KEY and AUDIOMACK_CONSUMER_SECRET on the server.",
        upstreamSnippet: text.slice(0, 180),
      });
    }
    if (upstream.status === 429) {
      return jsonResponse(429, {
        provider: "audiomack",
        data: null,
        latencyMs,
        error: "Audiomack rate limit reached. Please try again shortly.",
      });
    }
    if (!upstream.ok) {
      return jsonResponse(
        upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        {
          provider: "audiomack",
          data: null,
          latencyMs,
          error: `Audiomack API returned HTTP ${upstream.status}.`,
        },
      );
    }

    if (cacheTtl > 0) {
      pruneCache();
      responseCache.set(cacheKey, {
        status: 200,
        body: text,
        expiresAt: Date.now() + cacheTtl,
      });
    }
    return {
      status: 200,
      body: text,
      cacheControl: cacheTtl > 0 ? "public, max-age=60, s-maxage=120" : "no-store",
    };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "Audiomack request timed out."
        : "Could not reach Audiomack API right now.";
    return jsonResponse(502, { provider: "audiomack", data: null, error: msg });
  } finally {
    clearTimeout(timer);
  }
}

export async function handleAudiomackMiddleware(
  req: { url?: string; method?: string; headers?: { host?: string } },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (body: string) => void;
  },
): Promise<boolean> {
  const rawUrl = String(req.url || "");
  if (!rawUrl.startsWith("/api/audiomack")) return false;

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end("");
    return true;
  }

  if (req.method !== "GET" && req.method !== "POST") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return true;
  }

  const parsed = new URL(rawUrl, `http://${req.headers?.host || "localhost"}`);
  const params: Record<string, string | undefined> = {};
  parsed.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  const result = await handleAudiomackProxyQuery(params, req.method);
  res.statusCode = result.status;
  res.setHeader("Cache-Control", result.cacheControl);
  res.end(result.body);
  return true;
}
