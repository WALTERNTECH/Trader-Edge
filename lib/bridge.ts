import "server-only";
import { z } from "zod";
import { TFS, emptyBars, mergeBars, sessionName, type Tf } from "./market.ts";
import { event, one, type Q } from "./db.ts";
import { sha256 } from "./auth.ts";
import { feedNeeds, manage, runEdges, type AccountRow } from "./engine.ts";

// The MT5 terminal bridge. EdgePilotBridge.mq5 runs on one chart in the trader's own terminal and calls
// POST /api/bridge/sync every few seconds with the account, open positions, closed trades, results of
// earlier commands, quotes and any newly closed bars. The reply is plain lines the EA splits on "|":
//
//   OK|<server unix time>|<poll seconds>
//   SYMBOLS                                             send your symbol list
//   FEED|<symbol>|<M1..D1>|<bars>                       keep sending closed bars of this chart
//   OPEN|<id>|<symbol>|BUY|<P or L>|<risk % or lots>|<sl dist>|<tp dist or 0>|<expires unix>|<comment>
//   MODIFY|<id>|<ticket>|<sl or 0>|<tp or 0>
//   CLOSE|<id>|<ticket>|<volume or 0 for all>
//
// The terminal sizes the lots itself from the risk and the stop distance with its own tick values, so the
// size is right for every broker, and re-anchors the stop and target on the actual fill.

export const POLL_SEC = 3;
const num = z.number().finite();
const id = z.union([z.string().max(40), z.number()]).transform(String);

export const SyncBody = z.object({
  v: z.number().optional(),
  login: id.optional(),
  server: z.string().max(200).optional(),
  company: z.string().max(200).optional(),
  currency: z.string().max(10).optional(),
  balance: num.optional(),
  equity: num.optional(),
  margin: num.optional(),
  free_margin: num.optional(),
  leverage: num.optional(),
  gmt_offset: num.optional(),
  trade_allowed: z.boolean().optional(),
  symbols: z.array(z.string().max(64)).max(10_000).optional(),
  quotes: z.array(z.object({ symbol: z.string().max(64), bid: num, ask: num, point: num, digits: num, spread: num })).max(200).default([]),
  positions: z
    .array(
      z.object({
        ticket: id,
        symbol: z.string().max(64),
        side: z.enum(["buy", "sell"]),
        volume: num,
        open_time: num,
        open_price: num,
        sl: num.default(0),
        tp: num.default(0),
        price: num.default(0),
        profit: num.default(0),
        swap: num.default(0),
        magic: num.optional(),
        comment: z.string().max(64).optional(),
      }),
    )
    .max(1000)
    .default([]),
  deals: z
    .array(
      z.object({
        ticket: id,
        symbol: z.string().max(64),
        side: z.enum(["buy", "sell"]),
        volume: num,
        open_time: num.nullable().optional(),
        open_price: num.nullable().optional(),
        close_time: num,
        close_price: num,
        sl: num.optional(),
        profit: num,
        commission: num.default(0),
        swap: num.default(0),
        comment: z.string().max(64).optional(),
      }),
    )
    .max(1000)
    .default([]),
  results: z
    .array(
      z.object({
        id: z.string().max(40),
        ok: z.boolean(),
        ticket: id.optional(),
        price: num.optional(),
        volume: num.optional(),
        sl: num.optional(),
        tp: num.optional(),
        retcode: num.optional(),
        error: z.string().max(500).optional(),
      }),
    )
    .max(200)
    .default([]),
  bars: z
    .array(z.object({ symbol: z.string().max(64), tf: z.enum(TFS), rates: z.array(z.array(num).min(5).max(6)).max(3500) }))
    .max(60)
    .default([]),
});
export type SyncBody = z.infer<typeof SyncBody>;

