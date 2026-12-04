"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CATALOG, SpecSchema, describe, label, type Condition, type Spec } from "@/lib/edge";
import { PRESETS, hhmm, local } from "@/lib/market";
import { useFeed, useData } from "./feed";
import { Checklist } from "./Checklist";
import { LineChart } from "./charts";
import { ITrash, IPlus, IHistory, IX } from "./icons";
import { api, fmtTime, pct, rr, priceFmt, MODE_LABEL, type CheckItem } from "./util";

type Mode = "off" | "alerts" | "auto";
type FieldDef = { key: string; label: string; kind: "int" | "num" | "select" | "time" | "bool"; options?: [string, string][] };

const TF_OPTS: [string, string][] = [
  ["entry", "Entry chart"],
  ["M5", "M5"],
  ["M15", "M15"],
  ["M30", "M30"],
  ["H1", "H1"],
  ["H4", "H4"],
  ["D1", "D1"],
];

const FIELDS: Record<Condition["type"], FieldDef[]> = {
  ema_trend: [{ key: "period", label: "EMA period", kind: "int" }],
  ema_stack: [
    { key: "fast", label: "Fast EMA", kind: "int" },
    { key: "slow", label: "Slow EMA", kind: "int" },
  ],
  ema_cross: [
    { key: "fast", label: "Fast EMA", kind: "int" },
    { key: "slow", label: "Slow EMA", kind: "int" },
  ],
  rsi: [
    { key: "period", label: "Period", kind: "int" },
    { key: "mode", label: "Rule", kind: "select", options: [["momentum", "Momentum (above level)"], ["reversal", "Reversal (back from level)"], ["not_extreme", "Not stretched (below level)"]] },
    { key: "level", label: "Level (buys)", kind: "num" },
  ],
  macd: [
    { key: "fast", label: "Fast", kind: "int" },
    { key: "slow", label: "Slow", kind: "int" },
    { key: "signal", label: "Signal", kind: "int" },
    { key: "mode", label: "Rule", kind: "select", options: [["above", "On the trade's side"], ["cross", "Crosses signal"]] },
  ],
  adx: [
    { key: "period", label: "Period", kind: "int" },
    { key: "min", label: "Minimum ADX", kind: "num" },
    { key: "di", label: "+DI/−DI must agree", kind: "bool" },
  ],
  breakout: [{ key: "period", label: "Bars back", kind: "int" }],
  prev_day: [{ key: "mode", label: "Rule", kind: "select", options: [["sweep", "Sweep and close back inside"], ["break", "Close beyond"], ["bias", "Trade with yesterday's candle"]] }],
  session_range: [
    { key: "start", label: "Range from", kind: "time" },
    { key: "end", label: "Range to", kind: "time" },
    { key: "mode", label: "Rule", kind: "select", options: [["break", "Breakout"], ["sweep", "Sweep and close back inside"]] },
  ],
  candle: [{ key: "pattern", label: "Pattern", kind: "select", options: [["engulfing", "Engulfing"], ["pin_bar", "Pin bar"], ["inside_break", "Inside-bar break"], ["strong_close", "Strong close"]] }],
  bollinger: [
    { key: "period", label: "Period", kind: "int" },
    { key: "mult", label: "Deviations", kind: "num" },
    { key: "mode", label: "Rule", kind: "select", options: [["revert", "Close back inside"], ["break", "Close outside"]] },
  ],
  stoch: [
    { key: "k", label: "%K", kind: "int" },
    { key: "d", label: "%D", kind: "int" },
    { key: "slowing", label: "Slowing", kind: "int" },
    { key: "low", label: "Oversold", kind: "num" },
    { key: "high", label: "Overbought", kind: "num" },
  ],
  structure: [{ key: "swing", label: "Swing size (bars each side)", kind: "int" }],
  fvg: [
    { key: "minAtr", label: "Min gap (× ATR)", kind: "num" },
    { key: "maxAge", label: "Max age (bars)", kind: "int" },
  ],
  volatility: [
    { key: "period", label: "ATR period", kind: "int" },
    { key: "mode", label: "Rule", kind: "select", options: [["expanding", "ATR above average"], ["contracting", "ATR below average"]] },
  ],
};

