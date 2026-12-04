import { z } from "zod";
import { TFS, TF_SEC, hhmm, isValidTz, type Tf } from "./market.ts";

// An edge is the trader's own method written down: what they trade, on which timeframe, in which
// sessions, the conditions that must ALL line up, and how the trade is sized, protected and managed.
// The builder writes it, the live engine and the history check both read this one structure.

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM");
const tf = z.union([z.enum(TFS), z.literal("entry")]).default("entry");
const int = (a: number, b: number) => z.number().int().min(a).max(b);

export const ConditionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ema_trend"), tf, period: int(2, 400) }),
  z.object({ type: z.literal("ema_stack"), tf, fast: int(2, 200), slow: int(3, 400) }),
  z.object({ type: z.literal("ema_cross"), tf, fast: int(2, 200), slow: int(3, 400) }),
  z.object({ type: z.literal("rsi"), tf, period: int(2, 50), mode: z.enum(["momentum", "reversal", "not_extreme"]), level: z.number().min(1).max(99) }),
  z.object({ type: z.literal("macd"), tf, fast: int(2, 50), slow: int(3, 100), signal: int(2, 50), mode: z.enum(["above", "cross"]) }),
  z.object({ type: z.literal("adx"), tf, period: int(2, 50), min: z.number().min(5).max(80), di: z.boolean().default(true) }),
  z.object({ type: z.literal("breakout"), tf, period: int(3, 300) }),
  z.object({ type: z.literal("prev_day"), mode: z.enum(["break", "sweep", "bias"]) }),
  z.object({ type: z.literal("session_range"), start: hm, end: hm, mode: z.enum(["break", "sweep"]) }),
  z.object({ type: z.literal("candle"), tf, pattern: z.enum(["engulfing", "pin_bar", "inside_break", "strong_close"]) }),
  z.object({ type: z.literal("bollinger"), tf, period: int(5, 100), mult: z.number().min(0.5).max(4), mode: z.enum(["break", "revert"]) }),
  z.object({ type: z.literal("stoch"), tf, k: int(3, 50), d: int(1, 20), slowing: int(1, 20), low: z.number().min(1).max(49), high: z.number().min(51).max(99) }),
  z.object({ type: z.literal("structure"), tf, swing: int(1, 10) }),
  z.object({ type: z.literal("fvg"), tf, minAtr: z.number().min(0).max(3), maxAge: int(2, 100) }),
  z.object({ type: z.literal("volatility"), tf, period: int(2, 50), mode: z.enum(["expanding", "contracting"]) }),
]);
export type Condition = z.infer<typeof ConditionSchema>;
export type ConditionType = Condition["type"];

