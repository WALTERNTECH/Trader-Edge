"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/Skeleton";
import { useData, useFeed } from "@/components/feed";
import { PeriodPicker, range, qs, type PeriodKey } from "@/components/Period";
import { Breakdown, Calendar, DayBars, LineChart } from "@/components/charts";
import { money, pct, rr } from "@/components/util";
import type { Analysis } from "@/lib/stats";

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Skeleton />}>
      <Analytics />
    </Suspense>
  );
}

function Kpi({ label, value, cls, foot }: { label: string; value: string; cls?: string; foot?: string }) {
  return (
    <div className="card kpi">
      <span className="label">{label}</span>
      <span className={`value sm num ${cls ?? ""}`}>{value}</span>
      {foot && <span className="foot">{foot}</span>}
    </div>
  );
}

function Analytics() {
  const sp = useSearchParams();
  const { feed } = useFeed();
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [account, setAccount] = useState("");
  const [edge, setEdge] = useState(sp.get("edge") ?? "");
  const [unit, setUnit] = useState<"net" | "r">("net");
  const r = range(period, custom);
  const { data, error } = useData<{ stats: Analysis; currency: string | null; startBalance: number | null }>(`/api/stats${qs({ from: r.from, to: r.to, account, edge })}`, 30_000);
  const s = data?.stats;
  const cur = data?.currency ?? null;
  const c = (x: number) => (x > 0 ? "pos" : x < 0 ? "neg" : "");

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p>How the period went: results, risk, and where your money comes from.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="period">
          <PeriodPicker value={period} onChange={setPeriod} custom={custom} setCustom={setCustom} />
          <select className="select" value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
            <option value="">All accounts</option>
            {feed?.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select className="select" value={edge} onChange={(e) => setEdge(e.target.value)} aria-label="Edge">
            <option value="">All edges & manual</option>
            {feed?.edges.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
            <option value="manual">Manual trades only</option>
          </select>
        </div>
        <div className="seg">
          <button className={unit === "net" ? "on" : ""} onClick={() => setUnit("net")}>
            Money
          </button>
          <button className={unit === "r" ? "on" : ""} onClick={() => setUnit("r")}>
            R
          </button>
        </div>
      </div>

      {!s ? (
        error ? <div className="notice err">{error}</div> : <Skeleton />
      ) : s.trades === 0 ? (
        <div className="card">
          <div className="empty">
            <b>No closed trades in this period</b>
            Pick a longer period, or let your edges trade — every closed trade is analysed here automatically.
          </div>
        </div>
      ) : (
        <>
          <div className="kpis-6">
            <Kpi label={`Net result${cur ? ` (${cur})` : ""}`} value={money(s.net, null, true)} cls={c(s.net)} foot={`${rr(s.totalR)} over ${s.trades} trades`} />
            <Kpi label="Win rate" value={pct(s.winRate)} foot={`${s.wins} won · ${s.losses} lost${s.breakeven ? ` · ${s.breakeven} flat` : ""}`} />
            <Kpi label="Profit factor" value={s.profitFactor == null ? "∞" : s.profitFactor.toFixed(2)} foot={`${money(s.grossWin)} won / ${money(s.grossLoss)} lost`} />
            <Kpi label="Expectancy" value={money(s.expectancy, null, true)} cls={c(s.expectancy)} foot={`per trade · ${s.avgR == null ? "—" : rr(s.avgR)} average`} />
            <Kpi label="Max drawdown" value={money(-s.maxDrawdown)} cls={s.maxDrawdown > 0 ? "neg" : ""} foot={s.maxDrawdownPct != null ? `${s.maxDrawdownPct.toFixed(1)}% from peak` : "on closed trades"} />
            <Kpi label="Average win / loss" value={`${money(s.avgWin)} / ${money(s.avgLoss)}`} foot={s.avgLoss ? `ratio ${(s.avgWin / s.avgLoss).toFixed(2)}` : ""} />
          </div>
          <div className="kpis-6">
            <Kpi label="Best trade" value={money(s.best, null, true)} cls={c(s.best)} />
            <Kpi label="Worst trade" value={money(s.worst, null, true)} cls={c(s.worst)} />
            <Kpi label="Longest win streak" value={String(s.bestStreak)} />
            <Kpi label="Longest losing streak" value={String(s.worstStreak)} />
            <Kpi label="Green days" value={`${s.greenDays} / ${s.tradingDays}`} foot={s.tradingDays ? `${Math.round((s.greenDays / s.tradingDays) * 100)}% of trading days` : ""} />
            <Kpi label="Followed the plan" value={s.planRate == null ? "—" : pct(s.planRate)} foot={s.avgHoldMin != null ? `average hold ${s.avgHoldMin < 90 ? `${Math.round(s.avgHoldMin)} min` : `${(s.avgHoldMin / 60).toFixed(1)} h`}` : ""} />
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-h">
                <h2>Equity curve</h2>
                <span className="small">Closed trades, running total</span>
              </div>
              <div className="card-b">
                <LineChart data={s.curve} unit={(v) => money(v, cur, true)} />
              </div>
            </div>
            <div className="card">
              <div className="card-h">
                <h2>Daily results</h2>
              </div>
              <div className="card-b">
                <DayBars data={s.daily} cur={cur} />
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-h">
                <h2>Calendar</h2>
              </div>
              <div className="card-b">
                <Calendar daily={s.daily} cur={cur} />
              </div>
            </div>
            <div className="card">
              <div className="card-h">
                <h2>By session</h2>
                <span className="small">When the trade was opened</span>
              </div>
              <div className="card-b">
                <Breakdown rows={s.bySession} cur={cur} mode={unit} />
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-h">
                <h2>By edge</h2>
              </div>
              <div className="card-b">
                <Breakdown rows={s.byEdge} cur={cur} mode={unit} />
              </div>
            </div>
            <div className="card">
              <div className="card-h">
                <h2>By symbol</h2>
              </div>
              <div className="card-b">
                <Breakdown rows={s.bySymbol} cur={cur} mode={unit} />
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-h">
                <h2>By weekday</h2>
              </div>
              <div className="card-b">
                <Breakdown rows={s.byWeekday} cur={cur} mode={unit} />
              </div>
            </div>
            <div className="card">
              <div className="card-h">
                <h2>By hour opened</h2>
                <span className="small">{feed?.user.tz}</span>
              </div>
              <div className="card-b">
                <Breakdown rows={s.byHour} cur={cur} mode={unit} />
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-h">
                <h2>Buys vs sells · system vs hand</h2>
              </div>
              <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <Breakdown rows={s.bySide} cur={cur} mode={unit} />
                <Breakdown rows={s.bySource} cur={cur} mode={unit} />
              </div>
            </div>
            <div className="card">
              <div className="card-h">
                <h2>R distribution</h2>
                <span className="small">How big wins and losses were, in units of risk</span>
              </div>
              <div className="card-b bd">
                {s.rDist.map((b) => {
                  const m = Math.max(1, ...s.rDist.map((x) => x.count));
                  const neg = b.key.startsWith("−") || b.key.startsWith("≤") || b.key.startsWith("-");
                  return (
                    <div className="bd-row" key={b.key}>
                      <span className="bd-k">{b.key}</span>
                      <span className="bd-bar">
                        <i style={{ width: `${(b.count / m) * 100}%`, background: neg ? "#dc2626" : "#16a34a" }} />
                      </span>
                      <span className="bd-v num">{b.count}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
