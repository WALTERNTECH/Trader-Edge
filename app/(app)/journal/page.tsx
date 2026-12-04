"use client";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/Skeleton";
import { useData, useFeed } from "@/components/feed";
import { PeriodPicker, range, qs, type PeriodKey } from "@/components/Period";
import { TradeDrawer, type Trade } from "@/components/TradeDrawer";
import { IDownload } from "@/components/icons";
import { fmtTime, money, priceFmt, rr } from "@/components/util";

export default function JournalPage() {
  return (
    <Suspense fallback={<Skeleton />}>
      <Journal />
    </Suspense>
  );
}

function Journal() {
  const sp = useSearchParams();
  const { feed } = useFeed();
  const [period, setPeriod] = useState<PeriodKey>("30d");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [account, setAccount] = useState("");
  const [edge, setEdge] = useState(sp.get("edge") ?? "");
  const [result, setResult] = useState<"" | "win" | "loss">("");
  const [open, setOpen] = useState<Trade | null>(null);
  const q = (sp.get("q") ?? "").toLowerCase();
  const r = range(period, custom);
  const params = qs({ from: r.from, to: r.to, account, edge });
  const { data, setData, error } = useData<{ trades: Trade[] }>(`/api/trades${params}`, 15_000);

  const rows = useMemo(() => {
    let t = data?.trades ?? [];
    if (q) t = t.filter((x) => [x.symbol, x.edge_name ?? "manual", x.notes, ...(x.tags ?? []), x.session ?? "", x.emotion ?? ""].join(" ").toLowerCase().includes(q));
    if (result === "win") t = t.filter((x) => x.net > 0);
    if (result === "loss") t = t.filter((x) => x.net < 0);
    return t;
  }, [data, q, result]);
  const net = rows.reduce((s, t) => s + t.net, 0);
  const R = rows.reduce((s, t) => s + (t.r_multiple ?? 0), 0);
  const wins = rows.filter((t) => t.net > 0).length;
  const cur = rows[0]?.currency ?? feed?.accounts[0]?.currency ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Journal</h1>
          <p>Every closed trade from your terminals, written down automatically — with the checklist that triggered it.</p>
        </div>
        <a className="btn" href={`/api/trades${qs({ from: r.from, to: r.to, account, edge, format: "csv" })}`}>
          <IDownload /> Export CSV
        </a>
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
          <select className="select" value={result} onChange={(e) => setResult(e.target.value as "" | "win" | "loss")} aria-label="Result">
            <option value="">Wins and losses</option>
            <option value="win">Wins</option>
            <option value="loss">Losses</option>
          </select>
        </div>
        <div className="mini-stats">
          <span>
            <b>{rows.length}</b> trades
          </span>
          <span>
            <b>{rows.length ? Math.round((wins / rows.length) * 100) : 0}%</b> won
          </span>
          <span>
            <b className={net > 0 ? "pos" : net < 0 ? "neg" : ""}>{money(net, cur, true)}</b>
          </span>
          <span>
            <b>{rr(R)}</b>
          </span>
        </div>
      </div>
      {q && <div className="notice info">Showing trades matching “{sp.get("q")}”.</div>}
      {!data ? (
        error ? <div className="notice err">{error}</div> : <Skeleton />
      ) : (
        <div className="card">
          {rows.length === 0 ? (
            <div className="empty">
              <b>No trades in this view</b>
              Closed trades arrive from the terminal on their own — including ones you place by hand.
            </div>
          ) : (
            <>
              <div className="dt-wrap scroll-x">
                <table className="dt">
                  <thead>
                    <tr>
                      <th>Closed</th>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th className="r">Lots</th>
                      <th className="r">Entry</th>
                      <th className="r">Exit</th>
                      <th className="r">Net</th>
                      <th className="r">R</th>
                      <th>Edge</th>
                      <th>Session</th>
                      <th>Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((t) => (
                      <tr key={t.id} className="click" onClick={() => setOpen(t)}>
                        <td className="small">{fmtTime(t.close_time)}</td>
                        <td>
                          <b>{t.symbol}</b>
                        </td>
                        <td>
                          <span className={`side-b ${t.side}`}>{t.side}</span>
                        </td>
                        <td className="r num">{t.volume}</td>
                        <td className="r num">{priceFmt(t.open_price)}</td>
                        <td className="r num">{priceFmt(t.close_price)}</td>
                        <td className={`r num ${t.net > 0 ? "pos" : t.net < 0 ? "neg" : ""}`}>
                          <b>{money(t.net, null, true)}</b>
                        </td>
                        <td className="r num">{rr(t.r_multiple)}</td>
                        <td>{t.edge_name ?? <span className="muted">Manual</span>}</td>
                        <td className="small">{t.session ?? "—"}</td>
                        <td>
                          {t.followed_plan === false && <span className="pill amber">Off plan</span>}
                          {t.rating && <span className="small"> {"★".repeat(t.rating)}</span>}
                          {(t.tags ?? []).slice(0, 2).map((x) => (
                            <span key={x} className="pill blue" style={{ marginLeft: 4 }}>
                              {x}
                            </span>
                          ))}
                          {!t.rating && !t.notes && !(t.tags ?? []).length && t.followed_plan == null && <span className="small muted">Add review</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="cards-m">
                {rows.map((t) => (
                  <div className="mcard" key={t.id} onClick={() => setOpen(t)}>
                    <div className="mline">
                      <b>
                        <span className={`side-b ${t.side}`}>{t.side}</span> {t.symbol}
                      </b>
                      <b className={`num ${t.net > 0 ? "pos" : t.net < 0 ? "neg" : ""}`}>{money(t.net, null, true)}</b>
                    </div>
                    <div className="mline small">
                      <span>
                        {fmtTime(t.close_time)} · {t.edge_name ?? "Manual"}
                      </span>
                      <span>{rr(t.r_multiple)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {open && (
        <TradeDrawer
          t={open}
          onClose={() => setOpen(null)}
          onSaved={(t) => {
            setOpen(t);
            setData((d) => (d ? { trades: d.trades.map((x) => (x.id === t.id ? t : x)) } : d));
          }}
        />
      )}
    </>
  );
}