export const SpecSchema = z
  .object({
    symbols: z.array(z.string().min(1).max(40)).min(1).max(12),
    tf: z.enum(["M1", "M5", "M15", "M30", "H1", "H4"]),
    direction: z.enum(["both", "long", "short"]).default("both"),
    sessions: z.object({
      tz: z.string().refine(isValidTz, "unknown time zone"),
      windows: z.array(z.object({ start: hm, end: hm })).min(1).max(4),
      days: z.array(int(1, 7)).min(1),
    }),
    conditions: z.array(ConditionSchema).min(1, "add at least one condition").max(12),
    risk: z.object({ mode: z.enum(["percent", "lots"]), value: z.number().positive().max(100) }),
    stop: z.object({
      kind: z.enum(["atr", "points", "swing", "candle"]),
      value: z.number().positive().max(100_000),
      buffer: z.number().min(0).max(100_000).default(0),
    }),
    target: z.object({ kind: z.enum(["r", "atr", "points", "none"]), value: z.number().min(0).max(100_000) }),
    manage: z
      .object({
        breakevenAtR: z.number().min(0.2).max(20).nullable().default(null),
        partialAtR: z.number().min(0.2).max(20).nullable().default(null),
        partialPct: z.number().min(10).max(90).default(50),
        trailAtr: z.number().min(0.2).max(20).nullable().default(null),
        closeAtSessionEnd: z.boolean().default(false),
      })
      .default({ breakevenAtR: null, partialAtR: null, partialPct: 50, trailAtr: null, closeAtSessionEnd: false }),
    limits: z
      .object({
        maxTradesPerDay: int(1, 50).default(3),
        maxOpen: int(1, 20).default(1),
        maxSpreadPoints: z.number().positive().max(100_000).nullable().default(null),
      })
      .default({ maxTradesPerDay: 3, maxOpen: 1, maxSpreadPoints: null }),
    notes: z.string().max(4000).default(""),
  })
  .superRefine((s, ctx) => {
    s.sessions.windows.forEach((w, i) => {
      if (hhmm(w.start) === hhmm(w.end)) ctx.addIssue({ code: "custom", path: ["sessions", "windows", i], message: "start and end are the same" });
    });
    s.conditions.forEach((c, i) => {
      if ((c.type === "ema_stack" || c.type === "ema_cross" || c.type === "macd") && c.fast >= c.slow)
        ctx.addIssue({ code: "custom", path: ["conditions", i], message: "the slow period must be longer than the fast one" });
      if (c.type === "session_range" && hhmm(c.start) === hhmm(c.end)) ctx.addIssue({ code: "custom", path: ["conditions", i], message: "range start and end are the same" });
      if ("tf" in c && c.tf !== "entry" && TF_SEC[c.tf] < TF_SEC[s.tf])
        ctx.addIssue({ code: "custom", path: ["conditions", i], message: `use the entry timeframe or a higher one than ${s.tf}` });
    });
    if (s.risk.mode === "percent" && s.risk.value > 10) ctx.addIssue({ code: "custom", path: ["risk", "value"], message: "risk per trade is capped at 10%" });
    if (s.target.kind !== "none" && s.target.value <= 0) ctx.addIssue({ code: "custom", path: ["target", "value"], message: "set the target size" });
  });
export type Spec = z.infer<typeof SpecSchema>;

export const parseSpec = (x: unknown): Spec => SpecSchema.parse(x);

/** Timeframe a condition is read on. */
export function condTf(c: Condition, entry: Tf): Tf {
  if (c.type === "prev_day") return "D1";
  if (c.type === "session_range") return entry;
  return c.tf === "entry" ? entry : c.tf;
}

/** Conditions that only fire on the bar something happens (the rest are states that stay true). */
export const EVENT_TYPES = new Set<ConditionType>(["ema_cross", "breakout", "session_range", "candle", "bollinger", "stoch", "fvg"]);

/** Price feeds an edge needs from the terminal, with enough history for its longest indicator. */
export function feedsFor(spec: Spec): { tf: Tf; count: number }[] {
  // The entry chart gets 3,000 bars (for the history check); each higher chart enough to cover the same span plus warm-up.
  const need = new Map<Tf, number>();
  const add = (t: Tf, n: number) => need.set(t, Math.min(3000, Math.max(need.get(t) ?? 0, n)));
  const span = 3000 * TF_SEC[spec.tf];
  add(spec.tf, 3000);
  for (const c of spec.conditions) {
    const longest =
      "period" in c ? c.period : "slow" in c ? c.slow : c.type === "stoch" ? c.k + c.d + c.slowing : c.type === "fvg" ? c.maxAge + 20 : 20;
    const tf = condTf(c, spec.tf);
    add(tf, Math.max(300, Math.ceil(span / TF_SEC[tf]) + longest * 3));
  }
  return [...need.entries()].map(([tf, count]) => ({ tf, count }));
}

const tfName = (c: { tf?: string }, entry?: string) => (c.tf && c.tf !== "entry" ? ` · ${c.tf}` : entry ? ` · ${entry}` : "");

