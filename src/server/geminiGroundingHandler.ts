import type { IncomingMessage, ServerResponse } from "node:http";
import { GoogleGenAI } from "@google/genai";

function parseJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed && typeof preParsed === "object") {
    return Promise.resolve(preParsed as T);
  }
  if (typeof preParsed === "string") {
    try {
      return Promise.resolve(JSON.parse(preParsed) as T);
    } catch {
      return Promise.reject(new Error("Invalid JSON body"));
    }
  }
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 5e5) {
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? (JSON.parse(body) as T) : ({} as T));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end(JSON.stringify(data));
}

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function formatGeminiError(err: unknown): { status: number; code: string; error: string; detail?: string } {
  const e = err as {
    status?: number;
    statusCode?: number;
    code?: string;
    message?: string;
    body?: string;
    cause?: { body?: string; status?: number; statusCode?: number; message?: string };
  };
  const rawStatus = Number(e?.status ?? e?.statusCode ?? e?.cause?.status ?? e?.cause?.statusCode ?? 0);
  const rawBody = String(e?.body ?? e?.cause?.body ?? "");
  const rawMsg = String(e?.message ?? e?.cause?.message ?? "");
  const combined = `${rawMsg} ${rawBody}`;

  if (rawStatus === 429 || /RESOURCE_EXHAUSTED|too_many_requests|exceeded your current quota/i.test(combined)) {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      error: "Live Google grounding quota reached. Upgrade your API key billing in Settings > Secrets, or try again later.",
      detail: "RESOURCE_EXHAUSTED",
    };
  }
  if (rawStatus === 403 || /PERMISSION_DENIED/i.test(combined)) {
    return {
      status: 403,
      code: "PERMISSION_DENIED",
      error: "Gemini API access was denied. Please check your API key in Settings > Secrets.",
      detail: "PERMISSION_DENIED",
    };
  }
  if (rawStatus === 400 || /API_KEY_INVALID|INVALID_ARGUMENT/i.test(combined)) {
    const isKeyInvalid = /API_KEY_INVALID|API key not valid/i.test(combined);
    return {
      status: 400,
      code: isKeyInvalid ? "API_KEY_INVALID" : "BAD_REQUEST",
      error: isKeyInvalid
        ? "The attached Gemini API key is invalid. Please check it in Settings > Secrets."
        : "The live Google lookup request could not be completed. Please try again with a shorter query.",
      detail: isKeyInvalid ? "API_KEY_INVALID" : "INVALID_ARGUMENT",
    };
  }
  if (rawStatus === 404 || /NOT_FOUND/i.test(combined)) {
    return {
      status: 404,
      code: "NOT_FOUND",
      error: "Requested Gemini grounding service is unavailable right now.",
      detail: "NOT_FOUND",
    };
  }
  return {
    status: 502,
    code: "UPSTREAM_ERROR",
    error: "Could not complete live Google lookup right now. Please try again shortly.",
    detail: rawMsg.slice(0, 140),
  };
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface GroundedPlace {
  name?: string;
  url: string;
  reviewSnippets?: string[];
}

