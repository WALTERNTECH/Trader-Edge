import { EVENT_TYPES, condTf, label, type Condition, type Spec } from "./edge.ts";
import { adx, atr, ema, highest, lowest, macd, priorHigh, priorLow, rsi, sma, stdev, stoch } from "./indicators.ts";
import { TF_SEC, hhmm, inSessions, local, type Bars, type Tf } from "./market.ts";

// Reads an edge against price history. Every condition says, for every bar, whether it allows a buy
// and whether it allows a sell. The edge fires on the closed bar where ALL of them first agree on a
// side inside the trading sessions. The live engine looks at the newest bar; the history check walks
// all of them. Same code, same answer.

export type Feeds = Partial<Record<Tf, Bars>>;
export type CheckItem = { label: string; tf: Tf; long: boolean; short: boolean; detail: string; event: boolean };
type Res = { long: Uint8Array; short: Uint8Array; detail: (j: number) => string };

export type Evaluation = {
  ready: boolean;
  missing: Tf[];
  entry: Bars;
  atr: number[];
  long: Uint8Array;
  short: Uint8Array;
  session: Uint8Array;
  checklist: (i: number) => CheckItem[];
  /** 1 buy, -1 sell, 0 nothing, on closed bar i. */
  fire: (i: number) => 1 | -1 | 0;
};

const px = (x: number) => (Number.isFinite(x) ? (Math.abs(x) >= 1000 ? x.toFixed(1) : Math.abs(x) >= 10 ? x.toFixed(2) : x.toPrecision(5)) : "–");
const n1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");

function res(n: number): Res & { L: Uint8Array; S: Uint8Array } {
  const L = new Uint8Array(n);
  const S = new Uint8Array(n);
  return { L, S, long: L, short: S, detail: () => "" };
}

/** Index of the last bar of `b` that has closed by the time entry bar i closes. */
function mapIndex(entry: Bars, entrySec: number, b: Bars, sec: number): Int32Array {
  const out = new Int32Array(entry.t.length).fill(-1);
  let j = -1;
  for (let i = 0; i < entry.t.length; i++) {
    const ce = entry.t[i] + entrySec;
    while (j + 1 < b.t.length && b.t[j + 1] + sec <= ce) j++;
    out[i] = j;
  }
  return out;
}

