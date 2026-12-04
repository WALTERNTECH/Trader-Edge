import { z } from "zod";
import { NextResponse } from "next/server";
import { open, body, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { COOKIE, cookieOpts, createSession, hashPassword } from "@/lib/auth";

const Body = z.object({
  name: z.string().trim().min(1, "enter your name").max(80),
  email: z.string().trim().toLowerCase().email("enter a valid email").max(200),
  password: z.string().min(8, "use at least 8 characters").max(200),
  tz: z.string().max(64).optional(),
});

export const POST = open(async (req) => {
  const b = Body.parse(await body(req));
  const d = await db();
  if (await one(d, `select 1 from users where email = $1`, [b.email])) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
  const u = await one<{ id: string }>(d, `insert into users (email, name, pass_hash, tz) values ($1, $2, $3, coalesce($4, 'Africa/Nairobi')) returning id`, [
    b.email,
    b.name,
    await hashPassword(b.password),
    b.tz ?? null,
  ]);
  await event(d, { user_id: u!.id, message: "Account created. Next: connect your MT5 terminal." });
  const s = await createSession(u!.id);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, s.value, cookieOpts(s.maxAge));
  return res;
});