const nz = (x: number | undefined | null) => (x == null || x === 0 ? null : x);
const money = (x: number, cur: string | null) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}${cur ? ` ${cur}` : ""}`;

export async function accountByToken(q: Q, token: string) {
  return one<AccountRow & { day_key: string | null }>(q, `select * from accounts where token_hash = $1`, [sha256(token)]);
}

type OrderRow = { id: string; op: string; symbol: string; side: string | null; edge_id: string | null; signal_id: string | null; ticket: string | null; volume: number | null; risk_mode: string; risk_value: number; sl_dist: number; tp_dist: number | null; sl: number | null; tp: number | null; expires_at: string; created_at: string; reason: string | null };

export async function sync(q: Q, acct: AccountRow & { day_key: string | null }, body: SyncBody, now = Date.now() / 1000): Promise<string> {
  const uid = acct.user_id;
  const first = acct.status !== "connected";

  // 1. Account state, and the broker day for the daily loss limit.
  const off = body.gmt_offset ?? acct.gmt_offset ?? 0;
  const dayKey = new Date((now + off) * 1000).toISOString().slice(0, 10);
  const newDay = acct.day_key !== dayKey;
  const quotes = { ...(acct.quotes ?? {}) };
  for (const x of body.quotes) quotes[x.symbol] = { bid: x.bid, ask: x.ask, point: x.point, digits: x.digits, spread: x.spread };
  const symbols = body.symbols?.length ? body.symbols : acct.symbols;
  const updated = await one<AccountRow & { day_key: string | null }>(
    q,
    `update accounts set status = 'connected', last_seen_at = now(),
       login = coalesce($2, login), server = coalesce($3, server), company = coalesce($4, company), currency = coalesce($5, currency),
       balance = coalesce($6, balance), equity = coalesce($7, equity), margin = coalesce($8, margin), free_margin = coalesce($9, free_margin),
       leverage = coalesce($10, leverage), gmt_offset = coalesce($11, gmt_offset), trade_allowed = coalesce($12, trade_allowed),
       symbols = $13, quotes = $14::jsonb,
       day_key = $15, day_start_equity = case when $16 then coalesce($7, equity) else day_start_equity end
     where id = $1 returning *`,
    [
      acct.id,
      body.login ?? null,
      body.server ?? null,
      body.company ?? null,
      body.currency ?? null,
      body.balance ?? null,
      body.equity ?? null,
      body.margin ?? null,
      body.free_margin ?? null,
      body.leverage != null ? Math.round(body.leverage) : null,
      body.gmt_offset != null ? Math.round(body.gmt_offset) : null,
      body.trade_allowed ?? null,
      symbols,
      JSON.stringify(quotes),
      dayKey,
      newDay,
    ],
  );
  const a = updated ?? acct;
  if (first) await event(q, { user_id: uid, account_id: acct.id, message: `Terminal connected: account ${body.login ?? "?"} on ${body.server ?? "?"} (${body.company ?? "broker"})` });

  // 2. Results of commands sent earlier.
  for (const r of body.results) {
    const o = await one<OrderRow>(q, `select * from orders where id::text = $1 and account_id = $2`, [r.id, acct.id]);
    if (!o || o.op == null) continue;
    if (!r.ok) {
      await q.query(`update orders set status = 'failed', error = $2, done_at = now() where id = $1`, [o.id, r.error || `retcode ${r.retcode ?? "?"}`]);
      if (o.signal_id) await q.query(`update signals set status = 'rejected', reason = $2 where id = $1`, [o.signal_id, r.error || `retcode ${r.retcode}`]);
      await event(q, { user_id: uid, account_id: acct.id, edge_id: o.edge_id, level: "error", message: `The terminal refused to ${o.op} ${o.symbol}: ${r.error || r.retcode}` });
      continue;
    }
    if (o.op === "open") {
      await q.query(`update orders set status = 'done', done_at = now(), ticket = $2, fill_price = $3, fill_volume = $4, fill_sl = $5 where id = $1`, [o.id, r.ticket ?? null, r.price ?? null, r.volume ?? null, nz(r.sl)]);
      if (o.signal_id) await q.query(`update signals set status = 'filled' where id = $1`, [o.signal_id]);
      if (r.ticket) await q.query(`update positions set edge_id = $3, order_id = $4, first_sl = coalesce(first_sl, $5) where account_id = $1 and ticket = $2`, [acct.id, r.ticket, o.edge_id, o.id, nz(r.sl)]);
      await event(q, { user_id: uid, account_id: acct.id, edge_id: o.edge_id, level: "trade", message: `${o.side === "buy" ? "Bought" : "Sold"} ${r.volume} ${o.symbol} at ${r.price}, stop ${r.sl}, target ${r.tp || "none"} (ticket ${r.ticket})` });
    } else {
      await q.query(`update orders set status = 'done', done_at = now() where id = $1`, [o.id]);
      await event(q, { user_id: uid, account_id: acct.id, edge_id: o.edge_id, message: `${o.op === "close" ? (o.volume ? "Part-closed" : "Closed") : "Moved the stop on"} ${o.symbol} ticket ${o.ticket}${o.reason ? ` — ${o.reason}` : ""}` });
    }
  }

  // 3. Closed trades into the journal (before positions are cleared, so their stop is still known).
  for (const d of body.deals) {
    const ord = await one<{ id: string; edge_id: string | null; signal_id: string | null; fill_sl: number | null }>(
      q,
      `select id, edge_id, signal_id, fill_sl from orders where account_id = $1 and op = 'open' and ticket = $2 order by created_at desc limit 1`,
      [acct.id, d.ticket],
    );
    const pos = await one<{ first_sl: number | null; edge_id: string | null }>(q, `select first_sl, edge_id from positions where account_id = $1 and ticket = $2`, [acct.id, d.ticket]);
    const sig = ord?.signal_id ? await one<{ checklist: unknown }>(q, `select checklist from signals where id = $1`, [ord.signal_id]) : null;
    const initSl = ord?.fill_sl ?? pos?.first_sl ?? nz(d.sl);
    const dir = d.side === "buy" ? 1 : -1;
    const openPx = d.open_price ?? null;
    const r = initSl && openPx && Math.abs(openPx - initSl) > 0 ? ((d.close_price - openPx) * dir) / Math.abs(openPx - initSl) : null;
    const net = d.profit + d.commission + d.swap;
    const openTime = d.open_time ? new Date(d.open_time * 1000) : null;
    const edgeId = ord?.edge_id ?? pos?.edge_id ?? null;
    const ins = await one<{ id: string }>(
      q,
      `insert into trades (user_id, account_id, edge_id, signal_id, order_id, ticket, symbol, side, volume, open_time, open_price, close_time, close_price, sl, profit, commission, swap, net, r_multiple, source, session, checklist)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22::jsonb)
       on conflict (account_id, ticket) do nothing returning id`,
      [
        uid,
        acct.id,
        edgeId,
        ord?.signal_id ?? null,
        ord?.id ?? null,
        d.ticket,
        d.symbol,
        d.side,
        d.volume,
        openTime,
        openPx,
        new Date(d.close_time * 1000),
        d.close_price,
        initSl,
        d.profit,
        d.commission,
        d.swap,
        +net.toFixed(2),
        r != null ? +r.toFixed(2) : null,
        edgeId ? "edge" : "manual",
        sessionName(d.open_time ?? d.close_time),
        sig?.checklist ? JSON.stringify(sig.checklist) : null,
      ],
    );
    if (ins)
      await event(q, {
        user_id: uid,
        account_id: acct.id,
        edge_id: edgeId,
        level: "trade",
        message: `Closed ${d.side} ${d.volume} ${d.symbol} at ${d.close_price}: ${money(net, a.currency)}${r != null ? ` (${r >= 0 ? "+" : ""}${r.toFixed(2)} R)` : ""}. Journaled.`,
      });
  }

  // 4. Open positions: the terminal is the source of truth.
  const tickets = body.positions.map((p) => p.ticket);
  await q.query(`delete from positions where account_id = $1 and not (ticket = any($2))`, [acct.id, tickets]);
  for (const p of body.positions) {
    const m = /^EP ([0-9a-f]{8})/.exec(p.comment ?? "");
    const ord = m ? await one<{ id: string; edge_id: string | null }>(q, `select id, edge_id from orders where account_id = $1 and op = 'open' and id::text like $2`, [acct.id, `${m[1]}%`]) : null;
    if (ord) await q.query(`update orders set ticket = coalesce(ticket, $2) where id = $1`, [ord.id, p.ticket]);
    await q.query(
      `insert into positions (account_id, ticket, symbol, side, volume, open_time, open_price, sl, tp, price, profit, swap, magic, comment, edge_id, order_id, first_sl, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $8, now())
       on conflict (account_id, ticket) do update set volume = excluded.volume, sl = excluded.sl, tp = excluded.tp, price = excluded.price,
         profit = excluded.profit, swap = excluded.swap, comment = excluded.comment,
         edge_id = coalesce(positions.edge_id, excluded.edge_id), order_id = coalesce(positions.order_id, excluded.order_id),
         first_sl = coalesce(positions.first_sl, excluded.first_sl), updated_at = now()`,
      [acct.id, p.ticket, p.symbol, p.side, p.volume, new Date(p.open_time * 1000), p.open_price, nz(p.sl), nz(p.tp), nz(p.price), p.profit, p.swap, p.magic ?? null, p.comment ?? null, ord?.edge_id ?? null, ord?.id ?? null],
    );
  }

  // 5. Newly closed bars.
  const fresh = new Set<string>();
  for (const b of body.bars) {
    const prev = await one<{ t: number[]; o: number[]; h: number[]; l: number[]; c: number[] }>(q, `select t, o, h, l, c from feeds where account_id = $1 and symbol = $2 and tf = $3`, [acct.id, b.symbol, b.tf]);
    const old = prev ? { t: prev.t.map(Number), o: prev.o, h: prev.h, l: prev.l, c: prev.c } : emptyBars();
    const add = emptyBars();
    for (const r of b.rates) {
      if (!(r[2] >= r[3])) continue;
      add.t.push(Math.round(r[0]));
      add.o.push(r[1]);
      add.h.push(r[2]);
      add.l.push(r[3]);
      add.c.push(r[4]);
    }
    if (!add.t.length) continue;
    const merged = mergeBars(old, add, 3000);
    const lastOld = old.t.at(-1) ?? 0;
    if ((merged.t.at(-1) ?? 0) > lastOld) fresh.add(`${b.symbol}|${b.tf}`);
    await q.query(
      `insert into feeds (account_id, symbol, tf, t, o, h, l, c, updated_at) values ($1, $2, $3, $4, $5, $6, $7, $8, now())
       on conflict (account_id, symbol, tf) do update set t = excluded.t, o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c, updated_at = now()`,
      [acct.id, b.symbol, b.tf, merged.t, merged.o, merged.h, merged.l, merged.c],
    );
  }

  // 6. Edges read the new bars; open trades get managed.
  await runEdges(q, a, fresh, now);
  await manage(q, a, now);

  // 7. Reply.
  await q.query(`update orders set status = 'expired' where account_id = $1 and status = 'queued' and expires_at <= now()`, [acct.id]);
  await q.query(`update signals set status = 'expired' where account_id = $1 and status in ('awaiting', 'queued') and expires_at <= now()`, [acct.id]);
  const lines = [`OK|${Math.floor(now)}|${POLL_SEC}`];
  if (!symbols?.length) lines.push("SYMBOLS");
  for (const f of await feedNeeds(q, acct.id)) lines.push(["FEED", f.symbol, f.tf, f.count].join("|"));
  const { rows: queued } = await q.query<OrderRow>(
    `update orders set status = 'sent', sent_at = now() where id in (
       select id from orders where account_id = $1 and status = 'queued' and expires_at > now() order by created_at limit 20)
     returning *`,
    [acct.id],
  );
  for (const o of queued.sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))) {
    if (o.op === "open")
      lines.push(
        ["OPEN", o.id, o.symbol, o.side === "buy" ? "BUY" : "SELL", o.risk_mode === "lots" ? "L" : "P", o.risk_value, o.sl_dist, o.tp_dist ?? 0, Math.floor(Date.parse(o.expires_at) / 1000), `EP ${o.id.slice(0, 8)}`].join("|"),
      );
    else if (o.op === "modify") lines.push(["MODIFY", o.id, o.ticket, o.sl ?? 0, o.tp ?? 0].join("|"));
    else lines.push(["CLOSE", o.id, o.ticket, o.volume ?? 0].join("|"));
  }
  return lines.join("\n") + "\n";
}

export const TF_LIST: readonly Tf[] = TFS;
