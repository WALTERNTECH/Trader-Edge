"use client";

export type PeriodKey = "today" | "week" | "month" | "30d" | "90d" | "year" | "all" | "custom";
export const PERIODS: [PeriodKey, string][] = [
  ["today", "Today"],
  ["week", "This week"],
  ["month", "This month"],
  ["30d", "30 days"],
  ["90d", "90 days"],
  ["year", "This year"],
  ["all", "All time"],
  ["custom", "Custom"],
];

const day0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Start and end of a period in the viewer's own clock. */
export function range(p: PeriodKey, custom?: { from: string; to: string }): { from: string | null; to: string | null } {
  const now = new Date();
  const t = day0(now);
  switch (p) {
    case "today":
      return { from: t.toISOString(), to: null };
    case "week": {
      const d = new Date(t);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return { from: d.toISOString(), to: null };
    }
    case "month":
      return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), to: null };
    case "30d":
    case "90d": {
      const d = new Date(t);
      d.setDate(d.getDate() - (p === "30d" ? 29 : 89));
      return { from: d.toISOString(), to: null };
    }
    case "year":
      return { from: new Date(now.getFullYear(), 0, 1).toISOString(), to: null };
    case "custom": {
      const f = custom?.from ? new Date(custom.from + "T00:00:00") : null;
      const e = custom?.to ? new Date(custom.to + "T00:00:00") : null;
      if (e) e.setDate(e.getDate() + 1);
      return { from: f ? f.toISOString() : null, to: e ? e.toISOString() : null };
    }
    default:
      return { from: null, to: null };
  }
}

export function PeriodPicker({ value, onChange, custom, setCustom }: { value: PeriodKey; onChange: (p: PeriodKey) => void; custom: { from: string; to: string }; setCustom: (c: { from: string; to: string }) => void }) {
  return (
    <div className="period">
      <select className="select" value={value} onChange={(e) => onChange(e.target.value as PeriodKey)} aria-label="Period">
        {PERIODS.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
      {value === "custom" && (
        <>
          <input className="input" type="date" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="From" />
          <span className="small">to</span>
          <input className="input" type="date" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="To" />
        </>
      )}
    </div>
  );
}

export function qs(o: Record<string, string | null | undefined>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}
