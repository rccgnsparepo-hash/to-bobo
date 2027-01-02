import {
  isLiveKitServerConfigured,
  mintLiveKitAccessToken,
  verifySupabaseBearerUser,
} from "../../src/server/livekitTokenHandler";

export default async function handler(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method === "GET") {
    res.status(200).json({ configured: isLiveKitServerConfigured() });
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const authHeader = String(req.headers?.authorization || "");
  const authCheck = await verifySupabaseBearerUser(authHeader);
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }

  const { roomName, participantIdentity, participantName } = req.body || {};
  if (!roomName || !participantIdentity) {
    res.status(400).json({ error: "roomName and participantIdentity are required." });
    return;
  }
  if (String(participantIdentity).trim() !== authCheck.userId) {
    res.status(403).json({ error: "Participant identity does not match authenticated user." });
    return;
  }

  try {
    const result = await mintLiveKitAccessToken({
      roomName: String(roomName),
      participantIdentity: authCheck.userId,
      participantName: participantName ? String(participantName) : undefined,
    });
    res.status(200).json(result);
  } catch (err) {
    const code = err instanceof Error ? err.message : "TOKEN_ERROR";
    if (code === "LIVEKIT_NOT_CONFIGURED") {
      res.status(503).json({
        error: "Call relay service is not configured yet.",
        configured: false,
      });
      return;
    }
    res.status(400).json({ error: "Could not issue call token." });
  }
}
