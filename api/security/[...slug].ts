import type { IncomingMessage, ServerResponse } from "node:http";
import { handleSecurityMiddleware } from "../../src/server/securityApiHandler.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const handled = await handleSecurityMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ ok: false, error: "Security endpoint not found" }));
  }
}
