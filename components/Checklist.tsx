"use client";

import type { CheckItem } from "./util";

/** The edge's conditions with a tick per side: B = allows a buy, S = allows a sell. */
export function Checklist({ items, side }: { items: CheckItem[]; side?: number }) {
  if (!items?.length) return <div className="small">No checklist recorded.</div>;
  const showL = side == null || side === 1;
  const showS = side == null || side === -1;
  return (
    <div>
      <div className="ck-head">
        <span>{showL ? "BUY" : ""}</span>
        <span>{showS ? "SELL" : ""}</span>
        <span>CONDITION</span>
      </div>
      {items.map((c, i) => (
        <div className="ck" key={i}>
          {showL ? <span className={`m ${c.long ? "y" : "n"}`}>{c.long ? "✓" : "·"}</span> : <span />}
          {showS ? <span className={`m ${c.short ? "y" : "n"}`}>{c.short ? "✓" : "·"}</span> : <span />}
          <span>
            {c.label}
            {c.detail && <small>{c.detail}</small>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function Meter({ ok, total, color }: { ok: number; total: number; color: string }) {
  return (
    <i>
      <b style={{ width: `${total ? (ok / total) * 100 : 0}%`, background: color }} />
    </i>
  );
}
