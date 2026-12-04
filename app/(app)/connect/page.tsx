"use client";

import { useState } from "react";
import { Skeleton } from "@/components/Skeleton";
import { useFeed, useData } from "@/components/feed";
import { IDownload, ICopy, ITrash } from "@/components/icons";
import { api, ago, money, type Account } from "@/components/util";

type Row = Account & { token_hint: string; symbol_count: number | null; max_total_open: number | null; margin?: number | null };

export default function Connect() {
  const { refresh, toast } = useFeed();
  const { data, reload } = useData<{ accounts: Row[] }>("/api/accounts", 5000);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<{ id: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ id: string; token: string }>("/api/accounts", { body: { name: name || "My MT5 account" } });
      setFresh(r);
      setName("");
      await reload();
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <Skeleton />;
  const accounts = data.accounts;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Connect MT5</h1>
          <p>EdgePilot works through a small bridge EA running in your own MT5 terminal. Your login and password never leave your computer.</p>
        </div>
        <a className="btn primary" href="/api/ea">
          <IDownload /> Download the bridge EA
        </a>
      </div>

      {fresh && (
        <div className="card" style={{ borderColor: "var(--blue-3)" }}>
          <div className="card-h">
            <h2>Bridge token for this account</h2>
            <button className="btn sm" onClick={() => setFresh(null)}>
              Done
            </button>
          </div>
          <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="token-box">
              <code>{fresh.token}</code>
              <button
                className="btn sm"
                onClick={() => {
                  navigator.clipboard?.writeText(fresh.token);
                  toast("Token copied");
                }}
              >
                <ICopy /> Copy
              </button>
            </div>
            <div className="notice">Copy it now — it is shown only once. Paste it into the EA's “Bridge token” input. Anyone with this token can trade this account through EdgePilot.</div>
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <div className="card-h">
            <h2>Set up in 4 steps</h2>
          </div>
          <div className="card-b">
            <ol className="steps-list">
              <li>
                <b>Add the account below</b> and copy its bridge token.
              </li>
              <li>
                <b>Install the EA.</b> Download <code>EdgePilotBridge.mq5</code>, then in MT5: File → Open Data Folder → <code>MQL5/Experts</code>, drop the file in, and press Refresh in the Navigator (or open it in MetaEditor and press Compile).
              </li>
              <li>
                <b>Allow EdgePilot.</b> Tools → Options → Expert Advisors: tick <i>Allow algorithmic trading</i> and <i>Allow WebRequest for listed URL</i>, and add <code>{origin || "this site's address"}</code>.
              </li>
              <li>
                <b>Attach it to one chart</b> (any symbol), paste the token, and make sure the <i>Algo Trading</i> button in the toolbar is green. Keep MT5 running — a VPS keeps it on overnight.
              </li>
            </ol>
            <p className="small" style={{ marginTop: 12 }}>
              The EA sends closed price bars for the symbols your edges use, your balance, open positions and every closed trade (for the journal). It places, moves and closes trades only when EdgePilot tells it to, sizing each order from your risk with your broker's own contract values.
            </p>
          </div>
        </div>
        <div className="card">
          <div className="card-h">
            <h2>Add an account</h2>
          </div>
          <form className="card-b" onSubmit={add} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="field">
              <label htmlFor="acct">Name it</label>
              <input id="acct" className="input" placeholder="e.g. FTMO 100k, Exness live, Demo" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </div>
            <button className="btn primary" disabled={busy}>
              Add account and show token
            </button>
            <p className="small" style={{ margin: 0 }}>
              One token per MT5 account. Demo and prop-firm accounts work the same way.
            </p>
          </form>
        </div>
      </div>

      {accounts.map((a) => (
        <AccountCard key={a.id} a={a} reload={reload} onToken={(t) => setFresh({ id: a.id, token: t })} />
      ))}
    </>
  );
}

function AccountCard({ a, reload, onToken }: { a: Row; reload: () => Promise<void>; onToken: (t: string) => void }) {
  const { refresh, toast } = useFeed();
  const [loss, setLoss] = useState(a.daily_loss_pct?.toString() ?? "");
  const [maxOpen, setMaxOpen] = useState(a.max_total_open?.toString() ?? "");
  const online = a.last_seen_at && Date.now() - Date.parse(a.last_seen_at) < 30_000;

  async function patch(body: Record<string, unknown>, msg: string) {
    try {
      await api(`/api/accounts/${a.id}`, { method: "PATCH", body });
      toast(msg);
      await reload();
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
    }
  }
  async function rotate() {
    if (!confirm("Make a new token? The EA stops working until you paste the new one.")) return;
    const r = await api<{ token: string }>(`/api/accounts/${a.id}/token`, { body: {} });
    onToken(r.token);
    await reload();
  }
  async function closeAll() {
    if (!confirm(`Close every open position on ${a.name} at market?`)) return;
    const r = await api<{ count: number }>(`/api/accounts/${a.id}/close-all`, { body: {} });
    toast(`${r.count} close order${r.count === 1 ? "" : "s"} sent`);
  }
  async function remove() {
    if (!confirm(`Remove ${a.name}? Its journal, positions and history in EdgePilot are deleted. Nothing changes in MT5.`)) return;
    await api(`/api/accounts/${a.id}`, { method: "DELETE" });
    await reload();
    await refresh();
  }

  return (
    <div className="card">
      <div className="card-h">
        <div className="row">
          <h2>{a.name}</h2>
          <span className={`pill ${online ? "green" : "gray"}`}>
            <span className={`dot ${online ? "ok" : "off"}`} />
            {online ? "Live" : a.last_seen_at ? `Last seen ${ago(a.last_seen_at)}` : "Waiting for the EA"}
          </span>
          {online && a.trade_allowed === false && <span className="pill red">AutoTrading off in MT5</span>}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn sm" onClick={rotate}>
            New token
          </button>
          <button className="btn sm danger" onClick={closeAll}>
            Close all
          </button>
          <button className="iconbtn del" onClick={remove} aria-label="Remove account">
            <ITrash />
          </button>
        </div>
      </div>
      <div className="card-b grid-2">
        <div className="kv">
          <span>Broker</span>
          <b>{a.company ?? "—"}</b>
          <span>Login · server</span>
          <b>
            {a.login ?? "—"} · {a.server ?? "—"}
          </b>
          <span>Balance · equity</span>
          <b className="num">
            {money(a.balance, a.currency)} · {money(a.equity, a.currency)}
          </b>
          <span>Leverage</span>
          <b>{a.leverage ? `1:${a.leverage}` : "—"}</b>
          <span>Symbols</span>
          <b>{a.symbol_count ?? 0} from the terminal</b>
          <span>Token</span>
          <b>…{a.token_hint}</b>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div>
              <b>Algo trading</b>
              <div className="small">When off, no new trades open on this account. Open trades are still managed.</div>
            </div>
            <button className={`switch ${a.trading_enabled ? "on" : ""}`} onClick={() => patch({ trading_enabled: !a.trading_enabled }, a.trading_enabled ? "Algo trading off" : "Algo trading on")} aria-label="Algo trading" />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Daily loss limit, % of equity</label>
              <input className="input" inputMode="decimal" placeholder="none" value={loss} onChange={(e) => setLoss(e.target.value)} onBlur={() => patch({ daily_loss_pct: loss ? Number(loss) : null }, "Daily loss limit saved")} />
            </div>
            <div className="field">
              <label>Max open positions (all edges)</label>
              <input className="input" inputMode="numeric" placeholder="none" value={maxOpen} onChange={(e) => setMaxOpen(e.target.value)} onBlur={() => patch({ max_total_open: maxOpen ? Number(maxOpen) : null }, "Limit saved")} />
            </div>
          </div>
          <span className="hint">Prop-firm rule of thumb: set the daily loss limit a little under the firm's own limit.</span>
        </div>
      </div>
    </div>
  );
}
