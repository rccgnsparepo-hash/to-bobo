import type { IncomingMessage, ServerResponse } from "node:http";
import { handleSecurityMiddleware } from "../../src/server/securityApiHandler";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  await handleSecurityMiddleware(req, res);
}
