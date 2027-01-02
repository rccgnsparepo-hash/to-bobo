import { AccessToken } from "livekit-server-sdk";

const SAFE_ID_RE = /^[a-zA-Z0-9_\-:.]{1,128}$/;

export interface LiveKitTokenRequest {
  roomName: string;
  participantIdentity: string;
  participantName?: string;
  canPublish?: boolean;
  canSubscribe?: boolean;
  ttlSeconds?: number;
}

function normalizeLiveKitServerUrl(raw: string | undefined): string {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, "wss://");
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, "ws://");
  if (!/^(wss?|https?):\/\//i.test(trimmed)) return `wss://${trimmed}`;
  return trimmed;
}

export function isLiveKitServerConfigured(): boolean {
  return Boolean(
    normalizeLiveKitServerUrl(process.env.LIVEKIT_URL) &&
      process.env.LIVEKIT_API_KEY?.trim() &&
      process.env.LIVEKIT_API_SECRET?.trim(),
  );
}

/**
 * Mints a short-lived LiveKit access token strictly on the server.
 * LIVEKIT_API_KEY and LIVEKIT_API_SECRET are NEVER sent to the client.
 */
export async function mintLiveKitAccessToken(
  req: LiveKitTokenRequest,
): Promise<{ token: string; serverUrl: string; expiresInSeconds: number }> {
  const serverUrl = normalizeLiveKitServerUrl(process.env.LIVEKIT_URL);
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

  if (!serverUrl || !apiKey || !apiSecret) {
    throw new Error("LIVEKIT_NOT_CONFIGURED");
  }
  if (!SAFE_ID_RE.test(req.roomName)) {
    throw new Error("INVALID_ROOM_NAME");
  }
  if (!SAFE_ID_RE.test(req.participantIdentity)) {
    throw new Error("INVALID_IDENTITY");
  }

  const ttlSeconds = Math.min(3600, Math.max(60, req.ttlSeconds ?? 1800));
  const at = new AccessToken(apiKey, apiSecret, {
    identity: req.participantIdentity,
    name: (req.participantName || req.participantIdentity).slice(0, 80),
    ttl: ttlSeconds,
  });
  at.addGrant({
    room: req.roomName,
    roomJoin: true,
    canPublish: req.canPublish !== false,
    canSubscribe: req.canSubscribe !== false,
    canPublishData: true,
  });

  const token = await at.toJwt();
  return { token, serverUrl, expiresInSeconds: ttlSeconds };
}

function readJsonBody(req: any): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") {
      resolve(req.body as Record<string, unknown>);
      return;
    }
    let raw = "";
    req.on("data", (chunk: Buffer | string) => {
      raw += chunk.toString();
      if (raw.length > 32 * 1024) raw = raw.slice(0, 32 * 1024);
    });
    req.on("end", () => {
      try {
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

/**
 * Validate a Bearer JWT directly against Supabase Auth so tokens can never be minted
 * with forged strings or impersonated participant identities.
 */
export async function verifySupabaseBearerUser(
  authHeader: string,
): Promise<{ ok: true; userId: string } | { ok: false; status: number; error: string }> {
  if (!authHeader.startsWith("Bearer ") || authHeader.length < 20) {
    return { ok: false, status: 401, error: "Authentication token required." };
  }
  const token = authHeader.slice("Bearer ".length).trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const supabaseAnonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ""
  ).trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, status: 503, error: "Auth verification service is not configured." };
  }

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
    });
    if (!res.ok) {
      return { ok: false, status: 401, error: "Invalid or expired authentication token." };
    }
    const user = (await res.json()) as { id?: string };
    if (!user?.id || typeof user.id !== "string") {
      return { ok: false, status: 401, error: "Could not resolve authenticated user." };
    }
    return { ok: true, userId: user.id };
  } catch {
    return { ok: false, status: 503, error: "Unable to reach authentication service." };
  }
}

export async function handleLiveKitTokenMiddleware(
  req: any,
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (body: string) => void;
  },
): Promise<boolean> {
  const rawUrl = String(req.url || "");
  if (!rawUrl.startsWith("/api/livekit/token")) return false;

  res.setHeader("Content-Type", "application/json");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end("");
    return true;
  }

  // Health/config probe (never reveals secrets or URL values)
  if (req.method === "GET") {
    res.statusCode = 200;
    res.end(
      JSON.stringify({
        configured: isLiveKitServerConfigured(),
      }),
    );
    return true;
  }

  if (req.method !== "POST") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return true;
  }

  const authHeader = String(req.headers?.authorization || req.headers?.Authorization || "");
  const authCheck = await verifySupabaseBearerUser(authHeader);
  if (!authCheck.ok) {
    res.statusCode = authCheck.status;
    res.end(JSON.stringify({ error: authCheck.error }));
    return true;
  }

  const body = await readJsonBody(req);
  const roomName = String(body.roomName || "").trim();
  const participantIdentity = String(body.participantIdentity || "").trim();
  const participantName = body.participantName ? String(body.participantName) : undefined;

  if (!roomName || !participantIdentity) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: "roomName and participantIdentity are required." }));
    return true;
  }

  if (participantIdentity !== authCheck.userId) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Participant identity does not match authenticated user." }));
    return true;
  }

  try {
    const result = await mintLiveKitAccessToken({
      roomName,
      participantIdentity: authCheck.userId,
      participantName,
    });
    res.statusCode = 200;
    res.end(JSON.stringify(result));
  } catch (err) {
    const code = err instanceof Error ? err.message : "TOKEN_ERROR";
    if (code === "LIVEKIT_NOT_CONFIGURED") {
      res.statusCode = 503;
      res.end(
        JSON.stringify({
          error: "Call relay service is not configured yet.",
          configured: false,
        }),
      );
      return true;
    }
    res.statusCode = 400;
    res.end(JSON.stringify({ error: "Could not issue call token." }));
  }
  return true;
}
