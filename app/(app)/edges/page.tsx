"use client";

import Link from "next/link";
import { useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import { useFeed, useData } from "@/components/feed";
import { IPlus } from "@/components/icons";
import { api, money, rr, MODE_LABEL } from "@/components/util";

type Mode = "off" | "alerts" | "auto";
type EdgeRow = { id: string; name: string; mode: Mode; account_name: string | null; account_status: string | null; summary: string[]; trades: number; wins: number; net: number; total_r: number; open: number; updated_at: string };

export default function Edges() {
  const { toast, refresh, feed } = useFeed();
  const { data, reload } = useData<{ edges: EdgeRow[] }>("/api/edges", 10_000);
  const [busy, setBusy] = useState<string | null>(null);
  if (!data) return <Skeleton />;
  const cur = feed?.accounts[0]?.currency ?? null;

  async function setMode(e: EdgeRow, mode: Mode) {
    if (mode === "auto" && !confirm(`Put "${e.name}" on Auto? It will open real trades on ${e.account_name} whenever every condition lines up.`)) return;
    setBusy(e.id);
    try {
      await api(`/api/edges/${e.id}`, { method: "PATCH", body: { mode } });
      toast(`${e.name}: ${MODE_LABEL[mode]}`);
      await reload();
      await refresh();
    } catch (err) {
      toast((err as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Edges</h1>
          <p>Your saved methods. Each one watches its symbols on every closed bar.</p>
        </div>
        <Link href="/edges/new" className="btn primary">
          <IPlus /> New edge
        </Link>
      </div>
      {data.edges.length === 0 ? (
        <div className="card">
          <div className="empty">
            <b>No edges yet</b>
            Write down what you look for before you take a trade — your trend filter, your trigger, your sessions and your risk.
            <div style={{ marginTop: 14 }}>
              <Link href="/edges/new" className="btn primary">
                Create your first edge
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="edges">
          {data.edges.map((e) => (
            <div className="card ecard" key={e.id}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <Link href={`/edges/${e.id}`}>
                  <h2>{e.name}</h2>
                  <span className="small">{e.account_name ?? "No account"}</span>
                </Link>
                <div className="seg">
                  {(["off", "alerts", "auto"] as Mode[]).map((m) => (
                    <button key={m} className={`${e.mode === m ? "on" : ""} ${m}`} disabled={busy === e.id} onClick={() => e.mode !== m && setMode(e, m)}>
                      {MODE_LABEL[m]}
                    </button>
                  ))}
                </div>
              </div>
              <ul>
                {e.summary.slice(0, 4).map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <div className="mini-stats">
                <span>
                  Trades <b>{e.trades}</b>
                </span>
                <span>
                  Won <b>{e.trades ? Math.round((e.wins / e.trades) * 100) : 0}%</b>
                </span>
                <span>
                  Net <b className={e.net > 0 ? "pos" : e.net < 0 ? "neg" : ""}>{money(e.net, cur, true)}</b>
                </span>
                <span>
                  <b>{rr(e.total_r)}</b>
                </span>
                <span>
                  Open <b>{e.open}</b>
                </span>
              </div>
              <div className="row">
                <Link href={`/edges/${e.id}`} className="btn sm">
                  Edit rules
                </Link>
                <Link href={`/journal?edge=${e.id}`} className="btn sm">
                  Journal
                </Link>
                <Link href={`/analytics?edge=${e.id}`} className="btn sm">
                  Analysis
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
