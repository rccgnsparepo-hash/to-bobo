import type { IncomingMessage, ServerResponse } from "node:http";
import { handleNotifyMiddleware } from "../src/server/notifyHandler.js";

/**
 * Single Vercel Serverless Function serving both notification endpoints:
 * - POST/GET/OPTIONS /api/notify
 * - GET/OPTIONS /api/notify/health (rewritten via vercel.json with ?__subpath=health)
 *
 * Consolidates 2 identical wrappers into 1 function while preserving exact URLs,
 * HTTP methods, authentication headers (X-Notify-Secret), validation, and responses.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const parsed = new URL(req.url || "/api/notify", `http://${req.headers.host || "localhost"}`);
  const subpath = parsed.searchParams.get("__subpath")?.replace(/^\/+|\/+$/g, "") || "";

  if (subpath) {
    if (subpath !== "health") {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(JSON.stringify({ error: "Notify endpoint not found." }));
      return;
    }
    parsed.searchParams.delete("__subpath");
    const qs = parsed.searchParams.toString();
    req.url = `/api/notify/health${qs ? `?${qs}` : ""}`;
  } else if (parsed.pathname === "/api/notify" || parsed.pathname === "/api/notify/") {
    const qs = parsed.searchParams.toString();
    req.url = `/api/notify${qs ? `?${qs}` : ""}`;
  }

  const handled = await handleNotifyMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ error: "Notify endpoint not found." }));
  }
}
