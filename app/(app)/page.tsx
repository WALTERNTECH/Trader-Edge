"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import { useFeed } from "@/components/feed";
import { Checklist, Meter } from "@/components/Checklist";
import { api, ago, fmtTime, money, rr, priceFmt, distFmt, MODE_LABEL, MODE_PILL, type Position, type Awaiting, type BoardRow } from "@/components/util";

function Kpi({ label, value, cls, foot, unit }: { label: string; value: string; cls?: string; foot?: string; unit?: string | null }) {
  return (
    <div className="card kpi">
      <span className="label">{label}</span>
      <span className={`value num ${cls ?? ""}`}>
        {value}
        {unit && <span className="unit">{unit}</span>}
      </span>
      {foot && <span className="foot">{foot}</span>}
    </div>
  );
}

export default function Overview() {
  const { feed, error } = useFeed();
  if (!feed) return error ? <div className="notice err">{error}</div> : <Skeleton />;
  const cur = feed.accounts[0]?.currency ?? null;
  const floating = feed.positions.reduce((s, p) => s + p.profit + p.swap, 0);
  const auto = feed.edges.filter((e) => e.mode === "auto").length;
  const ask = feed.edges.filter((e) => e.mode === "alerts").length;
  const online = feed.accounts.filter((a) => a.online);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p>
            {auto} edge{auto === 1 ? "" : "s"} on Auto · {ask} asking first · {feed.positions.length} open trade{feed.positions.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link href="/connect" className="btn only-m">
            Connect MT5
          </Link>
          <Link href="/activity" className="btn only-m">
            Activity
          </Link>
          <Link href="/edges/new" className="btn primary">
            New edge
          </Link>
        </div>
      </div>

      {feed.accounts.length === 0 ? (
        <div className="notice info">
          Start by connecting your MT5 terminal — EdgePilot reads prices and places trades through it. <Link href="/connect" style={{ textDecoration: "underline", fontWeight: 600 }}>Connect MT5</Link>
        </div>
      ) : online.length === 0 ? (
        <div className="notice">
          No terminal is connected right now, so no edge can trade. Open MT5 with the EdgePilot bridge EA on a chart. <Link href="/connect" style={{ textDecoration: "underline" }}>How to connect</Link>
        </div>
      ) : feed.edges.length === 0 ? (
        <div className="notice info">
          Terminal connected. Now save your edge: the conditions that must line up, your sessions and your risk. <Link href="/edges/new" style={{ textDecoration: "underline", fontWeight: 600 }}>Create an edge</Link>
        </div>
      ) : null}
      {feed.accounts.some((a) => a.online && a.trade_allowed === false) && (
        <div className="notice err">AutoTrading is off inside MT5 (the Algo Trading button in the terminal toolbar). EdgePilot can watch, but trades will be refused until it is green.</div>
      )}

      {feed.awaiting.length > 0 && <Approvals items={feed.awaiting} />}

      <div className="kpis">
        <Kpi label="Today" value={money(feed.today.net, null, true)} unit={cur} cls={feed.today.net > 0 ? "pos" : feed.today.net < 0 ? "neg" : ""} foot={`${feed.today.trades} closed · ${rr(feed.today.r)}`} />
        <Kpi label="This week" value={money(feed.week.net, null, true)} unit={cur} cls={feed.week.net > 0 ? "pos" : feed.week.net < 0 ? "neg" : ""} foot={`${feed.week.trades} closed · ${feed.week.trades ? Math.round((feed.week.wins / feed.week.trades) * 100) : 0}% won`} />
        <Kpi label="Open P/L" value={money(floating, null, true)} unit={cur} cls={floating > 0 ? "pos" : floating < 0 ? "neg" : ""} foot={`${feed.positions.length} position${feed.positions.length === 1 ? "" : "s"} open`} />
        <Kpi label="Equity" value={money(feed.accounts.reduce((s, a) => s + (a.equity ?? 0), 0))} unit={cur} foot={`${online.length} of ${feed.accounts.length} terminal${feed.accounts.length === 1 ? "" : "s"} live`} />
      </div>

      {feed.accounts.length > 0 && (
        <div className="acct-row">
          {feed.accounts.map((a) => {
            const dd = a.day_start_equity && a.equity != null ? ((a.equity - a.day_start_equity) / a.day_start_equity) * 100 : null;
            return (
              <div className="card acct" key={a.id}>
                <div className="acct-top">
                  <b>{a.name}</b>
                  <span className={`pill ${a.online ? "green" : "gray"}`}>
                    <span className={`dot ${a.online ? "ok" : "off"}`} />
                    {a.online ? "Live" : a.last_seen_at ? `Offline · ${ago(a.last_seen_at)}` : "Waiting"}
                  </span>
                </div>
                <div className="small">
                  {a.company ?? "—"} · {a.login ?? "—"} {a.trading_enabled ? "" : "· algo trading OFF"}
                </div>
                <div className="acct-nums">
                  <div>
                    <span>Balance</span>
                    <b>{money(a.balance)}</b>
                  </div>
                  <div>
                    <span>Equity</span>
                    <b>{money(a.equity)}</b>
                  </div>
                  <div>
                    <span>Today</span>
                    <b className={dd == null ? "" : dd >= 0 ? "pos" : "neg"}>{dd == null ? "—" : `${dd >= 0 ? "+" : "−"}${Math.abs(dd).toFixed(2)}%`}</b>
                  </div>
                </div>
                {a.daily_loss_pct && <div className="small">Daily loss limit {a.daily_loss_pct}%</div>}
              </div>
            );
          })}
        </div>
      )}

      <div className="card">
        <div className="card-h">
          <h2>Live checklist</h2>
          <span className="small">Every edge, every symbol — read on each closed bar</span>
        </div>
        <div className="card-b">
          {feed.board.length === 0 ? (
            <div className="empty">
              <b>Nothing to show yet</b>
              Once an edge is saved and the terminal sends its bars, you'll see each condition tick here as the market moves.
            </div>
          ) : (
            <div className="board">
              {feed.board.map((b) => (
                <BoardCard key={`${b.edge_id}|${b.symbol}`} b={b} />
              ))}
            </div>
          )}
        </div>
      </div>

      <Positions rows={feed.positions} />

      <div className="card">
        <div className="card-h">
          <h2>Recent activity</h2>
          <Link href="/activity" className="btn sm">
            View all
          </Link>
        </div>
        <div>
          {feed.events.length === 0 && <div className="empty">Nothing yet.</div>}
          {feed.events.map((e) => (
            <div className="log-row" key={e.id}>
              <span className="small">{fmtTime(e.created_at)}</span>
              <span>
                <span className={`pill ${e.level === "error" ? "red" : e.level === "warn" ? "amber" : e.level === "trade" ? "blue" : "gray"}`}>{e.level === "trade" ? "trade" : e.level}</span>
              </span>
              <span>{e.message}</span>
              <span />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function BoardCard({ b }: { b: BoardRow }) {
  const allL = b.total > 0 && b.long_ok === b.total;
  const allS = b.total > 0 && b.short_ok === b.total;
  return (
    <div className={`bcard ${allL ? "ready-long" : allS ? "ready-short" : ""}`}>
      <div className="bcard-h">
        <div>
          <b>
            {b.symbol} · {b.tf}
          </b>
          <div className="small">
            <Link href={`/edges/${b.edge_id}`} style={{ textDecoration: "underline" }}>
              {b.edge_name}
            </Link>{" "}
            · bar {new Date(b.bar_time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-end" }}>
          <span className={`pill ${MODE_PILL[b.mode]}`}>{MODE_LABEL[b.mode]}</span>
          <span className={`pill ${b.in_session ? "blue" : "gray"}`}>{b.in_session ? "In session" : "Out of session"}</span>
        </div>
      </div>
      <div className="meter">
        <span>
          Buy {b.long_ok}/{b.total} <Meter ok={b.long_ok} total={b.total} color="#16a34a" />
        </span>
        <span>
          Sell {b.short_ok}/{b.total} <Meter ok={b.short_ok} total={b.total} color="#dc2626" />
        </span>
      </div>
      <Checklist items={b.checklist} />
    </div>
  );
}

function Approvals({ items }: { items: Awaiting[] }) {
  const { refresh, toast } = useFeed();
  const [busy, setBusy] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  async function act(id: string, action: "take" | "skip") {
    setBusy(id);
    try {
      await api(`/api/signals/${id}`, { body: { action } });
      toast(action === "take" ? "Sent to the terminal" : "Skipped");
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
      await refresh();
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="card approve">
      <div className="card-h">
        <h2>Waiting for you</h2>
        <span className="small">Edges set to “Ask me first” — every condition lined up</span>
      </div>
      <div className="card-b">
        {items.map((s) => {
          const left = Math.max(0, Math.round((Date.parse(s.expires_at) - Date.now()) / 1000));
          return (
            <div className="approve-row" key={s.id}>
              <span className={`side-b ${s.side === 1 ? "buy" : "sell"}`}>{s.side === 1 ? "Buy" : "Sell"}</span>
              <div style={{ flex: 1, minWidth: 200 }}>
                <b>
                  {s.symbol} · {s.tf}
                </b>{" "}
                <span className="small">
                  {s.edge_name} · {s.account_name} · near {priceFmt(s.entry_ref)} · stop {distFmt(s.sl_dist)} away{s.tp_dist ? ` · target ${distFmt(s.tp_dist)} away` : ""}
                </span>
                <details style={{ marginTop: 6 }}>
                  <summary className="small" style={{ cursor: "pointer" }}>
                    Why: {s.checklist.length} conditions
                  </summary>
                  <Checklist items={s.checklist} side={s.side} />
                </details>
              </div>
              <span className="small num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left</span>
              <button className="btn success" disabled={busy === s.id} onClick={() => act(s.id, "take")}>
                Take trade
              </button>
              <button className="btn" disabled={busy === s.id} onClick={() => act(s.id, "skip")}>
                Skip
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Positions({ rows }: { rows: Position[] }) {
  const { refresh, toast } = useFeed();
  const [busy, setBusy] = useState<string | null>(null);
  async function close(p: Position) {
    if (!confirm(`Close ${p.side} ${p.volume} ${p.symbol} at market?`)) return;
    setBusy(p.ticket);
    try {
      await api("/api/positions/close", { body: { account_id: p.account_id, ticket: p.ticket } });
      toast("Close sent to the terminal");
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }
  const rNow = (p: Position) => {
    if (!p.first_sl || p.price == null) return null;
    const d = Math.abs(p.open_price - p.first_sl);
    return d > 0 ? ((p.price - p.open_price) * (p.side === "buy" ? 1 : -1)) / d : null;
  };
  return (
    <div className="card">
      <div className="card-h">
        <h2>Open positions</h2>
        <span className="small">Straight from the terminal</span>
      </div>
      {rows.length === 0 ? (
        <div className="empty">No open positions.</div>
      ) : (
        <>
          <div className="dt-wrap scroll-x">
            <table className="dt">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Side</th>
                  <th className="r">Lots</th>
                  <th className="r">Entry</th>
                  <th className="r">Price</th>
                  <th className="r">Stop</th>
                  <th className="r">Target</th>
                  <th className="r">R now</th>
                  <th className="r">P/L</th>
                  <th>Edge</th>
                  <th>Opened</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => {
                  const pl = p.profit + p.swap;
                  return (
                    <tr key={p.account_id + p.ticket}>
                      <td>
                        <b>{p.symbol}</b>
                      </td>
                      <td>
                        <span className={`side-b ${p.side}`}>{p.side}</span>
                      </td>
                      <td className="r num">{p.volume}</td>
                      <td className="r num">{priceFmt(p.open_price)}</td>
                      <td className="r num">{priceFmt(p.price)}</td>
                      <td className="r num">{priceFmt(p.sl)}</td>
                      <td className="r num">{priceFmt(p.tp)}</td>
                      <td className="r num">{rr(rNow(p))}</td>
                      <td className={`r num ${pl > 0 ? "pos" : pl < 0 ? "neg" : ""}`}>
                        <b>{money(pl, p.currency, true)}</b>
                      </td>
                      <td>{p.edge_name ?? <span className="muted">Manual</span>}</td>
                      <td className="small">{fmtTime(p.open_time)}</td>
                      <td>
                        <button className="btn sm danger" disabled={busy === p.ticket} onClick={() => close(p)}>
                          Close
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="cards-m">
            {rows.map((p) => {
              const pl = p.profit + p.swap;
              return (
                <div className="mcard" key={p.account_id + p.ticket}>
                  <div className="mline">
                    <b>
                      <span className={`side-b ${p.side}`}>{p.side}</span> {p.volume} {p.symbol}
                    </b>
                    <b className={`num ${pl > 0 ? "pos" : pl < 0 ? "neg" : ""}`}>{money(pl, p.currency, true)}</b>
                  </div>
                  <div className="mline small">
                    <span>
                      {priceFmt(p.open_price)} → {priceFmt(p.price)} · SL {priceFmt(p.sl)} · TP {priceFmt(p.tp)}
                    </span>
                    <span>{rr(rNow(p))}</span>
                  </div>
                  <div className="mline">
                    <span className="small">{p.edge_name ?? "Manual"}</span>
                    <button className="btn sm danger" disabled={busy === p.ticket} onClick={() => close(p)}>
                      Close
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
