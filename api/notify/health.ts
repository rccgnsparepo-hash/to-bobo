import type { IncomingMessage, ServerResponse } from "node:http";
import { handleNotifyMiddleware } from "../../src/server/notifyHandler.js";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = "/api/notify/health";
  await handleNotifyMiddleware(req, res);
}
