"use client";

import { useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import { useData } from "@/components/feed";
import { fmtTime, type EventRow } from "@/components/util";

const LEVELS = [
  ["", "Everything"],
  ["trade", "Trades"],
  ["warn", "Skipped & warnings"],
  ["error", "Errors"],
] as const;

export default function Activity() {
  const [level, setLevel] = useState("");
  const { data } = useData<{ events: EventRow[] }>(`/api/events${level ? `?level=${level}` : ""}`, 5000);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p>Everything EdgePilot and the terminal did, newest first.</p>
        </div>
      </div>
      <div className="tabs">
        {LEVELS.map(([v, l]) => (
          <button key={v} className={level === v ? "on" : ""} onClick={() => setLevel(v)}>
            {l}
          </button>
        ))}
      </div>
      {!data ? (
        <Skeleton />
      ) : (
        <div className="card">
          {data.events.length === 0 && <div className="empty">Nothing here yet.</div>}
          {data.events.map((e) => (
            <div className="log-row" key={e.id}>
              <span className="small">{fmtTime(e.created_at)}</span>
              <span>
                <span className={`pill ${e.level === "error" ? "red" : e.level === "warn" ? "amber" : e.level === "trade" ? "blue" : "gray"}`}>{e.level}</span>
              </span>
              <span>{e.message}</span>
              <span className="small">{[e.edge_name, e.account_name].filter(Boolean).join(" · ")}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
