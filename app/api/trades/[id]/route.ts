import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one } from "@/lib/db";

const Body = z.object({
  notes: z.string().max(5000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  emotion: z.string().max(40).nullable().optional(),
  followed_plan: z.boolean().nullable().optional(),
});

export const PATCH = authed(async (req, user, p) => {
  const b = Body.parse(await body(req));
  const r = await one(
    await db(),
    `update trades set notes = coalesce($3, notes), tags = coalesce($4, tags),
       rating = case when $5 then $6 else rating end, emotion = case when $7 then $8 else emotion end,
       followed_plan = case when $9 then $10 else followed_plan end
     where id = $1 and user_id = $2 returning id`,
    [p.id, user.id, b.notes ?? null, b.tags ?? null, b.rating !== undefined, b.rating ?? null, b.emotion !== undefined, b.emotion ?? null, b.followed_plan !== undefined, b.followed_plan ?? null],
  );
  if (!r) throw new HttpError(404, "Trade not found.");
  return json({ ok: true });
});