/** One plain line per condition, as the trader would say it. */
export function label(c: Condition, entry?: Tf): string {
  switch (c.type) {
    case "ema_trend":
      return `Price on the trend side of EMA ${c.period}${tfName(c, entry)}`;
    case "ema_stack":
      return `EMA ${c.fast} beyond EMA ${c.slow}${tfName(c, entry)}`;
    case "ema_cross":
      return `EMA ${c.fast} crosses EMA ${c.slow}${tfName(c, entry)}`;
    case "rsi":
      return c.mode === "momentum"
        ? `RSI ${c.period} above ${c.level} (buys) / below ${100 - c.level} (sells)${tfName(c, entry)}`
        : c.mode === "reversal"
          ? `RSI ${c.period} back from below ${c.level} (buys) / above ${100 - c.level} (sells)${tfName(c, entry)}`
          : `RSI ${c.period} not stretched: below ${c.level} (buys) / above ${100 - c.level} (sells)${tfName(c, entry)}`;
    case "macd":
      return c.mode === "above" ? `MACD ${c.fast}/${c.slow}/${c.signal} on the trade's side of its signal${tfName(c, entry)}` : `MACD ${c.fast}/${c.slow}/${c.signal} crosses its signal${tfName(c, entry)}`;
    case "adx":
      return `ADX ${c.period} at least ${c.min}${c.di ? ", DI agrees" : ""}${tfName(c, entry)}`;
    case "breakout":
      return `Close beyond the ${c.period}-bar high / low${tfName(c, entry)}`;
    case "prev_day":
      return c.mode === "break" ? "Close beyond yesterday's high / low" : c.mode === "sweep" ? "Sweep of yesterday's high / low, close back inside" : "With yesterday's candle direction";
    case "session_range":
      return c.mode === "break" ? `Break of the ${c.start}–${c.end} range` : `Sweep of the ${c.start}–${c.end} range, close back inside`;
    case "candle":
      return `${{ engulfing: "Engulfing candle", pin_bar: "Pin bar (rejection wick)", inside_break: "Inside-bar breakout", strong_close: "Strong close candle" }[c.pattern]}${tfName(c, entry)}`;
    case "bollinger":
      return c.mode === "break" ? `Close outside Bollinger ${c.period}/${c.mult}${tfName(c, entry)}` : `Close back inside Bollinger ${c.period}/${c.mult}${tfName(c, entry)}`;
    case "stoch":
      return `Stochastic ${c.k}/${c.d}/${c.slowing} crosses from below ${c.low} / above ${c.high}${tfName(c, entry)}`;
    case "structure":
      return `Market structure: higher highs & lows (buys) / lower (sells)${tfName(c, entry)}`;
    case "fvg":
      return `Retest of a fair value gap${tfName(c, entry)}`;
    case "volatility":
      return `ATR ${c.period} ${c.mode === "expanding" ? "above" : "below"} its average${tfName(c, entry)}`;
  }
}

