"use client";

import { useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import { useData } from "@/components/feed";
import { Checklist } from "@/components/Checklist";
import { fmtTime, priceFmt, type CheckItem } from "@/components/util";

type Sig = { id: string; symbol: string; tf: string; side: number; status: string; reason: string | null; checklist: CheckItem[]; entry_ref: number | null; sl_dist: number | null; tp_dist: number | null; created_at: string; edge_name: string; account_name: string };

const STATUS: Record<string, [string, string]> = {
  queued: ["Sent", "blue"],
  filled: ["Taken", "green"],
  approved: ["You took it", "green"],
  awaiting: ["Waiting for you", "amber"],
  blocked: ["Not taken", "amber"],
  rejected: ["Refused by MT5", "red"],
  expired: ["Expired", "gray"],
  skipped: ["Skipped", "gray"],
};
const TABS = [
  ["", "All"],
  ["filled", "Taken"],
  ["awaiting", "Waiting"],
  ["blocked", "Not taken"],
  ["rejected", "Refused"],
  ["skipped", "Skipped"],
] as const;

export default function Signals() {
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useData<{ signals: Sig[] }>(`/api/signals${status ? `?status=${status}` : ""}`, 5000);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Signals</h1>
          <p>Every time all of an edge's conditions lined up — taken or not, and why.</p>
        </div>
      </div>
      <div className="tabs">
        {TABS.map(([v, l]) => (
          <button key={v} className={status === v ? "on" : ""} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {!data ? (
        <Skeleton />
      ) : (
        <div className="card">
          {data.signals.length === 0 && (
            <div className="empty">
              <b>No signals yet</b>
              When an edge's conditions all line up inside its sessions, it appears here.
            </div>
          )}
          {data.signals.map((s) => {
            const [txt, col] = STATUS[s.status] ?? [s.status, "gray"];
            return (
              <div key={s.id} style={{ borderBottom: "1px solid var(--line)" }}>
                <div className="log-row" style={{ cursor: "pointer", borderBottom: 0 }} onClick={() => setOpen(open === s.id ? null : s.id)}>
                  <span className="small">{fmtTime(s.created_at)}</span>
                  <span>
                    <span className={`pill ${col}`}>{txt}</span>
                  </span>
                  <span>
                    <span className={`side-b ${s.side === 1 ? "buy" : "sell"}`}>{s.side === 1 ? "Buy" : "Sell"}</span> <b>{s.symbol}</b> · {s.tf} · {s.edge_name}
                    {s.reason && <div className="small">{s.reason}</div>}
                  </span>
                  <span className="small">{s.entry_ref ? `near ${priceFmt(s.entry_ref)}` : ""}</span>
                </div>
                {open === s.id && (
                  <div style={{ padding: "0 18px 14px" }}>
                    <Checklist items={s.checklist} side={s.side} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
