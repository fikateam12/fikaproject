import type { NextApiRequest, NextApiResponse } from "next";
import { handleApiRequest } from "@/server/next-adapter";

// Every /api/* request goes to the FIKA API (server/), run inside Next.js: see server/next-adapter.ts.
// Express reads the body itself (JSON, USSD forms, logo images), so Next's body parser is off.
export const config = {
  api: { bodyParser: false, externalResolver: true, responseLimit: false },
  maxDuration: 60,
};

export default function handler(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  return handleApiRequest(req, res);
}
