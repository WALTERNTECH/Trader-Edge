import { z } from "zod";
import { NextResponse } from "next/server";
import { open, body, HttpError } from "@/lib/api";
import { db, one } from "@/lib/db";
import { COOKIE, checkPassword, cookieOpts, createSession } from "@/lib/auth";

const Body = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) });

export const POST = open(async (req) => {
  const b = Body.parse(await body(req));
  const u = await one<{ id: string; pass_hash: string }>(await db(), `select id, pass_hash from users where email = $1`, [b.email]);
  if (!u || !(await checkPassword(b.password, u.pass_hash))) throw new HttpError(401, "That email and password don't match.");
  const s = await createSession(u.id);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, s.value, cookieOpts(s.maxAge));
  return res;
});
