import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { SpecSchema, describe } from "@/lib/edge";

export const GET = authed(async (_req, user) => {
  const { rows } = await (await db()).query<{ id: string; spec: unknown }>(
    `select e.id, e.name, e.mode, e.spec, e.account_id, e.updated_at, a.name as account_name, a.status as account_status,
            (select count(*)::int from trades t where t.edge_id = e.id) as trades,
            (select coalesce(sum(net), 0) from trades t where t.edge_id = e.id) as net,
            (select coalesce(sum(r_multiple), 0) from trades t where t.edge_id = e.id) as total_r,
            (select count(*)::int from trades t where t.edge_id = e.id and t.net > 0) as wins,
            (select count(*)::int from positions p where p.edge_id = e.id) as open
       from edges e left join accounts a on a.id = e.account_id where e.user_id = $1 order by e.created_at`,
    [user.id],
  );
  return json({
    edges: rows.map((r) => {
      const s = SpecSchema.safeParse(r.spec);
      return { ...r, summary: s.success ? describe(s.data) : [] };
    }),
  });
});

const Body = z.object({
  name: z.string().trim().min(1, "name the edge").max(80),
  account_id: z.string().uuid("pick the MT5 account it trades on"),
  mode: z.enum(["off", "alerts", "auto"]).default("off"),
  spec: SpecSchema,
});

export const POST = authed(async (req, user) => {
  const b = Body.parse(await body(req));
  const d = await db();
  if (!(await one(d, `select 1 from accounts where id = $1 and user_id = $2`, [b.account_id, user.id]))) throw new HttpError(400, "Pick one of your accounts.");
  const e = await one<{ id: string }>(d, `insert into edges (user_id, account_id, name, mode, spec) values ($1, $2, $3, $4, $5::jsonb) returning id`, [user.id, b.account_id, b.name, b.mode, JSON.stringify(b.spec)]);
  await event(d, { user_id: user.id, account_id: b.account_id, edge_id: e!.id, message: `Saved edge "${b.name}" (${b.mode === "auto" ? "Auto" : b.mode === "alerts" ? "Ask me first" : "Off"})` });
  return json({ id: e!.id });
});
