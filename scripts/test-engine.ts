// Sanity checks for the condition engine and the history check on synthetic prices.
import assert from "node:assert/strict";
import { parseSpec, feedsFor } from "../lib/edge.ts";
import { evaluate, levels } from "../lib/evaluate.ts";
import { replay, summarize } from "../lib/replay.ts";
import { analyse } from "../lib/stats.ts";
import { inSessions, type Bars, type Tf, TF_SEC } from "../lib/market.ts";

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function walk(tf: Tf, n: number, end: number, start = 2000, drift = 0): Bars {
  const s = TF_SEC[tf];
  const b: Bars = { t: [], o: [], h: [], l: [], c: [] };
  let p = start;
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o + (rnd() - 0.5 + drift) * Math.sqrt(s / 60) * 0.8;
    const h = Math.max(o, c) + rnd() * 0.6 * Math.sqrt(s / 60);
    const l = Math.min(o, c) - rnd() * 0.6 * Math.sqrt(s / 60);
    b.t.push(end - (n - i) * s);
    b.o.push(o); b.h.push(h); b.l.push(l); b.c.push(c);
    p = c;
  }
  return b;
}
const end = Math.floor(Date.UTC(2026, 10, 20, 12, 0) / 1000);

// 1. Sessions, including one that runs past midnight.
const sess = { tz: "UTC", windows: [{ start: "22:00", end: "02:00" }], days: [1, 2, 3, 4, 5] };
assert.equal(inSessions(Date.UTC(2026, 10, 16, 23, 0) / 1000, sess), true, "Mon 23:00 in");
assert.equal(inSessions(Date.UTC(2026, 10, 17, 1, 0) / 1000, sess), true, "Tue 01:00 in (Mon window)");
assert.equal(inSessions(Date.UTC(2026, 10, 16, 3, 0) / 1000, sess), false, "Mon 03:00 out");
assert.equal(inSessions(Date.UTC(2026, 10, 16, 1, 0) / 1000, sess), false, "Mon 01:00 belongs to Sunday's window");

// 2. A multi-timeframe edge evaluates, fires only on fresh alignment, and replays.
const spec = parseSpec({
  symbols: ["XAUUSD"],
  tf: "M15",
  direction: "both",
  sessions: { tz: "Europe/London", windows: [{ start: "07:00", end: "20:00" }], days: [1, 2, 3, 4, 5] },
  conditions: [
    { type: "ema_trend", tf: "H4", period: 50 },
    { type: "rsi", period: 14, mode: "momentum", level: 50 },
    { type: "ema_stack", tf: "H1", fast: 20, slow: 50 },
  ],
  risk: { mode: "percent", value: 1 },
  stop: { kind: "atr", value: 1.5 },
  target: { kind: "r", value: 2 },
  manage: { breakevenAtR: 1 },
});
const tfs = feedsFor(spec).map((f) => f.tf).sort();
assert.deepEqual(tfs, ["H1", "H4", "M15"]);
const feeds = { M15: walk("M15", 3000, end, 2000, 0.03), H1: walk("H1", 800, end, 2000, 0.03), H4: walk("H4", 400, end, 2000, 0.03) };
const ev = evaluate(spec, feeds);
assert.equal(ev.ready, true);
let fires = 0;
for (let i = 1; i < ev.entry.t.length; i++) {
  const f = ev.fire(i);
  if (!f) continue;
  fires++;
  assert.ok(ev.session[i], "fires only in session");
  const side = f === 1 ? ev.long : ev.short;
  assert.ok(side[i] && !(side[i - 1] && ev.session[i - 1]), "fires only on fresh alignment");
  const lv = levels(spec, ev, i, f, 0.01);
  assert.ok(!("error" in lv) && lv.sl > 0 && Math.abs(lv.tp - 2 * lv.sl) < 1e-9, "2R target");
}
assert.ok(fires > 0, "the edge fired at least once");
const ck = ev.checklist(ev.entry.t.length - 1);
assert.equal(ck.length, 3);
const rp = replay(spec, ev, "XAUUSD", 0.01);
const sm = summarize(rp.trades);
assert.ok(rp.trades.length > 0 && rp.trades.length <= fires);
for (const t of rp.trades.filter((x) => x.outcome === "stop")) assert.ok(Math.abs(t.r + 1) < 1e-6, "a stopped trade loses exactly 1R");
for (const t of rp.trades.filter((x) => x.outcome === "target")) assert.ok(Math.abs(t.r - 2) < 1e-6 || t.r < 2, "target at 2R");
console.log(`fires ${fires}, replayed ${sm.trades} closed (+${sm.open} open), win ${(sm.winRate * 100).toFixed(0)}%, total ${sm.totalR} R, maxDD ${sm.maxDrawdownR} R`);

