import type { IncomingMessage, ServerResponse } from "node:http";
import { handlePresenceMiddleware } from "../src/server/presenceHandler.js";

const SAFE_SUBPATH_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Single Vercel Serverless Function serving both presence endpoints:
 * - POST /api/presence/heartbeat
 * - GET  /api/presence/status
 *
 * Consolidates 2 identical wrappers into 1 function while preserving exact URLs,
 * HTTP methods, request validation, and response formats.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const parsed = new URL(req.url || "/api/presence", `http://${req.headers.host || "localhost"}`);
  const subpath = parsed.searchParams.get("__subpath")?.replace(/^\/+|\/+$/g, "") || "";

  if (subpath) {
    if (!SAFE_SUBPATH_RE.test(subpath)) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(JSON.stringify({ error: "Invalid presence endpoint path." }));
      return;
    }
    parsed.searchParams.delete("__subpath");
    const qs = parsed.searchParams.toString();
    req.url = `/api/presence/${subpath}${qs ? `?${qs}` : ""}`;
  }

  const handled = await handlePresenceMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ error: "Presence endpoint not found." }));
  }
}
