import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";

const Body = z.object({ account_id: z.string().uuid(), ticket: z.string().max(40) });

export const POST = authed(async (req, user) => {
  const b = Body.parse(await body(req));
  const d = await db();
  const p = await one<{ symbol: string; side: string; edge_id: string | null }>(
    d,
    `select p.symbol, p.side, p.edge_id from positions p join accounts a on a.id = p.account_id where p.account_id = $1 and p.ticket = $2 and a.user_id = $3`,
    [b.account_id, b.ticket, user.id],
  );
  if (!p) throw new HttpError(404, "That position is no longer open.");
  await d.query(
    `insert into orders (user_id, account_id, edge_id, op, symbol, side, ticket, volume, reason, expires_at) values ($1, $2, $3, 'close', $4, $5, $6, 0, 'closed from EdgePilot', now() + interval '2 minutes')`,
    [user.id, b.account_id, p.edge_id, p.symbol, p.side, b.ticket],
  );
  await event(d, { user_id: user.id, account_id: b.account_id, edge_id: p.edge_id, message: `Close requested for ${p.symbol} ticket ${b.ticket}` });
  return json({ ok: true });
});