function onOwn(c: Condition, b: Bars): Res {
  const { o, h, l, c: cl } = b;
  const n = cl.length;
  const r = res(n);
  switch (c.type) {
    case "ema_trend": {
      const e = ema(cl, c.period);
      for (let j = 0; j < n; j++) {
        r.L[j] = +(cl[j] > e[j]);
        r.S[j] = +(cl[j] < e[j]);
      }
      r.detail = (j) => `close ${px(cl[j])} · EMA ${px(e[j])}`;
      break;
    }
    case "ema_stack":
    case "ema_cross": {
      const f = ema(cl, c.fast);
      const s = ema(cl, c.slow);
      for (let j = 1; j < n; j++) {
        if (c.type === "ema_stack") {
          r.L[j] = +(f[j] > s[j]);
          r.S[j] = +(f[j] < s[j]);
        } else {
          r.L[j] = +(f[j] > s[j] && f[j - 1] <= s[j - 1]);
          r.S[j] = +(f[j] < s[j] && f[j - 1] >= s[j - 1]);
        }
      }
      r.detail = (j) => `EMA ${c.fast} ${px(f[j])} · EMA ${c.slow} ${px(s[j])}`;
      break;
    }
    case "rsi": {
      const v = rsi(cl, c.period);
      const lo = 100 - c.level;
      for (let j = 1; j < n; j++) {
        if (c.mode === "momentum") {
          r.L[j] = +(v[j] > c.level);
          r.S[j] = +(v[j] < lo);
        } else if (c.mode === "reversal") {
          r.L[j] = +(v[j - 1] < c.level && v[j] >= c.level);
          r.S[j] = +(v[j - 1] > lo && v[j] <= lo);
        } else {
          r.L[j] = +(v[j] < c.level);
          r.S[j] = +(v[j] > lo);
        }
      }
      r.detail = (j) => `RSI ${n1(v[j])}`;
      break;
    }
    case "macd": {
      const m = macd(cl, c.fast, c.slow, c.signal);
      for (let j = 1; j < n; j++) {
        if (c.mode === "above") {
          r.L[j] = +(m.line[j] > m.sig[j]);
          r.S[j] = +(m.line[j] < m.sig[j]);
        } else {
          r.L[j] = +(m.line[j] > m.sig[j] && m.line[j - 1] <= m.sig[j - 1]);
          r.S[j] = +(m.line[j] < m.sig[j] && m.line[j - 1] >= m.sig[j - 1]);
        }
      }
      r.detail = (j) => `MACD ${m.line[j].toPrecision(3)} · signal ${m.sig[j].toPrecision(3)}`;
      break;
    }
    case "adx": {
      const a = adx(h, l, cl, c.period);
      for (let j = 0; j < n; j++) {
        const ok = a.adx[j] >= c.min;
        r.L[j] = +(ok && (!c.di || a.pdi[j] > a.ndi[j]));
        r.S[j] = +(ok && (!c.di || a.ndi[j] > a.pdi[j]));
      }
      r.detail = (j) => `ADX ${n1(a.adx[j])} · +DI ${n1(a.pdi[j])} · −DI ${n1(a.ndi[j])}`;
      break;
    }
    case "breakout": {
      const hi = priorHigh(h, c.period);
      const lo = priorLow(l, c.period);
      for (let j = 1; j < n; j++) {
        r.L[j] = +(cl[j] > hi[j] && !(cl[j - 1] > hi[j - 1]));
        r.S[j] = +(cl[j] < lo[j] && !(cl[j - 1] < lo[j - 1]));
      }
      r.detail = (j) => `close ${px(cl[j])} · high ${px(hi[j])} · low ${px(lo[j])}`;
      break;
    }
    case "candle": {
      for (let j = 2; j < n; j++) {
        const body = Math.abs(cl[j] - o[j]);
        const range = h[j] - l[j];
        if (range <= 0) continue;
        if (c.pattern === "engulfing") {
          const pb = Math.abs(cl[j - 1] - o[j - 1]);
          r.L[j] = +(cl[j] > o[j] && cl[j - 1] < o[j - 1] && cl[j] >= o[j - 1] && o[j] <= cl[j - 1] && body > pb);
          r.S[j] = +(cl[j] < o[j] && cl[j - 1] > o[j - 1] && cl[j] <= o[j - 1] && o[j] >= cl[j - 1] && body > pb);
        } else if (c.pattern === "pin_bar") {
          const lower = Math.min(o[j], cl[j]) - l[j];
          const upper = h[j] - Math.max(o[j], cl[j]);
          r.L[j] = +(lower >= 2 * body && lower >= 0.6 * range && cl[j] >= l[j] + range * 0.6);
          r.S[j] = +(upper >= 2 * body && upper >= 0.6 * range && cl[j] <= h[j] - range * 0.6);
        } else if (c.pattern === "inside_break") {
          const inside = h[j - 1] < h[j - 2] && l[j - 1] > l[j - 2];
          r.L[j] = +(inside && cl[j] > h[j - 2]);
          r.S[j] = +(inside && cl[j] < l[j - 2]);
        } else {
          r.L[j] = +(cl[j] > o[j] && body >= 0.7 * range && cl[j] >= h[j] - range * 0.15);
          r.S[j] = +(cl[j] < o[j] && body >= 0.7 * range && cl[j] <= l[j] + range * 0.15);
        }
      }
      r.detail = (j) => `O ${px(o[j])} H ${px(h[j])} L ${px(l[j])} C ${px(cl[j])}`;
      break;
    }
    case "bollinger": {
      const mid = sma(cl, c.period);
      const sd = stdev(cl, c.period);
      const up = mid.map((m, j) => m + c.mult * sd[j]);
      const dn = mid.map((m, j) => m - c.mult * sd[j]);
      for (let j = 1; j < n; j++) {
        if (c.mode === "break") {
          r.L[j] = +(cl[j] > up[j] && cl[j - 1] <= up[j - 1]);
          r.S[j] = +(cl[j] < dn[j] && cl[j - 1] >= dn[j - 1]);
        } else {
          r.L[j] = +(cl[j - 1] < dn[j - 1] && cl[j] >= dn[j]);
          r.S[j] = +(cl[j - 1] > up[j - 1] && cl[j] <= up[j]);
        }
      }
      r.detail = (j) => `close ${px(cl[j])} · bands ${px(dn[j])} – ${px(up[j])}`;
      break;
    }
    case "stoch": {
      const s = stoch(h, l, cl, c.k, c.d, c.slowing);
      for (let j = 1; j < n; j++) {
        const up = s.k[j] > s.d[j] && s.k[j - 1] <= s.d[j - 1];
        const dn = s.k[j] < s.d[j] && s.k[j - 1] >= s.d[j - 1];
        r.L[j] = +(up && Math.min(s.k[j - 1], s.d[j - 1]) < c.low);
        r.S[j] = +(dn && Math.max(s.k[j - 1], s.d[j - 1]) > c.high);
      }
      r.detail = (j) => `%K ${n1(s.k[j])} · %D ${n1(s.d[j])}`;
      break;
    }
    case "structure": {
      const s = c.swing;
      const highs: number[] = [];
      const lows: number[] = [];
      for (let j = 0; j < n; j++) {
        const p = j - s; // a swing at p is confirmed once s bars have closed after it
        if (p >= s) {
          let isH = true;
          let isL = true;
          for (let k = p - s; k <= p + s; k++) {
            if (k === p) continue;
            if (k < p ? h[k] >= h[p] : h[k] > h[p]) isH = false;
            if (k < p ? l[k] <= l[p] : l[k] < l[p]) isL = false;
          }
          if (isH) highs.push(h[p]);
          if (isL) lows.push(l[p]);
        }
        if (highs.length >= 2 && lows.length >= 2) {
          const [h1, h2] = highs.slice(-2);
          const [l1, l2] = lows.slice(-2);
          r.L[j] = +(h2 > h1 && l2 > l1);
          r.S[j] = +(h2 < h1 && l2 < l1);
        }
      }
      // Rebuilt only when a bar's checklist is shown.
      r.detail = (j) => {
        const H: number[] = [];
        const Lw: number[] = [];
        for (let q = 0; q <= j; q++) {
          const p = q - s;
          if (p < s) continue;
          let isH = true;
          let isL = true;
          for (let k = p - s; k <= p + s; k++) {
            if (k === p) continue;
            if (k < p ? h[k] >= h[p] : h[k] > h[p]) isH = false;
            if (k < p ? l[k] <= l[p] : l[k] < l[p]) isL = false;
          }
          if (isH) H.push(h[p]);
          if (isL) Lw.push(l[p]);
        }
        const fh = H.slice(-2).map(px).join(" → ");
        const fl = Lw.slice(-2).map(px).join(" → ");
        return `swing highs ${fh || "–"} · lows ${fl || "–"}`;
      };
      break;
    }
    case "fvg": {
      const a = atr(h, l, cl, 14);
      type Gap = { k: number; side: 1 | -1; top: number; bottom: number; used: boolean };
      const gaps: Gap[] = [];
      const hit: (Gap | null)[] = new Array(n).fill(null);
      for (let j = 2; j < n; j++) {
        for (const g of gaps) {
          if (g.used || j - g.k > c.maxAge) continue;
          if (g.side === 1) {
            if (cl[j] < g.bottom) g.used = true;
            else if (l[j] <= g.top && cl[j] > o[j]) {
              r.L[j] = 1;
              g.used = true;
              hit[j] = g;
            }
          } else {
            if (cl[j] > g.top) g.used = true;
            else if (h[j] >= g.bottom && cl[j] < o[j]) {
              r.S[j] = 1;
              g.used = true;
              hit[j] = g;
            }
          }
        }
        const min = c.minAtr * (Number.isNaN(a[j]) ? Infinity : a[j]);
        if (l[j] > h[j - 2] && l[j] - h[j - 2] >= min) gaps.push({ k: j, side: 1, top: l[j], bottom: h[j - 2], used: false });
        if (h[j] < l[j - 2] && l[j - 2] - h[j] >= min) gaps.push({ k: j, side: -1, top: l[j - 2], bottom: h[j], used: false });
        if (gaps.length > 400) gaps.splice(0, gaps.length - 200);
      }
      r.detail = (j) => (hit[j] ? `retested ${hit[j]!.side === 1 ? "bullish" : "bearish"} gap ${px(hit[j]!.bottom)} – ${px(hit[j]!.top)}` : "no gap retest on this bar");
      break;
    }
    case "volatility": {
      const a = atr(h, l, cl, c.period);
      const avg = sma(a, 50);
      for (let j = 0; j < n; j++) {
        const ok = c.mode === "expanding" ? a[j] > avg[j] : a[j] < avg[j];
        r.L[j] = r.S[j] = +ok;
      }
      r.detail = (j) => `ATR ${a[j].toPrecision(4)} · average ${avg[j].toPrecision(4)}`;
      break;
    }
    default:
      break;
  }
  return r;
}

