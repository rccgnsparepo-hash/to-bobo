import type { IncomingMessage, ServerResponse } from "node:http";
import { handlePresenceMiddleware } from "../../src/server/presenceHandler.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = "/api/presence/heartbeat";
  await handlePresenceMiddleware(req, res);
}
