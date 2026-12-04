import type { Spec } from "./edge.ts";
import { levels, type Evaluation } from "./evaluate.ts";
import { local } from "./market.ts";

// History check: walks the bars the terminal has sent and plays every time the edge would have fired,
// with the same stop, target and management rules. Results are in R (multiples of the risk), so they
// hold for any account size. Spread, commission and slippage are not included.

export type ReplayTrade = {
  symbol: string;
  side: 1 | -1;
  time: number;
  entry: number;
  sl: number;
  tp: number | null;
  exitTime: number | null;
  exit: number | null;
  r: number;
  outcome: "target" | "stop" | "breakeven" | "trail" | "session end" | "open";
};

export type ReplayResult = {
  symbol: string;
  from: number | null;
  to: number | null;
  bars: number;
  trades: ReplayTrade[];
};

export function replay(spec: Spec, ev: Evaluation, symbol: string, point: number | null): ReplayResult {
  const { t, h, l, c } = ev.entry;
  const n = t.length;
  const trades: ReplayTrade[] = [];
  const open: { tr: ReplayTrade; stop: number; best: number; dist: number; part: number; banked: number; be: boolean }[] = [];
  const perDay = new Map<string, number>();
  const m = spec.manage;

  for (let i = 1; i < n; i++) {
    // Manage what is open, bar by bar.
    for (let k = open.length - 1; k >= 0; k--) {
      const p = open[k];
      const d = p.tr.side;
      if (p.tr.time >= t[i]) continue;
      let exit: number | null = null;
      let outcome: ReplayTrade["outcome"] = "stop";
      const hitStop = d === 1 ? l[i] <= p.stop : h[i] >= p.stop;
      const tpPx = p.tr.tp;
      const hitTp = tpPx != null && (d === 1 ? h[i] >= tpPx : l[i] <= tpPx);
      if (hitStop) {
        exit = p.stop;
        const r = ((p.stop - p.tr.entry) * d) / p.dist;
        outcome = Math.abs(r) < 0.02 ? "breakeven" : r > 0 ? "trail" : "stop";
      } else if (hitTp) {
        exit = tpPx!;
        outcome = "target";
      } else {
        const fav = d === 1 ? h[i] - p.tr.entry : p.tr.entry - l[i];
        p.best = Math.max(p.best, fav / p.dist);
        if (m.partialAtR && p.part === 0 && p.best >= m.partialAtR) {
          p.part = m.partialPct / 100;
          p.banked = p.part * m.partialAtR;
        }
        if (m.breakevenAtR && !p.be && p.best >= m.breakevenAtR) {
          p.be = true;
          p.stop = d === 1 ? Math.max(p.stop, p.tr.entry) : Math.min(p.stop, p.tr.entry);
        }
        if (m.trailAtr && p.best >= 1 && Number.isFinite(ev.atr[i])) {
          const cand = c[i] - d * m.trailAtr * ev.atr[i];
          p.stop = d === 1 ? Math.max(p.stop, cand) : Math.min(p.stop, cand);
        }
        if (m.closeAtSessionEnd && !ev.session[i]) {
          exit = c[i];
          outcome = "session end";
        }
      }
      if (exit != null) {
        const r = ((exit - p.tr.entry) * d) / p.dist;
        p.tr.exit = exit;
        p.tr.exitTime = t[i];
        p.tr.r = p.banked + (1 - p.part) * r;
        p.tr.outcome = outcome;
        open.splice(k, 1);
      }
    }

    const side = ev.fire(i);
    if (!side) continue;
    if (open.length >= spec.limits.maxOpen) continue;
    const day = local(t[i], spec.sessions.tz).day;
    if ((perDay.get(day) ?? 0) >= spec.limits.maxTradesPerDay) continue;
    const lv = levels(spec, ev, i, side, point);
    if ("error" in lv) continue;
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    const entry = c[i];
    const tr: ReplayTrade = {
      symbol,
      side,
      time: t[i],
      entry,
      sl: entry - side * lv.sl,
      tp: lv.tp > 0 ? entry + side * lv.tp : null,
      exitTime: null,
      exit: null,
      r: 0,
      outcome: "open",
    };
    trades.push(tr);
    open.push({ tr, stop: tr.sl, best: 0, dist: lv.sl, part: 0, banked: 0, be: false });
  }
  // Still open at the end of the data: mark to the last close.
  for (const p of open) p.tr.r = p.banked + (1 - p.part) * (((c[n - 1] - p.tr.entry) * p.tr.side) / p.dist);
  return { symbol, from: n ? t[0] : null, to: n ? t[n - 1] : null, bars: n, trades };
}

export function summarize(trades: ReplayTrade[]) {
  const done = trades.filter((x) => x.outcome !== "open").sort((a, b) => a.time - b.time);
  const wins = done.filter((x) => x.r > 0.02);
  const losses = done.filter((x) => x.r < -0.02);
  const gross = wins.reduce((s, x) => s + x.r, 0);
  const loss = -losses.reduce((s, x) => s + x.r, 0);
  let eq = 0;
  let peak = 0;
  let dd = 0;
  const curve = done.map((x) => {
    eq += x.r;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, peak - eq);
    return { t: x.exitTime ?? x.time, v: +eq.toFixed(2) };
  });
  return {
    trades: done.length,
    open: trades.length - done.length,
    wins: wins.length,
    losses: losses.length,
    winRate: done.length ? wins.length / done.length : 0,
    totalR: +eq.toFixed(2),
    avgR: done.length ? eq / done.length : 0,
    profitFactor: loss > 0 ? gross / loss : wins.length ? null : 0,
    maxDrawdownR: +dd.toFixed(2),
    curve,
  };
}
