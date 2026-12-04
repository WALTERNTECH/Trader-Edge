import "server-only";
import { parseSpec, feedsFor, type Spec } from "./edge.ts";
import { evaluate, levels, type Feeds } from "./evaluate.ts";
import { atr } from "./indicators.ts";
import { TF_SEC, inSessions, local, type Bars, type Tf } from "./market.ts";
import { event, one, type Q } from "./db.ts";

// The live engine. Runs inside each terminal sync: when a new bar closes for an edge's symbol, it reads
// the edge's checklist on that bar; if every condition lines up inside the sessions it checks the limits
// and either queues the order (Auto) or asks the trader (Ask me first). It also manages open trades:
// break-even, partial profit, trailing stop and closing when the session ends.

export type AccountRow = {
  id: string;
  user_id: string;
  name: string;
  status: string;
  symbols: string[];
  quotes: Record<string, { bid: number; ask: number; point: number; digits: number; spread: number }>;
  trading_enabled: boolean;
  trade_allowed: boolean | null;
  daily_loss_pct: number | null;
  max_total_open: number | null;
  day_start_equity: number | null;
  equity: number | null;
  balance: number | null;
  currency: string | null;
  gmt_offset: number | null;
};
type EdgeRow = { id: string; user_id: string; name: string; mode: "off" | "alerts" | "auto"; spec: unknown };

export async function loadFeeds(q: Q, accountId: string, symbol: string, tfs: Tf[]): Promise<Feeds> {
  const { rows } = await q.query<{ tf: Tf; t: number[]; o: number[]; h: number[]; l: number[]; c: number[] }>(
    `select tf, t, o, h, l, c from feeds where account_id = $1 and symbol = $2 and tf = any($3)`,
    [accountId, symbol, tfs],
  );
  const out: Feeds = {};
  for (const r of rows) out[r.tf] = { t: r.t.map(Number), o: r.o, h: r.h, l: r.l, c: r.c };
  return out;
}

/** Feed lines for the terminal: every symbol × timeframe the account's edges read. */
export async function feedNeeds(q: Q, accountId: string): Promise<{ symbol: string; tf: Tf; count: number }[]> {
  const { rows } = await q.query<{ spec: unknown }>(`select spec from edges where account_id = $1`, [accountId]);
  const m = new Map<string, { symbol: string; tf: Tf; count: number }>();
  for (const r of rows) {
    let spec: Spec;
    try {
      spec = parseSpec(r.spec);
    } catch {
      continue;
    }
    for (const f of feedsFor(spec))
      for (const symbol of spec.symbols) {
        const k = `${symbol}|${f.tf}`;
        m.set(k, { symbol, tf: f.tf, count: Math.max(m.get(k)?.count ?? 0, f.count) });
      }
  }
  return [...m.values()];
}

const sideWord = (s: number) => (s === 1 ? "buy" : "sell");

/** Run every edge whose entry chart just printed a new bar. */
export async function runEdges(q: Q, acct: AccountRow, fresh: Set<string>, now: number) {
  if (!fresh.size) return;
  const { rows: edges } = await q.query<EdgeRow>(`select id, user_id, name, mode, spec from edges where account_id = $1`, [acct.id]);
  for (const e of edges) {
    let spec: Spec;
    try {
      spec = parseSpec(e.spec);
    } catch {
      continue;
    }
    for (const symbol of spec.symbols) {
      if (!fresh.has(`${symbol}|${spec.tf}`)) continue;
      const tfs = [...new Set(feedsFor(spec).map((f) => f.tf))];
      const feeds = await loadFeeds(q, acct.id, symbol, tfs);
      const ev = evaluate(spec, feeds);
      const i = ev.entry.t.length - 1;
      if (i < 1) continue;
      const list = ev.ready ? ev.checklist(i) : [];
      await q.query(
        `insert into edge_state (edge_id, symbol, bar_time, checklist, long_ok, short_ok, total, in_session, updated_at)
         values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, now())
         on conflict (edge_id, symbol) do update set bar_time = excluded.bar_time, checklist = excluded.checklist, long_ok = excluded.long_ok,
           short_ok = excluded.short_ok, total = excluded.total, in_session = excluded.in_session, updated_at = now()`,
        [
          e.id,
          symbol,
          ev.entry.t[i],
          JSON.stringify(ev.ready ? list : [{ label: `Waiting for ${ev.missing.join(", ")} bars from the terminal`, tf: spec.tf, long: false, short: false, detail: "", event: false }]),
          list.filter((x) => x.long).length,
          list.filter((x) => x.short).length,
          spec.conditions.length,
          Boolean(ev.session[i]),
        ],
      );
      if (!ev.ready || e.mode === "off") continue;
      const side = ev.fire(i);
      if (!side) continue;
      const sec = TF_SEC[spec.tf as Tf];
      const closeAt = ev.entry.t[i] + sec;
      if (now - closeAt > sec + 90) continue; // old bar (history arriving late): never trade the past
      await fire(q, acct, e, spec, symbol, side, ev.entry.t[i], list, levels(spec, ev, i, side, acct.quotes?.[symbol]?.point ?? null), ev.entry.c[i], now);
    }
  }
}

