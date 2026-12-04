import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SyncBody, accountByToken, sync } from "@/lib/bridge";

export const maxDuration = 30;

const text = (s: string, status = 200) => new Response(s, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (token.length < 20) return text("ERR|missing bridge token\n", 401);
  const d = await db();
  const acct = await accountByToken(d, token);
  if (!acct) return text("ERR|unknown bridge token: copy it again from EdgePilot > Connect MT5\n", 401);
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return text("ERR|body is not JSON\n", 400);
  }
  const parsed = SyncBody.safeParse(raw);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return text(`ERR|${i.path.join(".")}: ${i.message}\n`, 400);
  }
  try {
    return text(await sync(d, acct, parsed.data));
  } catch (e) {
    console.error("bridge sync", e);
    return text("ERR|server error, retrying\n", 500);
  }
}
