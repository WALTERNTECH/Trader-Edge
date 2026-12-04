"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "./util";

// Same chart language as NEXGEN: thin grid, 2px line, soft area, crosshair tooltip.
// Profit and loss go both ways, so every chart here has a zero line.

const GOOD = "#16a34a";
const BAD = "#dc2626";
const BLUE = "#2f5bea";

function useWidth(fallback = 560) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function nice(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const shortDate = (iso: string) => new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const compact = (v: number) => (Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(0)}k` : Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(1));

/** Running total over time (equity curve in money or R). */
export function LineChart({ data, unit, height = 240, empty = "No closed trades in this period" }: { data: { t: string | number; v: number }[]; unit: (v: number) => string; height?: number; empty?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  if (!data.length)
    return (
      <div className="chart-empty" ref={ref}>
        {empty}
      </div>
    );
  const pts = [{ t: data[0].t, v: 0 }, ...data];
  const pad = { l: 46, r: 12, t: 12, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const lo = Math.min(0, ...pts.map((d) => d.v));
  const hi = Math.max(0, ...pts.map((d) => d.v));
  const step = nice((hi - lo || 1) / 4);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step || step;
  const x = (i: number) => pad.l + (pts.length <= 1 ? 0 : (i / (pts.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - min) / (max - min)) * ih;
  const line = pts.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join(" ");
  const area = `${line} L${x(pts.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(6));
  const last = pts[pts.length - 1].v;
  const color = last >= 0 ? GOOD : BAD;
  const label = (t: string | number) => (typeof t === "number" ? new Date(t * 1000).toISOString() : t);
  const every = Math.ceil(pts.length / Math.max(3, Math.floor(W / 110)));
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label="Running total"
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((px - pad.l) / iw) * (pts.length - 1)))));
        }}
      >
        <defs>
          <linearGradient id="eq" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.2" />
            <stop offset="1" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <g className="grid">
          {ticks.map((t) => (
            <line key={t} x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
          ))}
        </g>
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeWidth={1} />
        <g className="axis">
          {ticks.map((t) => (
            <text key={t} x={pad.l - 8} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          ))}
          {pts.map((d, i) =>
            i > 0 && (i % every === 0 || i === pts.length - 1) ? (
              <text key={i} x={x(i)} y={height - 6} textAnchor="middle">
                {shortDate(label(d.t))}
              </text>
            ) : null,
          )}
        </g>
        <path d={area} fill="url(#eq)" />
        <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#c3cad6" strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={y(pts[hover].v)} r={5} fill={color} stroke="#fff" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hover !== null && hover > 0 && (
        <div className="tip" style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(pts[hover].v) / height) * 100}%` }}>
          <b>{new Date(label(pts[hover].t)).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</b> · trade {hover} · {unit(pts[hover].v)}
        </div>
      )}
    </div>
  );
}

/** One bar per day, green above zero and red below. */
export function DayBars({ data, cur, height = 220 }: { data: { day: string; net: number; trades: number }[]; cur: string | null; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth();
  if (!data.length)
    return (
      <div className="chart-empty" ref={ref}>
        No trading days in this period
      </div>
    );
  const pad = { l: 46, r: 6, t: 10, b: 24 };
  const iw = W - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const m = nice(Math.max(1, ...data.map((d) => Math.abs(d.net))));
  const hasNeg = data.some((d) => d.net < 0);
  const hasPos = data.some((d) => d.net > 0);
  const top = hasPos ? m : 0;
  const bot = hasNeg ? -m : 0;
  const y = (v: number) => pad.t + ih - ((v - bot) / (top - bot || 1)) * ih;
  const slot = iw / data.length;
  const bw = Math.max(3, Math.min(26, slot - 4));
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label="Profit and loss per day">
        <g className="grid">
          {[top, 0, bot].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
            <line key={t} x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
          ))}
        </g>
        <g className="axis">
          {[top, 0, bot].filter((v, i, a) => a.indexOf(v) === i).map((t) => (
            <text key={t} x={pad.l - 8} y={y(t) + 4} textAnchor="end">
              {compact(t)}
            </text>
          ))}
          {data.map((d, i) =>
            i % Math.max(1, Math.ceil(40 / slot)) === 0 ? (
              <text key={d.day} x={pad.l + slot * i + slot / 2} y={height - 6} textAnchor="middle">
                {shortDate(d.day)}
              </text>
            ) : null,
          )}
        </g>
        {data.map((d, i) => {
          const x0 = pad.l + slot * i + (slot - bw) / 2;
          const y0 = y(Math.max(0, d.net));
          const h = Math.max(1.5, Math.abs(y(d.net) - y(0)));
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              <rect x={x0} y={d.net >= 0 ? y0 : y(0)} width={bw} height={h} rx={Math.min(3, bw / 2)} fill={d.net >= 0 ? GOOD : BAD} opacity={hover === null || hover === i ? 1 : 0.45} />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="tip" style={{ left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%`, top: "20%" }}>
          <b>{shortDate(data[hover].day)}</b> · {money(data[hover].net, cur, true)} · {data[hover].trades} trade{data[hover].trades === 1 ? "" : "s"}
        </div>
      )}
    </div>
  );
}