// 3. Missing higher-timeframe bars: not ready, never fires.
const ev2 = evaluate(spec, { M15: feeds.M15 });
assert.equal(ev2.ready, false);
assert.deepEqual(ev2.missing.sort(), ["H1", "H4"]);

// 4. Session range breakout and yesterday's sweep run without throwing and stay one-per-day.
const spec2 = parseSpec({
  symbols: ["EURUSD"], tf: "M15", sessions: { tz: "UTC", windows: [{ start: "07:00", end: "12:00" }], days: [1, 2, 3, 4, 5] },
  conditions: [{ type: "session_range", start: "00:00", end: "07:00", mode: "break" }, { type: "prev_day", mode: "bias" }],
  risk: { mode: "lots", value: 0.1 }, stop: { kind: "candle", value: 1, buffer: 5 }, target: { kind: "none", value: 0 },
});
const d1 = walk("D1", 300, Math.floor(end / 86400) * 86400, 1.08, 0);
const ev3 = evaluate(spec2, { M15: walk("M15", 3000, end, 1.08), D1: d1 });
assert.equal(ev3.ready, true);
const perDay = new Map<string, number>();
for (let i = 1; i < ev3.entry.t.length; i++) if (ev3.fire(i)) { const k = new Date(ev3.entry.t[i] * 1000).toISOString().slice(0, 10) + ev3.fire(i); perDay.set(k, (perDay.get(k) ?? 0) + 1); }
for (const [, n] of perDay) assert.ok(n <= 1, "one range break per side per day");
console.log(`range-break fires on ${perDay.size} day-sides`);

// 5. Every condition type evaluates on real-looking data.
const all = ["ema_trend","ema_stack","ema_cross","rsi","macd","adx","breakout","prev_day","session_range","candle","bollinger","stoch","structure","fvg","volatility"];
import { CATALOG } from "../lib/edge.ts";
for (const c of CATALOG) {
  const sp = parseSpec({ ...spec2, conditions: [c.make()] , tf: "M15" });
  const e = evaluate(sp, { M15: feeds.M15, H4: feeds.H4, H1: feeds.H1, D1: d1 });
  assert.equal(e.ready, true, c.type);
  let n = 0;
  for (let i = 0; i < e.entry.t.length; i++) n += e.long[i] + e.short[i];
  e.checklist(e.entry.t.length - 1);
  console.log(`  ${c.type.padEnd(14)} true on ${n} bar-sides`);
}
assert.equal(CATALOG.length, all.length);

// 6. Period analysis.
const st = analyse(
  [
    { net: 100, r_multiple: 2, open_time: "2026-11-16T08:00:00Z", close_time: "2026-11-16T10:00:00Z", symbol: "XAUUSD", side: "buy", edge_name: "A", session: "London", source: "edge", followed_plan: true },
    { net: -50, r_multiple: -1, open_time: "2026-11-16T14:00:00Z", close_time: "2026-11-16T15:00:00Z", symbol: "XAUUSD", side: "sell", edge_name: "A", session: "London/NY overlap", source: "edge", followed_plan: false },
    { net: -50, r_multiple: -1, open_time: "2026-11-17T14:00:00Z", close_time: "2026-11-17T15:00:00Z", symbol: "EURUSD", side: "buy", edge_name: null, session: "New York", source: "manual", followed_plan: null },
  ],
  "UTC",
  10000,
);
assert.equal(st.net, 0);
assert.equal(st.profitFactor, 1);
assert.equal(st.maxDrawdown, 100);
assert.equal(st.worstStreak, 2);
assert.equal(st.tradingDays, 2);
assert.equal(st.planRate, 0.5);
console.log("all engine checks passed");
