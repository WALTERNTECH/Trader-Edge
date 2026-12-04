import { SESSION_ORDER, local } from "./market.ts";

// Analysis of a trading period from the journal: performance, risk, and where the money comes from.

export type StatTrade = {
  net: number;
  r_multiple: number | null;
  open_time: string | null;
  close_time: string;
  symbol: string;
  side: string;
  edge_name: string | null;
  session: string | null;
  source: string;
  followed_plan: boolean | null;
};

export type Group = { key: string; trades: number; wins: number; net: number; r: number; winRate: number };

function group(trades: StatTrade[], keyOf: (t: StatTrade) => string, order?: string[]): Group[] {
  const m = new Map<string, Group>();
  for (const t of trades) {
    const k = keyOf(t);
    const g = m.get(k) ?? { key: k, trades: 0, wins: 0, net: 0, r: 0, winRate: 0 };
    g.trades++;
    if (t.net > 0) g.wins++;
    g.net += t.net;
    g.r += t.r_multiple ?? 0;
    m.set(k, g);
  }
  const out = [...m.values()].map((g) => ({ ...g, net: +g.net.toFixed(2), r: +g.r.toFixed(2), winRate: g.trades ? g.wins / g.trades : 0 }));
  if (order) return out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  return out.sort((a, b) => b.net - a.net);
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function analyse(raw: StatTrade[], tz: string, startBalance: number | null) {
  const trades = [...raw].sort((a, b) => Date.parse(a.close_time) - Date.parse(b.close_time));
  const n = trades.length;
  const wins = trades.filter((t) => t.net > 0);
  const losses = trades.filter((t) => t.net < 0);
  const grossWin = wins.reduce((s, t) => s + t.net, 0);
  const grossLoss = -losses.reduce((s, t) => s + t.net, 0);
  const net = grossWin - grossLoss;
  const withR = trades.filter((t) => t.r_multiple != null);
  const totalR = withR.reduce((s, t) => s + (t.r_multiple ?? 0), 0);

  // Equity curve and drawdown on closed trades.
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  let maxDdPct: number | null = null;
  const curve: { t: string; v: number }[] = [];
  for (const t of trades) {
    eq += t.net;
    peak = Math.max(peak, eq);
    const dd = peak - eq;
    if (dd > maxDd) {
      maxDd = dd;
      if (startBalance && startBalance > 0) maxDdPct = (dd / (startBalance + peak)) * 100;
    }
    curve.push({ t: t.close_time, v: +eq.toFixed(2) });
  }

  // Streaks.
  let bestStreak = 0;
  let worstStreak = 0;
  let run = 0;
  for (const t of trades) {
    if (t.net > 0) run = run > 0 ? run + 1 : 1;
    else if (t.net < 0) run = run < 0 ? run - 1 : -1;
    else run = 0;
    bestStreak = Math.max(bestStreak, run);
    worstStreak = Math.min(worstStreak, run);
  }

  // Calendar of daily P&L in the trader's time zone.
  const days = new Map<string, { day: string; net: number; trades: number }>();
  for (const t of trades) {
    const d = local(Date.parse(t.close_time) / 1000, tz).day;
    const x = days.get(d) ?? { day: d, net: 0, trades: 0 };
    x.net += t.net;
    x.trades++;
    days.set(d, x);
  }
  const daily = [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ ...d, net: +d.net.toFixed(2) }));
  const greenDays = daily.filter((d) => d.net > 0).length;

  const hold = trades.filter((t) => t.open_time).map((t) => (Date.parse(t.close_time) - Date.parse(t.open_time!)) / 60000);
  const rBuckets = [-3, -2, -1, 0, 1, 2, 3, 4];
  const rDist = rBuckets.map((b, i) => ({
    key: i === 0 ? "≤ −2R" : i === rBuckets.length - 1 ? "≥ 4R" : `${b}R to ${b + 1}R`,
    count: withR.filter((t) => {
      const r = t.r_multiple!;
      if (i === 0) return r < -2;
      if (i === rBuckets.length - 1) return r >= 4;
      return r >= b && r < b + 1;
    }).length,
  })).filter((_, i) => i > 0 || withR.some((t) => t.r_multiple! < -2));

  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    breakeven: n - wins.length - losses.length,
    winRate: n ? wins.length / n : 0,
    net: +net.toFixed(2),
    grossWin: +grossWin.toFixed(2),
    grossLoss: +grossLoss.toFixed(2),
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : wins.length ? null : 0,
    avgWin: wins.length ? grossWin / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    expectancy: n ? net / n : 0,
    totalR: +totalR.toFixed(2),
    avgR: withR.length ? totalR / withR.length : null,
    best: n ? Math.max(...trades.map((t) => t.net)) : 0,
    worst: n ? Math.min(...trades.map((t) => t.net)) : 0,
    maxDrawdown: +maxDd.toFixed(2),
    maxDrawdownPct: maxDdPct,
    bestStreak,
    worstStreak: -worstStreak,
    avgHoldMin: hold.length ? hold.reduce((s, x) => s + x, 0) / hold.length : null,
    greenDays,
    tradingDays: daily.length,
    planRate: (() => {
      const marked = trades.filter((t) => t.followed_plan != null);
      return marked.length ? marked.filter((t) => t.followed_plan).length / marked.length : null;
    })(),
    curve,
    daily,
    rDist,
    bySymbol: group(trades, (t) => t.symbol),
    byEdge: group(trades, (t) => t.edge_name ?? "Manual trades"),
    bySession: group(trades, (t) => t.session ?? "Off-session", SESSION_ORDER),
    byWeekday: group(trades, (t) => DAYS[local(Date.parse(t.open_time ?? t.close_time) / 1000, tz).weekday - 1], DAYS),
    byHour: group(
      trades,
      (t) => String(Math.floor(local(Date.parse(t.open_time ?? t.close_time) / 1000, tz).minutes / 60)).padStart(2, "0") + ":00",
      Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0") + ":00"),
    ),
    bySide: group(trades, (t) => (t.side === "buy" ? "Buys" : "Sells"), ["Buys", "Sells"]),
    bySource: group(trades, (t) => (t.source === "edge" ? "Taken by EdgePilot" : "Placed by hand"), ["Taken by EdgePilot", "Placed by hand"]),
  };
}
export type Analysis = ReturnType<typeof analyse>;
