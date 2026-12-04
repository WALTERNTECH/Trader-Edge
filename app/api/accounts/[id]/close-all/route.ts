import { authed, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";

export const POST = authed(async (_req, user, p) => {
  const d = await db();
  const a = await one<{ name: string }>(d, `select name from accounts where id = $1 and user_id = $2`, [p.id, user.id]);
  if (!a) throw new HttpError(404, "Account not found.");
  const { rows } = await d.query<{ ticket: string; symbol: string; side: string; edge_id: string | null }>(`select ticket, symbol, side, edge_id from positions where account_id = $1`, [p.id]);
  for (const r of rows)
    await d.query(
      `insert into orders (user_id, account_id, edge_id, op, symbol, side, ticket, volume, reason, expires_at) values ($1, $2, $3, 'close', $4, $5, $6, 0, 'closed from EdgePilot', now() + interval '2 minutes')`,
      [user.id, p.id, r.edge_id, r.symbol, r.side, r.ticket],
    );
  await event(d, { user_id: user.id, account_id: p.id, level: "warn", message: `Close all: sending ${rows.length} close order${rows.length === 1 ? "" : "s"} to ${a.name}` });
  return json({ count: rows.length });
});