/** Yesterday's levels and session ranges are read straight on the entry bars. */
function onEntry(c: Condition, e: Bars, entrySec: number, feeds: Feeds, tz: string): Res {
  const { h, l, c: cl, t } = e;
  const n = t.length;
  const r = res(n);
  if (c.type === "prev_day") {
    const d = feeds.D1!;
    const idx = mapIndex(e, entrySec, d, 86400);
    const at = (i: number) => (idx[i] >= 0 ? idx[i] : -1);
    for (let i = 1; i < n; i++) {
      const k = at(i);
      if (k < 0) continue;
      const pdh = d.h[k];
      const pdl = d.l[k];
      if (c.mode === "break") {
        r.L[i] = +(cl[i] > pdh && cl[i - 1] <= pdh);
        r.S[i] = +(cl[i] < pdl && cl[i - 1] >= pdl);
      } else if (c.mode === "sweep") {
        r.S[i] = +(h[i] > pdh && cl[i] < pdh);
        r.L[i] = +(l[i] < pdl && cl[i] > pdl);
      } else {
        r.L[i] = +(d.c[k] > d.o[k]);
        r.S[i] = +(d.c[k] < d.o[k]);
      }
    }
    r.detail = (i) => {
      const k = at(i);
      return k < 0 ? "no daily bars yet" : `yesterday H ${px(d.h[k])} L ${px(d.l[k])} · close ${px(cl[i])}`;
    };
    return r;
  }
  if (c.type === "session_range") {
    const rs = hhmm(c.start);
    const re = hhmm(c.end);
    const dayNum = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86_400_000;
    const ranges = new Map<number, { hi: number; lo: number; done: boolean; long: boolean; short: boolean }>();
    const seen: ({ hi: number; lo: number } | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const lt = local(t[i], tz);
      const m = lt.minutes;
      const mEnd = m + entrySec / 60;
      const d = dayNum(lt.day);
      let id: number | null = null;
      let inRange = false;
      if (rs < re) {
        if (m >= rs && mEnd <= re) [inRange, id] = [true, d];
        else if (m >= re) id = d;
      } else {
        if (m >= rs) [inRange, id] = [true, d + 1];
        else if (mEnd <= re) [inRange, id] = [true, d];
        else if (m >= re) id = d;
      }
      if (id == null) continue;
      let g = ranges.get(id);
      if (inRange) {
        if (!g) ranges.set(id, (g = { hi: h[i], lo: l[i], done: false, long: false, short: false }));
        else if (!g.done) {
          g.hi = Math.max(g.hi, h[i]);
          g.lo = Math.min(g.lo, l[i]);
        }
        continue;
      }
      if (!g) continue;
      g.done = true;
      seen[i] = { hi: g.hi, lo: g.lo };
      if (c.mode === "break") {
        if (!g.long && cl[i] > g.hi) [g.long, r.L[i]] = [true, 1];
        else if (!g.short && cl[i] < g.lo) [g.short, r.S[i]] = [true, 1];
      } else {
        if (!g.short && h[i] > g.hi && cl[i] < g.hi) [g.short, r.S[i]] = [true, 1];
        else if (!g.long && l[i] < g.lo && cl[i] > g.lo) [g.long, r.L[i]] = [true, 1];
      }
    }
    r.detail = (i) => (seen[i] ? `range ${px(seen[i]!.lo)} – ${px(seen[i]!.hi)} · close ${px(cl[i])}` : "range still forming or not today");
    return r;
  }
  return r;
}

