import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAudiomackProxyQuery } from "../src/server/audiomackProxyHandler";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end("");
    return;
  }

  if (req.method !== "GET" && req.method !== "POST") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  const parsed = new URL(req.url || "/api/audiomack", `http://${req.headers.host || "localhost"}`);
  const params: Record<string, string | undefined> = {};
  parsed.searchParams.forEach((value, key) => {
    params[key] = value;
  });

  const result = await handleAudiomackProxyQuery(params, req.method);
  res.statusCode = result.status;
  res.setHeader("Cache-Control", result.cacheControl);
  res.end(result.body);
}
