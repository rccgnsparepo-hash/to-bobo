import { handleAudiusProxyQuery } from "../src/server/audiusProxyHandler";

export default async function handler(
  req: {
    method?: string;
    query?: Record<string, string | string[] | undefined>;
  },
  res: {
    setHeader: (k: string, v: string) => void;
    status: (code: number) => { send: (body: string) => void; json: (body: unknown) => void; end: () => void };
  },
) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Content-Type", "application/json");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const params: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(req.query || {})) {
    params[key] = Array.isArray(value) ? value[0] : value;
  }

  const result = await handleAudiusProxyQuery(params);
  res.setHeader("Cache-Control", result.cacheControl);
  res.status(result.status).send(result.body);
}