async function fire(
  q: Q,
  acct: AccountRow,
  e: EdgeRow,
  spec: Spec,
  symbol: string,
  side: 1 | -1,
  barTime: number,
  checklist: unknown[],
  lv: { sl: number; tp: number } | { error: string },
  ref: number,
  now: number,
) {
  const sec = TF_SEC[spec.tf as Tf];
  const block = "error" in lv ? lv.error : await blocker(q, acct, e, spec, symbol);
  const status = block ? "blocked" : e.mode === "alerts" ? "awaiting" : "queued";
  const expires = new Date((now + (e.mode === "alerts" ? Math.min(1800, Math.max(120, sec)) : Math.max(30, Math.min(120, sec / 2)))) * 1000);
  const sig = await one<{ id: string }>(
    q,
    `insert into signals (user_id, account_id, edge_id, symbol, tf, side, bar_time, status, reason, checklist, entry_ref, sl_dist, tp_dist, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14)
     on conflict (edge_id, symbol, bar_time, side) do nothing returning id`,
    [e.user_id, acct.id, e.id, symbol, spec.tf, side, barTime, status, block, JSON.stringify(checklist), ref, "error" in lv ? null : lv.sl, "error" in lv ? null : lv.tp, expires],
  );
  if (!sig) return; // already handled this bar
  const what = `${e.name}: ${sideWord(side)} ${symbol} — all ${spec.conditions.length} conditions lined up`;
  if (block) {
    await event(q, { user_id: e.user_id, account_id: acct.id, edge_id: e.id, level: "warn", message: `${what}, not taken: ${block}` });
    return;
  }
  if (e.mode === "alerts") {
    await event(q, { user_id: e.user_id, account_id: acct.id, edge_id: e.id, level: "info", message: `${what}. Waiting for you to take it or skip it.` });
    return;
  }
  await queueOpen(q, acct.id, e.user_id, e.id, sig.id, spec, symbol, side, lv as { sl: number; tp: number }, expires);
  await event(q, { user_id: e.user_id, account_id: acct.id, edge_id: e.id, level: "trade", message: `${what}. Sending the ${sideWord(side)} to the terminal.` });
}

export async function queueOpen(q: Q, accountId: string, userId: string, edgeId: string, signalId: string, spec: Spec, symbol: string, side: 1 | -1, lv: { sl: number; tp: number }, expires: Date) {
  await q.query(
    `insert into orders (user_id, account_id, edge_id, signal_id, op, symbol, side, risk_mode, risk_value, sl_dist, tp_dist, expires_at)
     values ($1, $2, $3, $4, 'open', $5, $6, $7, $8, $9, $10, $11)`,
    [userId, accountId, edgeId, signalId, symbol, side === 1 ? "buy" : "sell", spec.risk.mode, spec.risk.value, lv.sl, lv.tp, expires],
  );
  await q.query(`update signals set status = 'queued' where id = $1`, [signalId]);
}

/** Why a lined-up signal must not be taken right now, or null. */
export async function blocker(q: Q, acct: AccountRow, e: { id: string }, spec: Spec, symbol: string): Promise<string | null> {
  if (!acct.trading_enabled) return "Algo trading is switched off for this account in EdgePilot";
  if (acct.trade_allowed === false) return "AutoTrading (Algo Trading) is off in the MT5 terminal";
  const quote = acct.quotes?.[symbol];
  if (spec.limits.maxSpreadPoints && quote && quote.spread > spec.limits.maxSpreadPoints)
    return `spread ${quote.spread} points is wider than the ${spec.limits.maxSpreadPoints} allowed`;
  if (acct.daily_loss_pct && acct.day_start_equity && acct.equity != null && acct.equity <= acct.day_start_equity * (1 - acct.daily_loss_pct / 100))
    return `daily loss limit of ${acct.daily_loss_pct}% reached — no new trades until tomorrow`;
  const open = await one<{ n: number }>(
    q,
    `select (select count(*) from positions where account_id = $1 and edge_id = $2)
          + (select count(*) from orders where account_id = $1 and edge_id = $2 and op = 'open' and status in ('queued', 'sent')) as n`,
    [acct.id, e.id],
  );
  if ((open?.n ?? 0) >= spec.limits.maxOpen) return `${spec.limits.maxOpen} trade${spec.limits.maxOpen === 1 ? " is" : "s are"} already open on this edge`;
  if (acct.max_total_open) {
    const all = await one<{ n: number }>(q, `select count(*)::int as n from positions where account_id = $1`, [acct.id]);
    if ((all?.n ?? 0) >= acct.max_total_open) return `the account already has ${all?.n} open positions (limit ${acct.max_total_open})`;
  }
  const { rows } = await q.query<{ created_at: string }>(
    `select created_at from signals where edge_id = $1 and symbol = $2 and status in ('queued', 'filled', 'approved') and created_at > now() - interval '26 hours'`,
    [e.id, symbol],
  );
  const today = local(Date.now() / 1000, spec.sessions.tz).day;
  const n = rows.filter((r) => local(Date.parse(r.created_at) / 1000, spec.sessions.tz).day === today).length;
  if (n >= spec.limits.maxTradesPerDay) return `${n} trade${n === 1 ? "" : "s"} already taken on ${symbol} today (limit ${spec.limits.maxTradesPerDay})`;
  return null;
}

