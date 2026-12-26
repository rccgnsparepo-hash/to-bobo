import type { IncomingMessage, ServerResponse } from "node:http";

interface PresenceEntry {
  userId: string;
  lastSeenAt: number;
  route?: string;
  visibility?: "visible" | "hidden";
}

const PRESENCE_TTL_MS = 55_000;
const registry = new Map<string, PresenceEntry>();

function pruneStale(now = Date.now()) {
  for (const [id, entry] of registry.entries()) {
    if (now - entry.lastSeenAt > PRESENCE_TTL_MS) {
      registry.delete(id);
    }
  }
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end(JSON.stringify(data));
}

function parseJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed && typeof preParsed === "object") {
    return Promise.resolve(preParsed as T);
  }
  if (typeof preParsed === "string") {
    try {
      return Promise.resolve(JSON.parse(preParsed) as T);
    } catch {
      return Promise.resolve({} as T);
    }
  }
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 64_000) {
        reject(new Error("Body too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? (JSON.parse(body) as T) : ({} as T));
      } catch {
        resolve({} as T);
      }
    });
    req.on("error", reject);
  });
}

export async function handlePresenceMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (!pathname.startsWith("/api/presence/")) {
    return false;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.end();
    return true;
  }

  const now = Date.now();
  pruneStale(now);

  // Health + live online roster (GET)
  if (pathname === "/api/presence/status" && req.method === "GET") {
    const entries = Array.from(registry.values());
    sendJson(res, 200, {
      ok: true,
      serverTime: now,
      onlineUserIds: entries.map((e) => e.userId),
      count: entries.length,
    });
    return true;
  }

  // Heartbeat / leave (POST)
  if (pathname === "/api/presence/heartbeat" && req.method === "POST") {
    const body = await parseJsonBody<{
      userId?: string;
      route?: string;
      visibility?: "visible" | "hidden";
      active?: boolean;
    }>(req);

    const userId = typeof body.userId === "string" ? body.userId.trim().slice(0, 128) : "";
    if (!userId) {
      sendJson(res, 200, {
        ok: true,
        serverTime: now,
        onlineUserIds: Array.from(registry.keys()),
      });
      return true;
    }

    if (body.active === false) {
      registry.delete(userId);
    } else {
      registry.set(userId, {
        userId,
        lastSeenAt: now,
        route: typeof body.route === "string" ? body.route.slice(0, 120) : undefined,
        visibility: body.visibility === "hidden" ? "hidden" : "visible",
      });
    }

    const entries = Array.from(registry.values());
    sendJson(res, 200, {
      ok: true,
      serverTime: now,
      onlineUserIds: entries.map((e) => e.userId),
      count: entries.length,
    });
    return true;
  }

  sendJson(res, 404, { error: "Unknown presence route" });
  return true;
}
