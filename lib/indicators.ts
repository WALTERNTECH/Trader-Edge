// Indicators over plain arrays, oldest first. A value is NaN until the indicator has enough bars.
// Wilder smoothing matches MT5's ATR, RSI and ADX.

export function ema(src: number[], n: number): number[] {
  const out = new Array(src.length).fill(NaN);
  const k = 2 / (n + 1);
  let prev = NaN;
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    if (i < n - 1) {
      sum += src[i];
      continue;
    }
    prev = i === n - 1 ? (sum + src[i]) / n : src[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** EMA over a series that starts with NaNs (e.g. MACD's signal line). */
export function emaFrom(src: number[], n: number): number[] {
  const first = src.findIndex((x) => !Number.isNaN(x));
  const out = new Array(src.length).fill(NaN);
  if (first < 0) return out;
  const part = ema(src.slice(first), n);
  for (let i = 0; i < part.length; i++) out[first + i] = part[i];
  return out;
}

export function sma(src: number[], n: number): number[] {
  const out = new Array(src.length).fill(NaN);
  let sum = 0;
  let nan = 0;
  for (let i = 0; i < src.length; i++) {
    if (Number.isNaN(src[i])) nan++;
    else sum += src[i];
    if (i >= n) {
      if (Number.isNaN(src[i - n])) nan--;
      else sum -= src[i - n];
    }
    if (i >= n - 1 && nan === 0) out[i] = sum / n;
  }
  return out;
}

export function stdev(src: number[], n: number): number[] {
  const m = sma(src, n);
  const out = new Array(src.length).fill(NaN);
  for (let i = n - 1; i < src.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += (src[j] - m[i]) ** 2;
    out[i] = Math.sqrt(s / n);
  }
  return out;
}

function wilder(src: number[], n: number, start: number): number[] {
  const out = new Array(src.length).fill(NaN);
  let prev = NaN;
  let sum = 0;
  let count = 0;
  for (let i = start; i < src.length; i++) {
    if (count < n) {
      sum += src[i];
      count++;
      if (count === n) out[i] = prev = sum / n;
      continue;
    }
    out[i] = prev = (prev * (n - 1) + src[i]) / n;
  }
  return out;
}

export function trueRange(h: number[], l: number[], c: number[]): number[] {
  return h.map((hi, i) => (i === 0 ? hi - l[i] : Math.max(hi - l[i], Math.abs(hi - c[i - 1]), Math.abs(l[i] - c[i - 1]))));
}

export function atr(h: number[], l: number[], c: number[], n = 14): number[] {
  return wilder(trueRange(h, l, c), n, 1);
}

export function rsi(c: number[], n = 14): number[] {
  const up = c.map((x, i) => (i === 0 ? 0 : Math.max(0, x - c[i - 1])));
  const dn = c.map((x, i) => (i === 0 ? 0 : Math.max(0, c[i - 1] - x)));
  const au = wilder(up, n, 1);
  const ad = wilder(dn, n, 1);
  return au.map((u, i) => (Number.isNaN(u) ? NaN : ad[i] === 0 ? 100 : 100 - 100 / (1 + u / ad[i])));
}

/** ADX with its +DI and −DI lines. */
export function adx(h: number[], l: number[], c: number[], n = 14): { adx: number[]; pdi: number[]; ndi: number[] } {
  const pdm = h.map((x, i) => {
    if (i === 0) return 0;
    const u = x - h[i - 1];
    const d = l[i - 1] - l[i];
    return u > d && u > 0 ? u : 0;
  });
  const ndm = l.map((x, i) => {
    if (i === 0) return 0;
    const u = h[i] - h[i - 1];
    const d = l[i - 1] - x;
    return d > u && d > 0 ? d : 0;
  });
  const tr = wilder(trueRange(h, l, c), n, 1);
  const p = wilder(pdm, n, 1);
  const m = wilder(ndm, n, 1);
  const pdi = tr.map((t, i) => (Number.isNaN(t) || t === 0 ? NaN : (100 * p[i]) / t));
  const ndi = tr.map((t, i) => (Number.isNaN(t) || t === 0 ? NaN : (100 * m[i]) / t));
  const dx = pdi.map((a, i) => (Number.isNaN(a) ? NaN : a + ndi[i] === 0 ? 0 : (100 * Math.abs(a - ndi[i])) / (a + ndi[i])));
  const first = dx.findIndex((x) => !Number.isNaN(x));
  const out = first < 0 ? dx : wilder(dx.map((x) => (Number.isNaN(x) ? 0 : x)), n, first);
  return { adx: out, pdi, ndi };
}

export function macd(c: number[], fast: number, slow: number, signal: number) {
  const f = ema(c, fast);
  const s = ema(c, slow);
  const line = f.map((x, i) => x - s[i]);
  const sig = emaFrom(line, signal);
  return { line, sig };
}

/** Slow stochastic: %K smoothed by `slowing`, %D = SMA of %K. */
export function stoch(h: number[], l: number[], c: number[], k: number, d: number, slowing: number) {
  const raw = c.map((x, i) => {
    if (i < k - 1) return NaN;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - k + 1; j <= i; j++) {
      if (h[j] > hh) hh = h[j];
      if (l[j] < ll) ll = l[j];
    }
    return hh === ll ? 50 : ((x - ll) / (hh - ll)) * 100;
  });
  const K = sma(raw, slowing);
  return { k: K, d: sma(K, d) };
}

/** Highest high of the n bars before i (not including i). */
export function priorHigh(h: number[], n: number): number[] {
  return h.map((_, i) => {
    if (i < n) return NaN;
    let m = -Infinity;
    for (let j = i - n; j < i; j++) if (h[j] > m) m = h[j];
    return m;
  });
}

export function priorLow(l: number[], n: number): number[] {
  return l.map((_, i) => {
    if (i < n) return NaN;
    let m = Infinity;
    for (let j = i - n; j < i; j++) if (l[j] < m) m = l[j];
    return m;
  });
}

export function lowest(l: number[], i: number, n: number): number {
  let m = Infinity;
  for (let j = Math.max(0, i - n + 1); j <= i; j++) if (l[j] < m) m = l[j];
  return m;
}

export function highest(h: number[], i: number, n: number): number {
  let m = -Infinity;
  for (let j = Math.max(0, i - n + 1); j <= i; j++) if (h[j] > m) m = h[j];
  return m;
}
