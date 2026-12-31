import type { IncomingMessage, ServerResponse } from "node:http";
import { handleGeminiGroundingMiddleware } from "../src/server/geminiGroundingHandler.js";

const SAFE_SUBPATH_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Single Vercel Serverless Function serving all `/api/gemini/*` endpoints:
 * - POST /api/gemini/nearby
 * - POST /api/gemini/verify-post
 * - POST /api/gemini/search
 * - POST /api/gemini/post-intel
 * - POST /api/gemini/fyop-intel
 *
 * Consolidates 5 identical wrappers into 1 function to stay well under Vercel Hobby's
 * 12-function deployment limit while preserving exact URLs, methods, and responses.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const parsed = new URL(req.url || "/api/gemini", `http://${req.headers.host || "localhost"}`);
  const subpath = parsed.searchParams.get("__subpath")?.replace(/^\/+|\/+$/g, "") || "";

  if (subpath) {
    if (!SAFE_SUBPATH_RE.test(subpath)) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(JSON.stringify({ error: "Invalid Gemini endpoint path." }));
      return;
    }
    parsed.searchParams.delete("__subpath");
    const qs = parsed.searchParams.toString();
    req.url = `/api/gemini/${subpath}${qs ? `?${qs}` : ""}`;
  }

  const handled = await handleGeminiGroundingMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ error: "Gemini endpoint not found." }));
  }
}