const userTz = () => (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");

function blank(tz: string): Spec {
  return {
    symbols: [],
    tf: "M15",
    direction: "both",
    sessions: { tz, windows: [{ start: "10:00", end: "19:00" }], days: [1, 2, 3, 4, 5] },
    conditions: [{ type: "ema_trend", tf: "H4", period: 200 }],
    risk: { mode: "percent", value: 1 },
    stop: { kind: "atr", value: 1.5, buffer: 0 },
    target: { kind: "r", value: 2 },
    manage: { breakevenAtR: 1, partialAtR: null, partialPct: 50, trailAtr: null, closeAtSessionEnd: false },
    limits: { maxTradesPerDay: 2, maxOpen: 1, maxSpreadPoints: null },
    notes: "",
  };
}

/** Converts a market's local session hours into the edge's time zone, using today's offsets. */
function presetIn(tz: string, p: (typeof PRESETS)[number]) {
  const now = Math.floor(Date.now() / 1000);
  const shift = (local(now, tz).minutes - local(now, p.tz).minutes + 1440 * 2) % 1440;
  const f = (m: number) => {
    const x = (m + shift) % 1440;
    return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  };
  return { start: f(hhmm(p.start)), end: f(hhmm(p.end)) };
}

const TEMPLATES: { name: string; note: string; make: (tz: string) => Partial<Spec> }[] = [
  {
    name: "Trend pullback",
    note: "H4 trend + RSI momentum + engulfing candle on M15, London & New York",
    make: (tz) => ({
      tf: "M15",
      // London open to New York close.
      sessions: { tz, windows: [{ start: presetIn(tz, PRESETS[2]).start, end: presetIn(tz, PRESETS[3]).end }], days: [1, 2, 3, 4, 5] },
      conditions: [
        { type: "ema_trend", tf: "H4", period: 200 },
        { type: "ema_stack", tf: "H1", fast: 20, slow: 50 },
        { type: "rsi", tf: "entry", period: 14, mode: "momentum", level: 50 },
        { type: "candle", tf: "entry", pattern: "engulfing" },
      ],
      stop: { kind: "swing", value: 10, buffer: 20 },
      target: { kind: "r", value: 2 },
    }),
  },
  {
    name: "Asian range breakout",
    note: "Break of the Asia range in the London open, with the H1 trend",
    make: (tz) => {
      const asia = presetIn(tz, PRESETS[1]);
      const lon = presetIn(tz, PRESETS[2]);
      return {
        tf: "M15",
        sessions: { tz, windows: [{ start: lon.start, end: `${String((Math.floor(hhmm(lon.start) / 60) + 4) % 24).padStart(2, "0")}:00` }], days: [1, 2, 3, 4, 5] },
        conditions: [
          { type: "session_range", start: asia.start, end: lon.start, mode: "break" },
          { type: "ema_trend", tf: "H1", period: 50 },
        ],
        stop: { kind: "atr", value: 1.5, buffer: 0 },
        target: { kind: "r", value: 2 },
        manage: { breakevenAtR: 1, partialAtR: null, partialPct: 50, trailAtr: null, closeAtSessionEnd: true },
      };
    },
  },
  {
    name: "Liquidity sweep",
    note: "Sweep of yesterday's high/low, back inside, with H1 structure — New York",
    make: (tz) => ({
      tf: "M5",
      sessions: { tz, windows: [presetIn(tz, PRESETS[3])], days: [1, 2, 3, 4, 5] },
      conditions: [
        { type: "prev_day", mode: "sweep" },
        { type: "structure", tf: "H1", swing: 2 },
        { type: "candle", tf: "entry", pattern: "pin_bar" },
      ],
      stop: { kind: "candle", value: 1, buffer: 30 },
      target: { kind: "r", value: 3 },
      manage: { breakevenAtR: 1.5, partialAtR: 2, partialPct: 50, trailAtr: null, closeAtSessionEnd: false },
    }),
  },
];

type Account = { id: string; name: string; currency: string | null };
type Replay = {
  results: { symbol: string; missing: string[]; bars: number; from: number | null; to: number | null; trades: { symbol: string; side: number; time: number; entry: number; sl: number; tp: number | null; exitTime: number | null; r: number; outcome: string }[] }[];
  summary: { trades: number; open: number; wins: number; losses: number; winRate: number; totalR: number; avgR: number; profitFactor: number | null; maxDrawdownR: number; curve: { t: number; v: number }[] };
};

export function EdgeBuilder({ id }: { id?: string }) {
  const router = useRouter();
  const { toast, refresh } = useFeed();
  const accounts = useData<{ accounts: Account[] }>("/api/accounts");
  const existing = useData<{ edge: { name: string; mode: Mode; spec: Spec; account_id: string | null }; state: { symbol: string; bar_time: number; checklist: CheckItem[]; long_ok: number; short_ok: number; total: number; in_session: boolean }[] }>(id ? `/api/edges/${id}` : null, id ? 8000 : 0);
  const [name, setName] = useState("");
  const [accountId, setAccountId] = useState("");
  const [mode, setMode] = useState<Mode>("off");
  const [spec, setSpec] = useState<Spec | null>(id ? null : blank(userTz()));
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [symQ, setSymQ] = useState("");

  useEffect(() => {
    if (existing.data && !spec) {
      setName(existing.data.edge.name);
      setAccountId(existing.data.edge.account_id ?? "");
      setMode(existing.data.edge.mode);
      setSpec(existing.data.edge.spec);
    }
  }, [existing.data, spec]);
  useEffect(() => {
    if (!accountId && accounts.data?.accounts.length) setAccountId(accounts.data.accounts[0].id);
  }, [accounts.data, accountId]);

  const acctDetail = useData<{ account: { symbols: string[]; quotes: Record<string, { spread: number; point: number }> } }>(accountId ? `/api/accounts/${accountId}` : null);
  const symbols = acctDetail.data?.account.symbols ?? [];
  const tzs = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      return ["UTC", "Africa/Nairobi", "Africa/Lagos", "Africa/Johannesburg", "Europe/London", "America/New_York", "Asia/Dubai", "Asia/Tokyo"];
    }
  }, []);

  const parsed = useMemo(() => (spec ? SpecSchema.safeParse(spec) : null), [spec]);
  const issue = parsed && !parsed.success ? parsed.error.issues[0] : null;
  const summary = parsed?.success ? describe(parsed.data) : null;

  if (!spec || !accounts.data) return <div className="skeleton" style={{ height: 300, borderRadius: 14 }} />;
  const s = spec;
  const up = (patch: Partial<Spec>) => setSpec({ ...s, ...patch });
  const setCond = (i: number, c: Condition) => up({ conditions: s.conditions.map((x, j) => (j === i ? c : x)) });

  async function save() {
    if (!name.trim()) return toast("Give the edge a name", true);
    if (!accountId) return toast("Connect an MT5 account first", true);
    if (issue) return toast(`${issue.path.join(" › ")}: ${issue.message}`, true);
    setSaving(true);
    try {
      if (id) {
        await api(`/api/edges/${id}`, { method: "PATCH", body: { name, account_id: accountId, mode, spec } });
        toast("Saved. The new rules apply from the next closed bar.");
        await existing.reload();
      } else {
        const r = await api<{ id: string }>("/api/edges", { body: { name, account_id: accountId, mode, spec } });
        toast(mode === "auto" ? "Saved and live on Auto" : "Saved");
        router.push(`/edges/${r.id}`);
      }
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSaving(false);
    }
  }

  async function runReplay() {
    if (issue) return toast(`${issue.path.join(" › ")}: ${issue.message}`, true);
    setReplaying(true);
    try {
      setReplay(await api<Replay>(`/api/edges/${id ?? "draft"}/replay`, { body: { spec, account_id: accountId } }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setReplaying(false);
    }
  }

  async function remove() {
    if (!id || !confirm(`Delete "${name}"? Its trades stay in the journal as manual trades.`)) return;
    await api(`/api/edges/${id}`, { method: "DELETE" });
    await refresh();
    router.push("/edges");
  }

  if (!accounts.data.accounts.length)
    return (
      <div className="notice info">
        Connect your MT5 account first — the builder lists the symbols your broker offers. <Link href="/connect" style={{ textDecoration: "underline", fontWeight: 600 }}>Connect MT5</Link>
      </div>
    );

  const symList = symbols.filter((x) => !s.symbols.includes(x) && x.toLowerCase().includes(symQ.toLowerCase())).slice(0, 80);

  return (
    <>
      <div className="page-head">
        <div>
          <Link href="/edges" className="small">
            ← Edges
          </Link>
          <h1>{id ? name || "Edge" : "New edge"}</h1>
          <p>Write your method down once. When every condition lines up inside your sessions, EdgePilot takes the trade — or asks you first.</p>
        </div>
        {id && (
          <button className="btn danger" onClick={remove}>
            <ITrash /> Delete
          </button>
        )}
      </div>

      {!id && (
        <div className="card">
          <div className="card-h">
            <h2>Start from a template</h2>
            <span className="small">or build from scratch below</span>
          </div>
          <div className="card-b cat-grid">
            {TEMPLATES.map((t) => (
              <button
                key={t.name}
                className="cat-item"
                onClick={() => {
                  setSpec({ ...blank(s.sessions.tz), symbols: s.symbols, ...t.make(s.sessions.tz) } as Spec);
                  if (!name) setName(t.name);
                }}
              >
                <b>{t.name}</b>
                <span>{t.note}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="builder">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">1</span>What you trade
              </h2>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Edge name</label>
                  <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Gold London pullback" maxLength={80} />
                </div>
                <div className="field">
                  <label>MT5 account</label>
                  <select className="select" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {accounts.data.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label>Symbols ({s.symbols.length} picked) — exactly as your broker names them</label>
                <div className="chips">
                  {s.symbols.map((x) => (
                    <span key={x} className="chip on">
                      {x}
                      <button style={{ border: 0, background: "transparent", color: "inherit", padding: 0 }} onClick={() => up({ symbols: s.symbols.filter((y) => y !== x) })} aria-label={`Remove ${x}`}>
                        <IX width={14} height={14} />
                      </button>
                    </span>
                  ))}
                </div>
                <input
                  className="input"
                  placeholder={symbols.length ? "Search your broker's symbols: XAUUSD, EURUSD, US30…" : "Type a symbol and press Enter (the terminal hasn't sent its list yet)"}
                  value={symQ}
                  onChange={(e) => setSymQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && symQ.trim()) {
                      e.preventDefault();
                      const pick = symList[0] ?? symQ.trim();
                      if (!s.symbols.includes(pick) && s.symbols.length < 12) up({ symbols: [...s.symbols, pick] });
                      setSymQ("");
                    }
                  }}
                />
                {symQ && symList.length > 0 && (
                  <div className="sym-pick">
                    {symList.map((x) => (
                      <button
                        key={x}
                        className="chip"
                        onClick={() => {
                          if (s.symbols.length < 12) up({ symbols: [...s.symbols, x] });
                          setSymQ("");
                        }}
                      >
                        {x}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="form-grid">
                <div className="field">
                  <label>Entry timeframe (the chart it triggers on)</label>
                  <select className="select" value={s.tf} onChange={(e) => up({ tf: e.target.value as Spec["tf"] })}>
                    {["M1", "M5", "M15", "M30", "H1", "H4"].map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Direction</label>
                  <select className="select" value={s.direction} onChange={(e) => up({ direction: e.target.value as Spec["direction"] })}>
                    <option value="both">Buys and sells</option>
                    <option value="long">Buys only</option>
                    <option value="short">Sells only</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">2</span>When you trade
              </h2>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="field">
                <label>Time zone for these hours</label>
                <select className="select" value={s.sessions.tz} onChange={(e) => up({ sessions: { ...s.sessions, tz: e.target.value } })}>
                  {tzs.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Add a market session</label>
                <div className="chips">
                  {PRESETS.map((p) => (
                    <button
                      key={p.id}
                      className="chip"
                      onClick={() => s.sessions.windows.length < 4 && up({ sessions: { ...s.sessions, windows: [...s.sessions.windows, presetIn(s.sessions.tz, p)] } })}
                    >
                      + {p.name}
                    </button>
                  ))}
                </div>
                <span className="hint">Market hours are converted into your time zone with today's clock change, so London stays 08:00–17:00 London time.</span>
              </div>
              {s.sessions.windows.map((w, i) => (
                <div className="win-row" key={i}>
                  <span className="small" style={{ width: 70 }}>Window {i + 1}</span>
                  <input className="input" type="time" value={w.start} onChange={(e) => up({ sessions: { ...s.sessions, windows: s.sessions.windows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) } })} />
                  <span>to</span>
                  <input className="input" type="time" value={w.end} onChange={(e) => up({ sessions: { ...s.sessions, windows: s.sessions.windows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) } })} />
                  {s.sessions.windows.length > 1 && (
                    <button className="act del" onClick={() => up({ sessions: { ...s.sessions, windows: s.sessions.windows.filter((_, j) => j !== i) } })} aria-label="Remove window">
                      <ITrash />
                    </button>
                  )}
                </div>
              ))}
              <div className="field">
                <label>Days</label>
                <div className="chips">
                  {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => {
                    const on = s.sessions.days.includes(i + 1);
                    return (
                      <button key={d} className={`chip ${on ? "on" : ""}`} onClick={() => up({ sessions: { ...s.sessions, days: on ? s.sessions.days.filter((x) => x !== i + 1) : [...s.sessions.days, i + 1].sort() } })}>
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">3</span>Conditions — all must line up
              </h2>
              <button className="btn sm primary" onClick={() => setPicking(!picking)} disabled={s.conditions.length >= 12}>
                <IPlus /> Add condition
              </button>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {picking && (
                <div className="cat-grid">
                  {[...new Set(CATALOG.map((c) => c.group))].map((g) => (
                    <div key={g} style={{ display: "contents" }}>
                      <div className="cat-g">{g}</div>
                      {CATALOG.filter((c) => c.group === g).map((c) => (
                        <button
                          key={c.type}
                          className="cat-item"
                          onClick={() => {
                            up({ conditions: [...s.conditions, c.make()] });
                            setPicking(false);
                          }}
                        >
                          <b>{c.name}</b>
                          <span>{c.hint}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
              {s.conditions.length === 0 && <div className="empty">Add the first thing you look for before taking a trade.</div>}
              {s.conditions.map((c, i) => (
                <div className="cond" key={i}>
                  <div className="cond-h">
                    <div>
                      <b>
                        {i + 1}. {label(c, s.tf)}
                      </b>
                      <div className="hint">{CATALOG.find((x) => x.type === c.type)?.hint}</div>
                    </div>
                    <button className="act del" onClick={() => up({ conditions: s.conditions.filter((_, j) => j !== i) })} aria-label="Remove condition">
                      <ITrash />
                    </button>
                  </div>
                  <div className="cond-f">
                    {"tf" in c && (
                      <div className="field">
                        <label>Timeframe</label>
                        <select className="select" value={c.tf} onChange={(e) => setCond(i, { ...c, tf: e.target.value } as Condition)}>
                          {TF_OPTS.map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {FIELDS[c.type].map((f) => {
                      const v = (c as Record<string, unknown>)[f.key];
                      const set = (x: unknown) => setCond(i, { ...c, [f.key]: x } as Condition);
                      return (
                        <div className="field" key={f.key}>
                          <label>{f.label}</label>
                          {f.kind === "select" ? (
                            <select className="select" value={String(v)} onChange={(e) => set(e.target.value)}>
                              {f.options!.map(([ov, ol]) => (
                                <option key={ov} value={ov}>
                                  {ol}
                                </option>
                              ))}
                            </select>
                          ) : f.kind === "bool" ? (
                            <button className={`switch ${v ? "on" : ""}`} onClick={() => set(!v)} aria-label={f.label} />
                          ) : f.kind === "time" ? (
                            <input className="input" type="time" value={String(v)} onChange={(e) => set(e.target.value)} />
                          ) : (
                            <input className="input" type="number" step={f.kind === "int" ? 1 : "any"} value={Number.isFinite(v as number) ? (v as number) : ""} onChange={(e) => set(e.target.value === "" ? NaN : Number(e.target.value))} />
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {c.type === "session_range" && <span className="hint">Times are in {s.sessions.tz}.</span>}
                </div>
              ))}
              <span className="hint">
                A trade fires on the first closed bar where every condition agrees on the same side, inside your sessions. Higher-timeframe conditions read their last closed bar.
              </span>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">4</span>Risk, stop and target
              </h2>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Position size</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <select className="select" value={s.risk.mode} onChange={(e) => up({ risk: { ...s.risk, mode: e.target.value as "percent" | "lots" } })}>
                      <option value="percent">Risk % of balance</option>
                      <option value="lots">Fixed lots</option>
                    </select>
                    <input className="input" type="number" step="any" style={{ width: 110 }} value={Number.isFinite(s.risk.value) ? s.risk.value : ""} onChange={(e) => up({ risk: { ...s.risk, value: Number(e.target.value) } })} />
                  </div>
                  <span className="hint">{s.risk.mode === "percent" ? "Lots are worked out in MT5 from the stop distance, so every trade risks the same share." : "Same lot size every trade."}</span>
                </div>
                <div className="field">
                  <label>Stop loss</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <select className="select" value={s.stop.kind} onChange={(e) => up({ stop: { ...s.stop, kind: e.target.value as Spec["stop"]["kind"], value: e.target.value === "atr" ? 1.5 : e.target.value === "swing" ? 10 : e.target.value === "points" ? 200 : 1 } })}>
                      <option value="atr">× ATR(14)</option>
                      <option value="swing">Beyond swing of N bars</option>
                      <option value="candle">Beyond signal candle</option>
                      <option value="points">Fixed points</option>
                    </select>
                    {s.stop.kind !== "candle" && <input className="input" type="number" step="any" style={{ width: 100 }} value={Number.isFinite(s.stop.value) ? s.stop.value : ""} onChange={(e) => up({ stop: { ...s.stop, value: Number(e.target.value) } })} />}
                  </div>
                </div>
                <div className="field">
                  <label>Extra stop buffer (points)</label>
                  <input className="input" type="number" step="any" value={s.stop.buffer} onChange={(e) => up({ stop: { ...s.stop, buffer: Number(e.target.value) || 0 } })} />
                  <span className="hint">MT5 points. On 5-digit FX 10 points = 1 pip; on gold usually 10 points = 0.10.</span>
                </div>
                <div className="field">
                  <label>Take profit</label>
                  <div className="row" style={{ flexWrap: "nowrap" }}>
                    <select className="select" value={s.target.kind} onChange={(e) => up({ target: { kind: e.target.value as Spec["target"]["kind"], value: e.target.value === "r" ? 2 : e.target.value === "atr" ? 3 : e.target.value === "points" ? 400 : 0 } })}>
                      <option value="r">R multiple of the stop</option>
                      <option value="atr">× ATR(14)</option>
                      <option value="points">Fixed points</option>
                      <option value="none">No fixed target</option>
                    </select>
                    {s.target.kind !== "none" && <input className="input" type="number" step="any" style={{ width: 100 }} value={Number.isFinite(s.target.value) ? s.target.value : ""} onChange={(e) => up({ target: { ...s.target, value: Number(e.target.value) } })} />}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">5</span>Managing the trade
              </h2>
            </div>
            <div className="card-b form-grid">
              <Opt label="Move stop to break-even at" unit="R" value={s.manage.breakevenAtR} def={1} onChange={(v) => up({ manage: { ...s.manage, breakevenAtR: v } })} />
              <Opt label="Trail the stop at" unit="× ATR" value={s.manage.trailAtr} def={2} onChange={(v) => up({ manage: { ...s.manage, trailAtr: v } })} hint="Starts once the trade is 1 R in profit." />
              <div className="field">
                <Opt label="Take partial profit at" unit="R" value={s.manage.partialAtR} def={1} onChange={(v) => up({ manage: { ...s.manage, partialAtR: v } })} />
                {s.manage.partialAtR != null && (
                  <div className="row">
                    <span className="small">Close</span>
                    <input className="input" type="number" style={{ width: 80 }} value={s.manage.partialPct} onChange={(e) => up({ manage: { ...s.manage, partialPct: Number(e.target.value) } })} />
                    <span className="small">% of the position</span>
                  </div>
                )}
              </div>
              <div className="field">
                <label>Close when the session ends</label>
                <button className={`switch ${s.manage.closeAtSessionEnd ? "on" : ""}`} onClick={() => up({ manage: { ...s.manage, closeAtSessionEnd: !s.manage.closeAtSessionEnd } })} aria-label="Close at session end" />
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-h">
              <h2>
                <span className="step-n">6</span>Limits and notes
              </h2>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Max trades per symbol per day</label>
                  <input className="input" type="number" value={s.limits.maxTradesPerDay} onChange={(e) => up({ limits: { ...s.limits, maxTradesPerDay: Number(e.target.value) } })} />
                </div>
                <div className="field">
                  <label>Max open at once (this edge)</label>
                  <input className="input" type="number" value={s.limits.maxOpen} onChange={(e) => up({ limits: { ...s.limits, maxOpen: Number(e.target.value) } })} />
                </div>
                <Opt label="Skip when the spread is above" unit="points" value={s.limits.maxSpreadPoints} def={30} onChange={(v) => up({ limits: { ...s.limits, maxSpreadPoints: v } })} />
              </div>
              <div className="field">
                <label>Notes — why this edge works, what you avoid</label>
                <textarea className="textarea" style={{ minHeight: 90 }} value={s.notes} onChange={(e) => up({ notes: e.target.value })} maxLength={4000} />
              </div>
            </div>
          </div>
        </div>

        <div className="aside">
          <div className="card">
            <div className="card-h">
              <h2>Mode</h2>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="seg" style={{ alignSelf: "flex-start" }}>
                {(["off", "alerts", "auto"] as Mode[]).map((m) => (
                  <button key={m} className={`${mode === m ? "on" : ""} ${m}`} onClick={() => setMode(m)}>
                    {MODE_LABEL[m]}
                  </button>
                ))}
              </div>
              <span className="hint">
                {mode === "auto"
                  ? "Takes every trade that lines up, by itself."
                  : mode === "alerts"
                    ? "Shows the setup on Overview; you press Take trade or Skip."
                    : "Watches and shows the checklist, but never trades."}
              </span>
              <button className="btn primary" onClick={save} disabled={saving}>
                {saving ? "Saving…" : id ? "Save changes" : "Save edge"}
              </button>
              {issue && (
                <div className="notice err">
                  {issue.path.join(" › ")}: {issue.message}
                </div>
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-h">
              <h2>In plain words</h2>
            </div>
            <div className="card-b">
              {summary ? (
                <ul className="summary-list">
                  {summary.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                  {s.conditions.map((c, i) => (
                    <li key={i}>✓ {label(c, s.tf)}</li>
                  ))}
                </ul>
              ) : (
                <span className="small">Fill in the steps to see the summary.</span>
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-h">
              <h2>History check</h2>
              <button className="btn sm" onClick={runReplay} disabled={replaying || !accountId}>
                <IHistory /> {replaying ? "Checking…" : "Run"}
              </button>
            </div>
            <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {!replay && <span className="small">Plays these rules over the bars your terminal has sent (up to 3,000 per chart) — in R, before spread and commission. Save the edge first so the terminal sends its charts.</span>}
              {replay && <ReplayView r={replay} />}
            </div>
          </div>
        </div>
      </div>

      {id && existing.data && existing.data.state.length > 0 && (
        <div className="card">
          <div className="card-h">
            <h2>Right now</h2>
            <Link href={`/journal?edge=${id}`} className="btn sm">
              This edge's trades
            </Link>
          </div>
          <div className="card-b board">
            {existing.data.state.map((st) => (
              <div className="bcard" key={st.symbol}>
                <div className="bcard-h">
                  <b>{st.symbol}</b>
                  <span className="small">
                    bar {fmtTime(st.bar_time)} · {st.in_session ? "in session" : "out of session"}
                  </span>
                </div>
                <Checklist items={st.checklist} />
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Opt({ label: l, unit, value, def, onChange, hint }: { label: string; unit: string; value: number | null; def: number; onChange: (v: number | null) => void; hint?: string }) {
  return (
    <div className="field">
      <label>{l}</label>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <button className={`switch ${value != null ? "on" : ""}`} onClick={() => onChange(value == null ? def : null)} aria-label={l} />
        {value != null && (
          <>
            <input className="input" type="number" step="any" style={{ width: 90 }} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(Number(e.target.value))} />
            <span className="small">{unit}</span>
          </>
        )}
      </div>
      {hint && value != null && <span className="hint">{hint}</span>}
    </div>
  );
}

function ReplayView({ r }: { r: Replay }) {
  const s = r.summary;
  const missing = r.results.filter((x) => x.missing.length);
  return (
    <>
      {missing.length > 0 && (
        <div className="notice">
          No bars yet for {missing.map((m) => `${m.symbol} (${m.missing.join(", ")})`).join("; ")}. Save the edge and keep the terminal connected — it sends them within seconds.
        </div>
      )}
      <div className="facts">
        <div>
          <span>Trades</span>
          <b>
            {s.trades}
            {s.open ? ` (+${s.open} open)` : ""}
          </b>
        </div>
        <div>
          <span>Win rate</span>
          <b>{pct(s.winRate)}</b>
        </div>
        <div>
          <span>Total</span>
          <b className={s.totalR >= 0 ? "pos" : "neg"}>{rr(s.totalR)}</b>
        </div>
        <div>
          <span>Average</span>
          <b>{rr(s.avgR)}</b>
        </div>
        <div>
          <span>Profit factor</span>
          <b>{s.profitFactor == null ? (s.wins ? "∞" : "—") : s.profitFactor.toFixed(2)}</b>
        </div>
        <div>
          <span>Worst drawdown</span>
          <b>{s.maxDrawdownR.toFixed(2)} R</b>
        </div>
      </div>
      <LineChart data={s.curve} unit={(v) => `${v.toFixed(2)} R`} height={170} empty="It didn't fire in this history" />
      {r.results
        .filter((x) => !x.missing.length)
        .map((x) => (
          <div className="small" key={x.symbol}>
            {x.symbol}: {x.bars} bars{x.from ? `, ${fmtTime(x.from)} → ${fmtTime(x.to)}` : ""}, {x.trades.length} trades
          </div>
        ))}
      {r.results.flatMap((x) => x.trades).length > 0 && (
        <details>
          <summary className="small" style={{ cursor: "pointer" }}>
            Last trades
          </summary>
          <table className="dt">
            <tbody>
              {r.results
                .flatMap((x) => x.trades)
                .sort((a, b) => b.time - a.time)
                .slice(0, 25)
                .map((t, i) => (
                  <tr key={i}>
                    <td className="small">{fmtTime(t.time)}</td>
                    <td>
                      <span className={`side-b ${t.side === 1 ? "buy" : "sell"}`}>{t.side === 1 ? "buy" : "sell"}</span> {t.symbol}
                    </td>
                    <td className="small">{priceFmt(t.entry)}</td>
                    <td className="small">{t.outcome}</td>
                    <td className={`r num ${t.r > 0 ? "pos" : t.r < 0 ? "neg" : ""}`}>{rr(t.r)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
