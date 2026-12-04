import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, endSession } from "@/lib/auth";

export async function POST(req: NextRequest) {
  await endSession(req.cookies.get(COOKIE)?.value).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
