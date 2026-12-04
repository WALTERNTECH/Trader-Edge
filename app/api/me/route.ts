import { z } from "zod";
import { authed, body, json } from "@/lib/api";
import { db } from "@/lib/db";
import { isValidTz } from "@/lib/market";

export const GET = authed(async (_req, user) => json({ user }));

const Body = z.object({ name: z.string().trim().min(1).max(80).optional(), tz: z.string().refine(isValidTz, "unknown time zone").optional() });

export const PATCH = authed(async (req, user) => {
  const b = Body.parse(await body(req));
  await (await db()).query(`update users set name = coalesce($2, name), tz = coalesce($3, tz) where id = $1`, [user.id, b.name ?? null, b.tz ?? null]);
  return json({ ok: true });
});