export function evaluate(spec: Spec, feeds: Feeds): Evaluation {
  const entryTf = spec.tf as Tf;
  const entrySec = TF_SEC[entryTf];
  const needed = new Set<Tf>([entryTf, ...spec.conditions.map((c) => condTf(c, entryTf))]);
  const missing = [...needed].filter((tf) => !feeds[tf] || feeds[tf]!.t.length < 3);
  const entry = feeds[entryTf] ?? { t: [], o: [], h: [], l: [], c: [] };
  const n = entry.t.length;
  const a = atr(entry.h, entry.l, entry.c, 14);
  const long = new Uint8Array(n);
  const short = new Uint8Array(n);
  const session = new Uint8Array(n);
  for (let i = 0; i < n; i++) session[i] = +inSessions(entry.t[i] + entrySec, spec.sessions);

  const parts: { c: Condition; tf: Tf; r: Res; idx: Int32Array | null }[] = [];
  if (!missing.length) {
    const idxCache = new Map<Tf, Int32Array>();
    for (const c of spec.conditions) {
      const tf = condTf(c, entryTf);
      if (c.type === "prev_day" || c.type === "session_range") {
        parts.push({ c, tf, r: onEntry(c, entry, entrySec, feeds, spec.sessions.tz), idx: null });
        continue;
      }
      const b = feeds[tf]!;
      let idx: Int32Array | null = null;
      if (tf !== entryTf) {
        idx = idxCache.get(tf) ?? mapIndex(entry, entrySec, b, TF_SEC[tf]);
        idxCache.set(tf, idx);
      }
      parts.push({ c, tf, r: onOwn(c, b), idx });
    }
    for (let i = 0; i < n; i++) {
      let L = 1;
      let S = 1;
      for (const p of parts) {
        const j = p.idx ? p.idx[i] : i;
        if (j < 0) {
          L = S = 0;
          break;
        }
        L &= p.r.long[j];
        S &= p.r.short[j];
        if (!L && !S) break;
      }
      long[i] = spec.direction === "short" ? 0 : L;
      short[i] = spec.direction === "long" ? 0 : S;
    }
  }

  return {
    ready: missing.length === 0 && n > 0,
    missing,
    entry,
    atr: a,
    long,
    short,
    session,
    checklist(i) {
      return parts.map((p) => {
        const j = p.idx ? p.idx[i] : i;
        return {
          label: label(p.c, entryTf),
          tf: p.tf,
          long: j >= 0 && Boolean(p.r.long[j]),
          short: j >= 0 && Boolean(p.r.short[j]),
          detail: j >= 0 ? p.r.detail(j) : "waiting for bars",
          event: EVENT_TYPES.has(p.c.type),
        };
      });
    },
    fire(i) {
      if (i < 1 || !session[i]) return 0;
      if (long[i] && !(long[i - 1] && session[i - 1])) return 1;
      if (short[i] && !(short[i - 1] && session[i - 1])) return -1;
      return 0;
    },
  };
}

