import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { parseSpec } from "@/lib/edge";
import { blocker, queueOpen, type AccountRow } from "@/lib/engine";

const Body = z.object({ action: z.enum(["take", "skip"]) });

// "Ask me first" edges: the trader takes or skips a lined-up signal.
export const POST = authed(async (req, user, p) => {
  const b = Body.parse(await body(req));
  const d = await db();
  const s = await one<{ id: string; status: string; expires_at: string; edge_id: string; account_id: string; symbol: string; side: 1 | -1; sl_dist: number; tp_dist: number }>(
    d,
    `select id, status, expires_at, edge_id, account_id, symbol, side, sl_dist, tp_dist from signals where id = $1 and user_id = $2`,
    [p.id, user.id],
  );
  if (!s) throw new HttpError(404, "Signal not found.");
  if (s.status !== "awaiting") throw new HttpError(409, `This signal is already ${s.status}.`);
  if (b.action === "skip") {
    await d.query(`update signals set status = 'skipped', reason = 'skipped by you' where id = $1`, [s.id]);
    return json({ ok: true });
  }
  if (Date.parse(s.expires_at) < Date.now()) {
    await d.query(`update signals set status = 'expired' where id = $1`, [s.id]);
    throw new HttpError(409, "Too late — the setup has passed. It was not taken.");
  }
  const e = await one<{ id: string; name: string; spec: unknown }>(d, `select id, name, spec from edges where id = $1`, [s.edge_id]);
  const acct = await one<AccountRow>(d, `select * from accounts where id = $1`, [s.account_id]);
  if (!e || !acct) throw new HttpError(404, "Edge or account not found.");
  const spec = parseSpec(e.spec);
  const why = await blocker(d, acct, e, spec, s.symbol);
  if (why) {
    await d.query(`update signals set status = 'blocked', reason = $2 where id = $1`, [s.id, why]);
    throw new HttpError(409, `Not taken: ${why}`);
  }
  await d.query(`update signals set status = 'approved' where id = $1`, [s.id]);
  await queueOpen(d, acct.id, user.id, e.id, s.id, spec, s.symbol, s.side, { sl: s.sl_dist, tp: s.tp_dist }, new Date(Date.now() + 90_000));
  await event(d, { user_id: user.id, account_id: acct.id, edge_id: e.id, level: "trade", message: `You took the ${s.side === 1 ? "buy" : "sell"} on ${s.symbol} from "${e.name}". Sending it to the terminal.` });
  return json({ ok: true });
});
