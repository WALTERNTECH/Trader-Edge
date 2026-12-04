import { readFile } from "node:fs/promises";
import path from "node:path";
import type { NextRequest } from "next/server";

// The bridge EA with this site's address already filled in.
export async function GET(req: NextRequest) {
  const src = await readFile(path.join(process.cwd(), "mt5", "EdgePilotBridge.mq5"), "utf8");
  const origin = process.env.APP_URL || req.nextUrl.origin;
  return new Response(src.replace("https://YOUR-EDGEPILOT-ADDRESS", origin), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="EdgePilotBridge.mq5"`, "Cache-Control": "no-store" },
  });
}
