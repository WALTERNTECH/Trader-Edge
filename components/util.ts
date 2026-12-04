"use client";

export async function api<T = unknown>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(url, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  if (r.status === 401 && typeof window !== "undefined" && !url.startsWith("/api/auth")) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    throw new Error("Sign in again.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `Request failed (${r.status})`);
  return data as T;
}

export function ago(d: string | null | undefined) {
  if (!d) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(d)) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function fmtTime(d: string | number | null | undefined) {
  if (d == null) return "—";
  const t = typeof d === "number" ? new Date(d * 1000) : new Date(d);
  return t.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function money(x: number | null | undefined, cur?: string | null, sign = false) {
  if (x == null || !Number.isFinite(x)) return "—";
  const s = Math.abs(x).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pre = x < 0 ? "−" : sign && x > 0 ? "+" : "";
  return `${pre}${s}${cur ? ` ${cur}` : ""}`;
}

export const rr = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)} R`);
export const pct = (x: number | null | undefined, d = 0) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(d)}%`);
export const tone = (x: number | null | undefined) => (x == null ? "" : x > 0 ? "pos" : x < 0 ? "neg" : "");
export const priceFmt = (x: number | null | undefined) =>
  x == null ? "—" : Math.abs(x) >= 1000 ? x.toFixed(2) : Math.abs(x) >= 10 ? x.toFixed(3) : x.toFixed(5);

export type CheckItem = { label: string; tf: string; long: boolean; short: boolean; detail: string; event: boolean };

export type Account = {
  id: string;
  name: string;
  status: string;
  online: boolean;
  last_seen_at: string | null;
  login: string | null;
  server: string | null;
  company: string | null;
  currency: string | null;
  balance: number | null;
  equity: number | null;
  free_margin: number | null;
  leverage: number | null;
  trade_allowed: boolean | null;
  trading_enabled: boolean;
  daily_loss_pct: number | null;
  day_start_equity: number | null;
};

export type Position = {
  account_id: string;
  ticket: string;
  symbol: string;
  side: string;
  volume: number;
  open_time: string;
  open_price: number;
  sl: number | null;
  tp: number | null;
  price: number | null;
  profit: number;
  swap: number;
  first_sl: number | null;
  edge_name: string | null;
  account_name: string;
  currency: string | null;
};

export type Awaiting = { id: string; symbol: string; side: number; tf: string; checklist: CheckItem[]; created_at: string; expires_at: string; entry_ref: number; sl_dist: number; tp_dist: number; edge_name: string; account_name: string };
export type BoardRow = { edge_id: string; symbol: string; bar_time: number; checklist: CheckItem[]; long_ok: number; short_ok: number; total: number; in_session: boolean; updated_at: string; edge_name: string; mode: "off" | "alerts" | "auto"; tf: string };
export type EventRow = { id: number; level: string; message: string; created_at: string; edge_name?: string | null; account_name?: string | null };
export type Sum = { trades: number; wins: number; net: number; r: number };

export type Overview = {
  now: string;
  user: { id: string; email: string; name: string; tz: string };
  accounts: Account[];
  positions: Position[];
  awaiting: Awaiting[];
  board: BoardRow[];
  events: EventRow[];
  edges: { id: string; name: string; mode: string }[];
  today: Sum;
  week: Sum;
};

export const MODE_LABEL = { off: "Off", alerts: "Ask me first", auto: "Auto" } as const;
export const MODE_PILL = { off: "gray", alerts: "amber", auto: "green" } as const;

/** A price distance (stop or target size), without needless digits. */
export const distFmt = (x: number | null | undefined) => (x == null ? "—" : x >= 100 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toPrecision(3));
