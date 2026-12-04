import { authed, json } from "@/lib/api";
import { db } from "@/lib/db";
import { local } from "@/lib/market";

// Everything the shell and the Overview screen show, in one call the page repeats every few seconds.
export const GET = authed(async (_req, user) => {
  const d = await db();
  const [accounts, positions, awaiting, board, events, recent, edges] = await Promise.all([
    d.query(
      `select id, name, status, last_seen_at, login, server, company, currency, balance, equity, free_margin, leverage, trade_allowed, trading_enabled,
              daily_loss_pct, day_start_equity, (last_seen_at > now() - interval '30 seconds') as online
         from accounts where user_id = $1 order by created_at`,
      [user.id],
    ),
    d.query(
      `select p.account_id, p.ticket, p.symbol, p.side, p.volume, p.open_time, p.open_price, p.sl, p.tp, p.price, p.profit, p.swap, p.first_sl, e.name as edge_name, a.name as account_name, a.currency
         from positions p join accounts a on a.id = p.account_id left join edges e on e.id = p.edge_id where a.user_id = $1 order by p.open_time desc`,
      [user.id],
    ),
    d.query(
      `select s.id, s.symbol, s.side, s.tf, s.checklist, s.created_at, s.expires_at, s.entry_ref, s.sl_dist, s.tp_dist, e.name as edge_name, a.name as account_name
         from signals s join edges e on e.id = s.edge_id join accounts a on a.id = s.account_id
        where s.user_id = $1 and s.status = 'awaiting' and s.expires_at > now() order by s.created_at desc`,
      [user.id],
    ),
    d.query(
      `select st.edge_id, st.symbol, st.bar_time, st.checklist, st.long_ok, st.short_ok, st.total, st.in_session, st.updated_at, e.name as edge_name, e.mode, e.spec->>'tf' as tf
         from edge_state st join edges e on e.id = st.edge_id where e.user_id = $1 order by e.created_at, st.symbol`,
      [user.id],
    ),
    d.query(
      `select ev.id, ev.level, ev.message, ev.created_at from events ev where ev.user_id = $1 order by ev.id desc limit 12`,
      [user.id],
    ),
    d.query<{ net: number; r_multiple: number | null; close_time: string }>(
      `select net, r_multiple, close_time from trades where user_id = $1 and close_time > now() - interval '8 days'`,
      [user.id],
    ),
    d.query(`select id, name, mode from edges where user_id = $1 order by created_at`, [user.id]),
  ]);
  const today = local(Date.now() / 1000, user.tz);
  const weekStart = Date.now() / 1000 - ((today.weekday - 1) * 1440 + today.minutes) * 60;
  const sum = (rows: typeof recent.rows) => ({
    trades: rows.length,
    wins: rows.filter((r) => r.net > 0).length,
    net: +rows.reduce((s, r) => s + r.net, 0).toFixed(2),
    r: +rows.reduce((s, r) => s + (r.r_multiple ?? 0), 0).toFixed(2),
  });
  const ts = (r: { close_time: string }) => Date.parse(r.close_time) / 1000;
  return json({
    now: new Date().toISOString(),
    user,
    accounts: accounts.rows,
    positions: positions.rows,
    awaiting: awaiting.rows,
    board: board.rows,
    events: events.rows,
    edges: edges.rows,
    today: sum(recent.rows.filter((r) => local(ts(r), user.tz).day === today.day)),
    week: sum(recent.rows.filter((r) => ts(r) >= weekStart)),
  });
});
