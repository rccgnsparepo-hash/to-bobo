import type { IncomingMessage, ServerResponse } from "node:http";
import { handleDiscoverMiddleware } from "../src/server/discoverHandler.js";

const SAFE_SUBPATH_RE = /^[a-zA-Z0-9_/-]{1,80}$/;

/**
 * Single Vercel Serverless Function serving all Flick Discover endpoints:
 * - GET  /api/discover/feed
 * - GET  /api/discover/trending
 * - GET  /api/discover/search
 * - GET  /api/discover/creators
 * - GET  /api/discover/admin/status
 * - POST /api/discover/admin/refresh
 * - POST /api/discover/admin/channels
 * - POST /api/discover/admin/weights
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const parsed = new URL(req.url || "/api/discover", `http://${req.headers.host || "localhost"}`);
  const subpath = parsed.searchParams.get("__subpath")?.replace(/^\/+|\/+$/g, "") || "";

  if (subpath) {
    if (!SAFE_SUBPATH_RE.test(subpath) || subpath.includes("..")) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(JSON.stringify({ error: "Invalid discover endpoint path." }));
      return;
    }
    parsed.searchParams.delete("__subpath");
    const qs = parsed.searchParams.toString();
    req.url = `/api/discover/${subpath}${qs ? `?${qs}` : ""}`;
  }

  const handled = await handleDiscoverMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ error: "Discover endpoint not found." }));
  }
}