function extractSearchSources(interaction: unknown): GroundedSource[] {
  const seen = new Set<string>();
  const sources: GroundedSource[] = [];
  const steps = ((interaction as { steps?: unknown[] })?.steps ?? []) as Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>;

  for (const step of steps) {
    if (step.type === "model_output") {
      for (const block of step.content ?? []) {
        if (block.type === "text") {
          for (const ann of block.annotations ?? []) {
            if (ann.type === "url_citation" && ann.url && !seen.has(ann.url)) {
              seen.add(ann.url);
              sources.push({ url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }
  return sources;
}

function extractReviewSnippetStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) out.push(item.trim());
    else if (item && typeof item === "object") {
      const obj = item as { text?: string; snippet?: string; content?: string };
      const val = obj.text || obj.snippet || obj.content;
      if (typeof val === "string" && val.trim()) out.push(val.trim());
    }
  }
  return out.slice(0, 3);
}

function extractMapsPlaces(interaction: unknown): GroundedPlace[] {
  const placesByUrl = new Map<string, GroundedPlace>();
  const steps = ((interaction as { steps?: unknown[] })?.steps ?? []) as Array<{
    type?: string;
    result?: Array<{
      places?: Array<{ name?: string; url?: string; review_snippets?: unknown[] }>;
    }>;
    content?: Array<{
      type?: string;
      annotations?: Array<{
        type?: string;
        name?: string;
        title?: string;
        url?: string;
        review_snippets?: unknown[];
      }>;
    }>;
  }>;

  for (const step of steps) {
    if (step.type === "google_maps_result") {
      for (const res of step.result ?? []) {
        for (const place of res.places ?? []) {
          if (place.url && !placesByUrl.has(place.url)) {
            placesByUrl.set(place.url, {
              name: place.name,
              url: place.url,
              reviewSnippets: extractReviewSnippetStrings(place.review_snippets),
            });
          }
        }
      }
    } else if (step.type === "model_output") {
      for (const block of step.content ?? []) {
        if (block.type === "text") {
          for (const ann of block.annotations ?? []) {
            if (ann.type === "place_citation" && ann.url && !placesByUrl.has(ann.url)) {
              placesByUrl.set(ann.url, {
                name: ann.name,
                url: ann.url,
                reviewSnippets: extractReviewSnippetStrings(ann.review_snippets),
              });
            } else if (ann.type === "url_citation" && ann.url && !placesByUrl.has(ann.url)) {
              placesByUrl.set(ann.url, {
                name: ann.title,
                url: ann.url,
              });
            }
          }
        }
      }
    }
  }
  return Array.from(placesByUrl.values());
}

export async function handleGeminiGroundingMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (!pathname.startsWith("/api/gemini/")) {
    return false;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.end();
    return true;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return true;
  }

  const ai = getClient();
  if (!ai) {
    sendJson(res, 503, {
      error: "Live Google grounding is not configured yet. Add GEMINI_API_KEY in Settings > Secrets.",
      code: "MISSING_API_KEY",
    });
    return true;
  }

  try {
    // 1. Live Nearby Fun Stuff, Concerts & Hangouts (Google Maps Grounding — no JSON response_format)
    if (pathname === "/api/gemini/nearby") {
      const body = await parseJsonBody<{
        latitude?: number;
        longitude?: number;
        city?: string;
        category?: string;
      }>(req);

      const lat = typeof body.latitude === "number" && Number.isFinite(body.latitude) ? body.latitude : undefined;
      const lng = typeof body.longitude === "number" && Number.isFinite(body.longitude) ? body.longitude : undefined;
      const category = (body.category || "live concerts, nightlife, pop-ups, cafes, and fun hangouts").trim();
      const cityHint = body.city ? ` in or near ${body.city.slice(0, 80)}` : "";

      if (
        lat === undefined ||
        lng === undefined ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        sendJson(res, 400, { error: "Valid latitude and longitude are required for nearby discovery." });
        return true;
      }

      const prompt = `Find the best real, currently active venues and spots for ${category}${cityHint}. Keep it punchy and scannable in Markdown with a short headline sentence at the top suitable for a quick alert, followed by 5–7 standout places with what makes each fun right now, typical hours or vibe, and why locals go there.`;

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        tools: [
          {
            type: "google_maps",
            latitude: lat,
            longitude: lng,
          },
        ],
        store: false,
      });

      const places = extractMapsPlaces(interaction);
      sendJson(res, 200, {
        text: interaction.output_text || "",
        places,
        headline:
          places[0]?.name
            ? `${places[0].name} and ${Math.max(1, places.length - 1)} more spots around you`
            : "Live spots & hangouts around you",
        fetchedAt: new Date().toISOString(),
      });
      return true;
    }

    // 2. Fact-check a post & find where else it has appeared / origin lookup (Google Search Grounding)
    if (pathname === "/api/gemini/verify-post") {
      const body = await parseJsonBody<{
        content?: string;
        authorHandle?: string;
        mediaUrl?: string;
      }>(req);

      const text = (body.content || "").trim().slice(0, 1500);
      if (!text && !body.mediaUrl) {
        sendJson(res, 400, { error: "Post content or media link is required." });
        return true;
      }

      const prompt = [
        "Verify this social post using live Google Search and summarize clearly in Markdown:",
        "1. **Accuracy check**: Is the main claim true, partly true, unverified, or misleading? Explain briefly.",
        "2. **Where this has appeared / origin**: Identify any known articles, viral posts, songs, videos, or earlier sources where this topic, quote, or claim has been used.",
        "3. **Key context**: Add any important missing context or recent updates.",
        "",
        body.authorHandle ? `Posted by: @${body.authorHandle}` : "",
        text ? `Post text:\n"${text}"` : "",
        body.mediaUrl ? `Attached media URL: ${body.mediaUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        tools: [{ type: "google_search" }],
        store: false,
      });

      sendJson(res, 200, {
        text: interaction.output_text || "",
        sources: extractSearchSources(interaction),
        checkedAt: new Date().toISOString(),
      });
      return true;
    }

    // 3. Live Google Search Grounding for Explore
    if (pathname === "/api/gemini/search") {
      const body = await parseJsonBody<{ query?: string }>(req);
      const query = (body.query || "").trim().slice(0, 400);
      if (!query) {
        sendJson(res, 400, { error: "Search query is required." });
        return true;
      }

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: `Search the live web and give a clear, concise, up-to-date Markdown answer for: "${query}". Highlight verified facts, dates, locations, or related origins when relevant.`,
        tools: [{ type: "google_search" }],
        store: false,
      });

      sendJson(res, 200, {
        text: interaction.output_text || "",
        sources: extractSearchSources(interaction),
        fetchedAt: new Date().toISOString(),
      });
      return true;
    }

    // 4. Deep Post Intelligence & Cross-Platform Open-Web Sighting Lookup
    if (pathname === "/api/gemini/post-intel") {
      const body = await parseJsonBody<{
        content?: string;
        authorHandle?: string;
        authorName?: string;
        mediaUrl?: string | null;
        fileExt?: string | null;
        mediaHost?: string | null;
        hashtags?: string[];
        mentions?: string[];
        createdAt?: string;
      }>(req);

      const text = (body.content || "").trim().slice(0, 1500);
      if (!text && !body.mediaUrl && !body.authorHandle) {
        sendJson(res, 400, { error: "Post content, handle, or media link is required." });
        return true;
      }

      const classifyPlatform = (rawUrl: string): string => {
        try {
          const h = new URL(rawUrl).hostname.replace(/^www\./, "").toLowerCase();
          if (h.includes("instagram.com")) return "instagram";
          if (h.includes("facebook.com") || h.includes("fb.com") || h.includes("fb.watch")) return "facebook";
          if (h.includes("x.com") || h.includes("twitter.com")) return "x";
          if (h.includes("tiktok.com")) return "tiktok";
          if (h.includes("reddit.com")) return "reddit";
          if (h.includes("youtube.com") || h.includes("youtu.be")) return "youtube";
          if (h.includes("linkedin.com")) return "linkedin";
          if (
            h.includes("bbc.") ||
            h.includes("cnn.") ||
            h.includes("reuters.") ||
            h.includes("punchng.") ||
            h.includes("guardian.") ||
            h.includes("techcrunch.") ||
            h.includes("theverge.") ||
            h.includes("bloomberg.") ||
            h.includes("nytimes.")
          ) {
            return "news";
          }
          return "web";
        } catch {
          return "web";
        }
      };

      const prompt = [
        "Perform a deep open-web origin and cross-platform investigation on this social post using live Google Search.",
        "Look specifically for where this exact quote, topic, claim, media, username, or viral trend has appeared before across Google, Instagram, Facebook, X/Twitter, TikTok, Reddit, YouTube, and news sites.",
        "Respond clearly in Markdown with these exact sections:",
        "1. **Origin & Earlier Sightings**: Where this post, claim, song, meme, or quote appears online and earliest known context.",
        "2. **Cross-Platform Footprint**: Mention any open social media appearances (Instagram, Facebook, X, TikTok, Reddit, YouTube, News) that actually came up in search results. Never fabricate links or sightings.",
        "3. **Entity & Pattern Breakdown**: Key people, places, organizations, events, dates, or topics connected to this post.",
        "4. **Reliability Verdict**: True, Partly True, Unverified, Opinion, Satire, or Misleading — with one concise reason.",
        "",
        body.authorName || body.authorHandle ? `Author: ${body.authorName || ""} (@${body.authorHandle || "unknown"})` : "",
        body.createdAt ? `Posted At: ${body.createdAt}` : "",
        body.fileExt ? `Media File Extension: .${body.fileExt}` : "",
        body.mediaHost ? `Media Host: ${body.mediaHost}` : "",
        body.hashtags?.length ? `Hashtags: ${body.hashtags.slice(0, 12).join(", ")}` : "",
        body.mentions?.length ? `Mentions: ${body.mentions.slice(0, 12).join(", ")}` : "",
        text ? `Post Text:\n"${text}"` : "",
        body.mediaUrl ? `Media URL: ${body.mediaUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        tools: [{ type: "google_search" }],
        store: false,
      });

      const rawSources = extractSearchSources(interaction);
      const classified = rawSources.map((s) => {
        const platform = classifyPlatform(s.url);
        let host = "";
        try {
          host = new URL(s.url).hostname.replace(/^www\./, "");
        } catch {}
        return { ...s, platform, host };
      });

      const platformCounts: Record<string, number> = {};
      for (const s of classified) {
        platformCounts[s.platform] = (platformCounts[s.platform] || 0) + 1;
      }

      sendJson(res, 200, {
        text: interaction.output_text || "",
        sources: classified,
        platformCounts,
        checkedAt: new Date().toISOString(),
      });
      return true;
    }

    // 5. FYOP Open-Web Pattern Intelligence Dossier
    if (pathname === "/api/gemini/fyop-intel") {
      const body = await parseJsonBody<{
        query?: string;
        knownPeople?: string[];
        knownHosts?: string[];
        knownExtensions?: string[];
        knownHashtags?: string[];
      }>(req);

      const query = (body.query || "").trim().slice(0, 400);
      if (!query) {
        sendJson(res, 400, { error: "Enter a person, clue, topic, or handle to correlate." });
        return true;
      }

      const prompt = [
        `Build a live open-web intelligence dossier for: "${query}".`,
        "Synthesize ONLY real facts and sources found via live Google Search across Google Web, Instagram, Facebook, X/Twitter, TikTok, Reddit, YouTube, LinkedIn, and news outlets.",
        "Format cleanly in Markdown:",
        "1. **Identity / Subject Summary**: Who or what this matches across public sources.",
        "2. **Open Social & Web Trails**: Publicly indexed mentions or profiles across IG, Facebook, X, YouTube, Reddit, TikTok, or news. Never invent accounts or URLs.",
        "3. **Pattern Connections**: Related people, organizations, locations, events, viral posts, or media origins.",
        "4. **Next Investigative Leads**: 3 smart follow-up search patterns to dig deeper.",
        body.knownPeople?.length ? `Correlated Flickers from local cache: ${body.knownPeople.slice(0, 8).join(", ")}` : "",
        body.knownHashtags?.length ? `Related Flick hashtags: ${body.knownHashtags.slice(0, 10).join(", ")}` : "",
        body.knownHosts?.length ? `Related media hosts: ${body.knownHosts.slice(0, 6).join(", ")}` : "",
        body.knownExtensions?.length ? `Related file extensions: ${body.knownExtensions.slice(0, 6).join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        input: prompt,
        tools: [{ type: "google_search" }],
        store: false,
      });

      const sources = extractSearchSources(interaction).map((s) => {
        let host = "";
        try {
          host = new URL(s.url).hostname.replace(/^www\./, "");
        } catch {}
        return { ...s, host };
      });

      sendJson(res, 200, {
        text: interaction.output_text || "",
        sources,
        fetchedAt: new Date().toISOString(),
      });
      return true;
    }

    sendJson(res, 404, { error: "Unknown grounding route" });
    return true;
  } catch (err) {
    const mapped = formatGeminiError(err);
    console.warn(`[gemini-grounding] ${mapped.status} ${mapped.code} (${mapped.detail || "error"}) on ${pathname}`);
    sendJson(res, mapped.status, {
      error: mapped.error,
      code: mapped.code,
    });
    return true;
  }
}
