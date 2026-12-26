import type { IncomingMessage, ServerResponse } from "node:http";
import { handleGeminiGroundingMiddleware } from "../../src/server/geminiGroundingHandler";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = "/api/gemini/verify-post";
  await handleGeminiGroundingMiddleware(req, res);
}
