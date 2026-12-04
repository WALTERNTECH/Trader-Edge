import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";

const Body = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  trading_enabled: z.boolean().optional(),
  daily_loss_pct: z.number().min(0.1).max(100).nullable().optional(),
  max_total_open: z.number().int().min(1).max(100).nullable().optional(),
});

export const GET = authed(async (_req, user, p) => {
  const a = await one(await db(), `select id, name, symbols, quotes, status, last_seen_at from accounts where id = $1 and user_id = $2`, [p.id, user.id]);
  if (!a) throw new HttpError(404, "Account not found.");
  return json({ account: a });
});

export const PATCH = authed(async (req, user, p) => {
  const b = Body.parse(await body(req));
  const d = await db();
  const a = await one<{ name: string; trading_enabled: boolean }>(d, `select name, trading_enabled from accounts where id = $1 and user_id = $2`, [p.id, user.id]);
  if (!a) throw new HttpError(404, "Account not found.");
  await d.query(
    `update accounts set name = coalesce($2, name), trading_enabled = coalesce($3, trading_enabled),
       daily_loss_pct = case when $4 then $5 else daily_loss_pct end, max_total_open = case when $6 then $7 else max_total_open end
     where id = $1`,
    [p.id, b.name ?? null, b.trading_enabled ?? null, b.daily_loss_pct !== undefined, b.daily_loss_pct ?? null, b.max_total_open !== undefined, b.max_total_open ?? null],
  );
  if (b.trading_enabled !== undefined && b.trading_enabled !== a.trading_enabled)
    await event(d, { user_id: user.id, account_id: p.id, level: b.trading_enabled ? "info" : "warn", message: b.trading_enabled ? `Algo trading switched ON for ${a.name}` : `Algo trading switched OFF for ${a.name}. No new trades will be opened; open trades are still managed.` });
  return json({ ok: true });
});

export const DELETE = authed(async (_req, user, p) => {
  const d = await db();
  const a = await one<{ name: string }>(d, `delete from accounts where id = $1 and user_id = $2 returning name`, [p.id, user.id]);
  if (!a) throw new HttpError(404, "Account not found.");
  await event(d, { user_id: user.id, level: "warn", message: `Removed account "${a.name}" and its journal.` });
  return json({ ok: true });
});