/** A breakdown as rows with a bar each — sessions, weekdays, symbols, edges. */
export function Breakdown({ rows, cur, mode = "net" }: { rows: { key: string; trades: number; wins: number; net: number; r: number; winRate: number }[]; cur: string | null; mode?: "net" | "r" }) {
  if (!rows.length) return <div className="chart-empty">Nothing yet</div>;
  const v = (r: (typeof rows)[number]) => (mode === "net" ? r.net : r.r);
  const m = Math.max(...rows.map((r) => Math.abs(v(r))), 1e-9);
  return (
    <div className="bd">
      {rows.map((r) => (
        <div key={r.key} className="bd-row">
          <span className="bd-k">{r.key}</span>
          <span className="bd-bar">
            <i style={{ width: `${(Math.abs(v(r)) / m) * 100}%`, background: v(r) >= 0 ? GOOD : BAD }} />
          </span>
          <span className={`bd-v num ${v(r) > 0 ? "pos" : v(r) < 0 ? "neg" : ""}`}>{mode === "net" ? money(r.net, null, true) : `${r.r >= 0 ? "+" : ""}${r.r.toFixed(1)}R`}</span>
          <span className="bd-s num">
            {r.trades} · {Math.round(r.winRate * 100)}%
          </span>
        </div>
      ))}
      <div className="bd-foot small">
        {cur ? `Net in ${cur}` : "Net"} · trades · win rate
      </div>
    </div>
  );
}

/** Month calendar of daily results. */
export function Calendar({ daily, cur }: { daily: { day: string; net: number; trades: number }[]; cur: string | null }) {
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const last = daily.length ? daily[daily.length - 1].day : new Date().toISOString().slice(0, 10);
  const [ym, setYm] = useState(last.slice(0, 7));
  useEffect(() => setYm(last.slice(0, 7)), [last]);
  const [y, mo] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, mo - 1, 1));
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`)];
  const m = Math.max(1, ...daily.filter((d) => d.day.startsWith(ym)).map((d) => Math.abs(d.net)));
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, mo - 1 + n, 1));
    setYm(d.toISOString().slice(0, 7));
  };
  const monthNet = daily.filter((d) => d.day.startsWith(ym)).reduce((s, d) => s + d.net, 0);
  return (
    <div className="cal">
      <div className="cal-h">
        <button className="btn sm" onClick={() => shift(-1)} aria-label="Previous month">
          ‹
        </button>
        <b>{first.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" })}</b>
        <span className={`num ${monthNet > 0 ? "pos" : monthNet < 0 ? "neg" : "muted"}`}>{money(monthNet, cur, true)}</span>
        <button className="btn sm" onClick={() => shift(1)} aria-label="Next month">
          ›
        </button>
      </div>
      <div className="cal-g">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className="cal-wd">
            {d}
          </span>
        ))}
        {cells.map((c, i) => {
          if (!c) return <span key={i} />;
          const d = byDay.get(c);
          const a = d ? 0.15 + 0.55 * (Math.abs(d.net) / m) : 0;
          return (
            <span
              key={c}
              className={`cal-d ${d ? (d.net >= 0 ? "up" : "down") : ""}`}
              style={d ? { background: d.net >= 0 ? `rgba(22,163,74,${a})` : `rgba(220,38,38,${a})` } : undefined}
              title={d ? `${c}: ${money(d.net, cur, true)}, ${d.trades} trades` : c}
            >
              <em>{Number(c.slice(8))}</em>
              {d && <small className="num">{compact(d.net)}</small>}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export const COLORS = { GOOD, BAD, BLUE };
