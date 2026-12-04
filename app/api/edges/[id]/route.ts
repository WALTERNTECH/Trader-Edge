import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { SpecSchema } from "@/lib/edge";

export const GET = authed(async (_req, user, p) => {
  const d = await db();
  const e = await one(d, `select id, name, mode, spec, account_id, created_at, updated_at from edges where id = $1 and user_id = $2`, [p.id, user.id]);
  if (!e) throw new HttpError(404, "Edge not found.");
  const { rows: state } = await d.query(`select symbol, bar_time, checklist, long_ok, short_ok, total, in_session, updated_at from edge_state where edge_id = $1 order by symbol`, [p.id]);
  return json({ edge: e, state });
});

const Body = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  account_id: z.string().uuid().optional(),
  mode: z.enum(["off", "alerts", "auto"]).optional(),
  spec: SpecSchema.optional(),
});
const MODE = { off: "Off", alerts: "Ask me first", auto: "Auto" } as const;

export const PATCH = authed(async (req, user, p) => {
  const b = Body.parse(await body(req));
  const d = await db();
  const e = await one<{ name: string; mode: keyof typeof MODE; account_id: string | null }>(d, `select name, mode, account_id from edges where id = $1 and user_id = $2`, [p.id, user.id]);
  if (!e) throw new HttpError(404, "Edge not found.");
  if (b.account_id && !(await one(d, `select 1 from accounts where id = $1 and user_id = $2`, [b.account_id, user.id]))) throw new HttpError(400, "Pick one of your accounts.");
  await d.query(
    `update edges set name = coalesce($2, name), account_id = coalesce($3, account_id), mode = coalesce($4, mode), spec = coalesce($5::jsonb, spec), updated_at = now() where id = $1`,
    [p.id, b.name ?? null, b.account_id ?? null, b.mode ?? null, b.spec ? JSON.stringify(b.spec) : null],
  );
  if (b.spec) await d.query(`delete from edge_state where edge_id = $1`, [p.id]);
  if (b.mode && b.mode !== e.mode)
    await event(d, { user_id: user.id, account_id: e.account_id, edge_id: p.id, level: b.mode === "auto" ? "trade" : "info", message: `"${b.name ?? e.name}" switched to ${MODE[b.mode]}` });
  else if (b.spec) await event(d, { user_id: user.id, account_id: e.account_id, edge_id: p.id, message: `Updated the rules of "${b.name ?? e.name}"` });
  return json({ ok: true });
});

export const DELETE = authed(async (_req, user, p) => {
  const d = await db();
  const e = await one<{ name: string }>(d, `delete from edges where id = $1 and user_id = $2 returning name`, [p.id, user.id]);
  if (!e) throw new HttpError(404, "Edge not found.");
  await event(d, { user_id: user.id, level: "warn", message: `Deleted edge "${e.name}". Its journaled trades are kept as manual trades.` });
  return json({ ok: true });
});
