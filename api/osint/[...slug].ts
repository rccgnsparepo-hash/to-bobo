import type { IncomingMessage, ServerResponse } from "node:http";
import { handleFyopOsintMiddleware } from "../../src/server/fyopOsintHandler.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const handled = await handleFyopOsintMiddleware(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.end(JSON.stringify({ ok: false, error: "OSINT endpoint not found" }));
  }
}
