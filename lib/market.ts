// Price bars, timeframes and clock helpers. Pure: used by the live engine, the history check and the tests.

export type Bars = { t: number[]; o: number[]; h: number[]; l: number[]; c: number[] };
export const TFS = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"] as const;
export type Tf = (typeof TFS)[number];
export const TF_SEC: Record<Tf, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
export const TF_LABEL: Record<Tf, string> = { M1: "1 min", M5: "5 min", M15: "15 min", M30: "30 min", H1: "1 hour", H4: "4 hours", D1: "Daily" };

export const emptyBars = (): Bars => ({ t: [], o: [], h: [], l: [], c: [] });

/** Joins two runs of bars by time; the newer copy of a bar wins. */
export function mergeBars(a: Bars, b: Bars, keep = 3000): Bars {
  const m = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < a.t.length; i++) m.set(a.t[i], [a.o[i], a.h[i], a.l[i], a.c[i]]);
  for (let i = 0; i < b.t.length; i++) m.set(b.t[i], [b.o[i], b.h[i], b.l[i], b.c[i]]);
  const ts = [...m.keys()].sort((x, y) => x - y).slice(-keep);
  const out = emptyBars();
  for (const t of ts) {
    const v = m.get(t)!;
    out.t.push(t);
    out.o.push(v[0]);
    out.h.push(v[1]);
    out.l.push(v[2]);
    out.c.push(v[3]);
  }
  return out;
}

// ---- Clock in a chosen time zone ----

const fmts = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" });
    fmts.set(tz, f);
  }
  return f;
}
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export type Local = { minutes: number; weekday: number; day: string };
const localCache = new Map<string, Local>();

/** Wall-clock time in tz for a unix second: minutes after midnight, ISO weekday, YYYY-MM-DD. */
export function local(ts: number, tz: string): Local {
  const key = `${tz}|${Math.floor(ts / 60)}`;
  const hit = localCache.get(key);
  if (hit) return hit;
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(ts * 1000))) p[x.type] = x.value;
  const v = { minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WD[p.weekday] ?? 1, day: `${p.year}-${p.month}-${p.day}` };
  if (localCache.size > 50_000) localCache.clear();
  localCache.set(key, v);
  return v;
}

export function isValidTz(tz: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const hhmm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

export type Window = { start: string; end: string };
export type Sessions = { tz: string; windows: Window[]; days: number[] };

/** Is this moment inside one of the trading windows? Windows may run past midnight. */
export function inSessions(ts: number, s: Sessions): boolean {
  const lt = local(ts, s.tz);
  for (const w of s.windows) {
    const a = hhmm(w.start);
    const b = hhmm(w.end);
    if (a < b) {
      if (lt.minutes >= a && lt.minutes < b && s.days.includes(lt.weekday)) return true;
    } else if (a > b) {
      // Overnight window: the part after midnight belongs to the day it started on.
      if (lt.minutes >= a && s.days.includes(lt.weekday)) return true;
      if (lt.minutes < b && s.days.includes(lt.weekday === 1 ? 7 : lt.weekday - 1)) return true;
    }
  }
  return false;
}

/** Preset windows traders name. Hours are in each market's own city time so daylight saving is right. */
export const PRESETS = [
  { id: "sydney", name: "Sydney", tz: "Australia/Sydney", start: "07:00", end: "16:00" },
  { id: "tokyo", name: "Tokyo / Asia", tz: "Asia/Tokyo", start: "09:00", end: "18:00" },
  { id: "london", name: "London", tz: "Europe/London", start: "08:00", end: "17:00" },
  { id: "newyork", name: "New York", tz: "America/New_York", start: "08:00", end: "17:00" },
] as const;

/** Name of the market session(s) open at a moment, for the journal. */
export function sessionName(ts: number): string {
  const open = PRESETS.filter((p) => {
    const lt = local(ts, p.tz);
    return lt.weekday <= 5 && lt.minutes >= hhmm(p.start) && lt.minutes < hhmm(p.end);
  }).map((p) => p.id);
  if (open.includes("london") && open.includes("newyork")) return "London/NY overlap";
  if (open.includes("london")) return "London";
  if (open.includes("newyork")) return "New York";
  if (open.includes("tokyo")) return "Asia";
  if (open.includes("sydney")) return "Sydney";
  return "Off-session";
}

export const SESSION_ORDER = ["Sydney", "Asia", "London", "London/NY overlap", "New York", "Off-session"];