type PosRow = {
  ticket: string;
  symbol: string;
  side: string;
  volume: number;
  open_price: number;
  sl: number | null;
  tp: number | null;
  price: number | null;
  edge_id: string | null;
  first_sl: number | null;
  be_done: boolean;
  partial_done: boolean;
  spec: unknown;
  fill_sl: number | null;
};

/** Break-even, partials, trailing stops and session-end exits for trades an edge opened. */
export async function manage(q: Q, acct: AccountRow, now: number) {
  const { rows } = await q.query<PosRow>(
    `select p.ticket, p.symbol, p.side, p.volume, p.open_price, p.sl, p.tp, p.price, p.edge_id, p.first_sl, p.be_done, p.partial_done, e.spec,
            (select o.fill_sl from orders o where o.id = p.order_id) as fill_sl
       from positions p join edges e on e.id = p.edge_id
      where p.account_id = $1`,
    [acct.id],
  );
  if (!rows.length) return;
  const { rows: busy } = await q.query<{ ticket: string }>(
    `select distinct ticket from orders where account_id = $1 and op <> 'open' and status in ('queued', 'sent') and created_at > now() - interval '2 minutes'`,
    [acct.id],
  );
  const busySet = new Set(busy.map((b) => b.ticket));
  const atrCache = new Map<string, number>();
  for (const p of rows) {
    if (busySet.has(p.ticket) || p.price == null) continue;
    let spec: Spec;
    try {
      spec = parseSpec(p.spec);
    } catch {
      continue;
    }
    const m = spec.manage;
    const d = p.side === "buy" ? 1 : -1;
    const initSl = p.fill_sl ?? p.first_sl;
    const dist = initSl ? Math.abs(p.open_price - initSl) : 0;
    if (!(dist > 0)) continue;
    const r = ((p.price - p.open_price) * d) / dist;
    const point = acct.quotes?.[p.symbol]?.point ?? 0;
    const order = (op: "modify" | "close", fields: { sl?: number | null; tp?: number | null; volume?: number | null }, reason: string) =>
      q.query(
        `insert into orders (user_id, account_id, edge_id, op, symbol, side, ticket, sl, tp, volume, reason, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + interval '2 minutes')`,
        [acct.user_id, acct.id, p.edge_id, op, p.symbol, p.side, p.ticket, fields.sl ?? null, fields.tp ?? null, fields.volume ?? null, reason],
      );

    if (m.closeAtSessionEnd && !inSessions(now, spec.sessions)) {
      await order("close", {}, "session ended");
      continue;
    }
    if (m.partialAtR && !p.partial_done && r >= m.partialAtR) {
      await order("close", { volume: p.volume * (m.partialPct / 100) }, `took ${m.partialPct}% at ${m.partialAtR} R`);
      await q.query(`update positions set partial_done = true where account_id = $1 and ticket = $2`, [acct.id, p.ticket]);
      continue;
    }
    const better = (x: number) => (p.sl == null || p.sl === 0 ? true : d === 1 ? x > p.sl : x < p.sl);
    if (m.breakevenAtR && !p.be_done && r >= m.breakevenAtR) {
      const be = p.open_price + d * point * 2;
      await q.query(`update positions set be_done = true where account_id = $1 and ticket = $2`, [acct.id, p.ticket]);
      if (better(be)) {
        await order("modify", { sl: be, tp: p.tp }, `stop to break-even at ${m.breakevenAtR} R`);
        continue;
      }
    }
    if (m.trailAtr && r >= 1) {
      const key = `${p.symbol}|${spec.tf}`;
      let a = atrCache.get(key);
      if (a == null) {
        const f = (await loadFeeds(q, acct.id, p.symbol, [spec.tf as Tf]))[spec.tf as Tf] as Bars | undefined;
        a = f && f.c.length > 20 ? atr(f.h, f.l, f.c, 14).at(-1)! : NaN;
        atrCache.set(key, a);
      }
      if (Number.isFinite(a)) {
        const cand = p.price - d * m.trailAtr * a;
        const step = 0.2 * a;
        if (p.sl == null || p.sl === 0 || (d === 1 ? cand - p.sl >= step : p.sl - cand >= step)) await order("modify", { sl: cand, tp: p.tp }, `trailing ${m.trailAtr} × ATR`);
      }
    }
  }
}