/** Stop and target as price distances for a trade on closed bar i. */
export function levels(spec: Spec, ev: Evaluation, i: number, side: 1 | -1, point: number | null): { sl: number; tp: number } | { error: string } {
  const { h, l, c } = ev.entry;
  const entry = c[i];
  const a = ev.atr[i];
  const buf = spec.stop.buffer * (point ?? 0);
  let sl: number;
  switch (spec.stop.kind) {
    case "atr":
      if (!Number.isFinite(a)) return { error: "not enough bars for ATR yet" };
      sl = spec.stop.value * a;
      break;
    case "points":
      if (!point) return { error: "the terminal has not sent this symbol's point size yet" };
      sl = spec.stop.value * point;
      break;
    case "swing": {
      const n = Math.round(spec.stop.value);
      sl = side === 1 ? entry - lowest(l, i, n) : highest(h, i, n) - entry;
      sl += buf;
      break;
    }
    case "candle":
      sl = (side === 1 ? entry - l[i] : h[i] - entry) + buf;
      break;
  }
  if (spec.stop.kind === "atr" || spec.stop.kind === "points") sl += buf;
  if (!(sl > 0)) return { error: "the stop would sit on or past the entry price" };
  let tp = 0;
  switch (spec.target.kind) {
    case "r":
      tp = spec.target.value * sl;
      break;
    case "atr":
      if (!Number.isFinite(a)) return { error: "not enough bars for ATR yet" };
      tp = spec.target.value * a;
      break;
    case "points":
      if (!point) return { error: "the terminal has not sent this symbol's point size yet" };
      tp = spec.target.value * point;
      break;
    case "none":
      tp = 0;
  }
  return { sl, tp };
}