/** The conditions the builder offers, with sensible starting values. */
export const CATALOG: { type: ConditionType; group: string; name: string; hint: string; make: () => Condition }[] = [
  { type: "ema_trend", group: "Trend", name: "Price vs EMA", hint: "Buy above the EMA, sell below it", make: () => ({ type: "ema_trend", tf: "entry", period: 200 }) },
  { type: "ema_stack", group: "Trend", name: "Fast EMA beyond slow EMA", hint: "Trend direction from two averages", make: () => ({ type: "ema_stack", tf: "entry", fast: 50, slow: 200 }) },
  { type: "structure", group: "Trend", name: "Market structure", hint: "Higher highs and higher lows, or lower", make: () => ({ type: "structure", tf: "H4", swing: 2 }) },
  { type: "adx", group: "Trend", name: "Trend strength (ADX)", hint: "Only trade when the market is trending", make: () => ({ type: "adx", tf: "entry", period: 14, min: 20, di: true }) },
  { type: "prev_day", group: "Levels", name: "Yesterday's high / low", hint: "Break, sweep or bias from the previous day", make: () => ({ type: "prev_day", mode: "sweep" }) },
  { type: "session_range", group: "Levels", name: "Session range (e.g. Asia)", hint: "Break or sweep of a time range", make: () => ({ type: "session_range", start: "00:00", end: "07:00", mode: "break" }) },
  { type: "breakout", group: "Levels", name: "N-bar breakout", hint: "Close beyond the recent high or low", make: () => ({ type: "breakout", tf: "entry", period: 20 }) },
  { type: "fvg", group: "Levels", name: "Fair value gap retest", hint: "Price returns into an imbalance and rejects", make: () => ({ type: "fvg", tf: "entry", minAtr: 0.3, maxAge: 30 }) },
  { type: "ema_cross", group: "Momentum", name: "EMA crossover", hint: "Fast EMA crosses the slow one", make: () => ({ type: "ema_cross", tf: "entry", fast: 9, slow: 21 }) },
  { type: "rsi", group: "Momentum", name: "RSI", hint: "Momentum, reversal or not overbought/oversold", make: () => ({ type: "rsi", tf: "entry", period: 14, mode: "momentum", level: 50 }) },
  { type: "macd", group: "Momentum", name: "MACD", hint: "MACD line vs its signal line", make: () => ({ type: "macd", tf: "entry", fast: 12, slow: 26, signal: 9, mode: "above" }) },
  { type: "stoch", group: "Momentum", name: "Stochastic cross", hint: "Turn out of oversold or overbought", make: () => ({ type: "stoch", tf: "entry", k: 14, d: 3, slowing: 3, low: 20, high: 80 }) },
  { type: "candle", group: "Price action", name: "Candle pattern", hint: "Engulfing, pin bar, inside-bar break", make: () => ({ type: "candle", tf: "entry", pattern: "engulfing" }) },
  { type: "bollinger", group: "Price action", name: "Bollinger Bands", hint: "Breakout or mean reversion", make: () => ({ type: "bollinger", tf: "entry", period: 20, mult: 2, mode: "revert" }) },
  { type: "volatility", group: "Filters", name: "Volatility (ATR)", hint: "Trade only when ranges expand (or contract)", make: () => ({ type: "volatility", tf: "entry", period: 14, mode: "expanding" }) },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Plain-language summary of an edge, shown beside the builder and on the edge card. */
export function describe(s: Spec): string[] {
  const stop =
    s.stop.kind === "atr" ? `${s.stop.value} × ATR(14)` : s.stop.kind === "points" ? `${s.stop.value} points` : s.stop.kind === "swing" ? `beyond the ${s.stop.value}-bar swing` : "beyond the signal candle";
  const target = s.target.kind === "r" ? `${s.target.value} R` : s.target.kind === "atr" ? `${s.target.value} × ATR(14)` : s.target.kind === "points" ? `${s.target.value} points` : "no fixed target";
  const m = s.manage;
  const manage = [
    m.breakevenAtR ? `stop to entry at ${m.breakevenAtR} R` : null,
    m.partialAtR ? `take ${m.partialPct}% at ${m.partialAtR} R` : null,
    m.trailAtr ? `trail ${m.trailAtr} × ATR` : null,
    m.closeAtSessionEnd ? "close when the session ends" : null,
  ].filter(Boolean);
  return [
    `${s.symbols.join(", ")} on ${s.tf}, ${s.direction === "both" ? "buys and sells" : s.direction === "long" ? "buys only" : "sells only"}`,
    `Sessions ${s.sessions.windows.map((w) => `${w.start}–${w.end}`).join(", ")} (${s.sessions.tz}), ${s.sessions.days.map((d) => DAYS[d - 1]).join(" ")}`,
    `Takes the trade when all ${s.conditions.length} condition${s.conditions.length === 1 ? "" : "s"} line up`,
    `Risk ${s.risk.mode === "percent" ? `${s.risk.value}% of balance` : `${s.risk.value} lots`} · stop ${stop}${s.stop.buffer ? ` + ${s.stop.buffer} pts` : ""} · target ${target}`,
    `Management: ${manage.length ? manage.join(", ") : "none — stop and target only"}`,
    `Limits: ${s.limits.maxTradesPerDay}/day per symbol, ${s.limits.maxOpen} open at once${s.limits.maxSpreadPoints ? `, spread ≤ ${s.limits.maxSpreadPoints} pts` : ""}`,
  ];
}
