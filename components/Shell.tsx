"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FeedProvider, useFeed } from "./feed";
import { IOverview, IEdge, IBolt, IJournal, IAnalytics, ILogs, IPlug, ISearch, IPower, ILogout } from "./icons";
import { ago, api } from "./util";

const NAV = [
  { href: "/", label: "Overview", icon: IOverview },
  { href: "/edges", label: "Edges", icon: IEdge },
  { href: "/signals", label: "Signals", icon: IBolt, count: true },
  { href: "/journal", label: "Journal", icon: IJournal },
  { href: "/analytics", label: "Analytics", icon: IAnalytics },
  { href: "/activity", label: "Activity", icon: ILogs },
  { href: "/connect", label: "Connect MT5", icon: IPlug },
];
const TABS = ["/", "/edges", "/signals", "/journal", "/analytics"];

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <FeedProvider>
      <Frame>{children}</Frame>
    </FeedProvider>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const { feed, updatedAt, error, toasts, refresh, toast } = useFeed();
  const [, force] = useState(0);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);

  const stale = !updatedAt || Date.now() - updatedAt > 30_000 || Boolean(error);
  const isOn = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const awaiting = feed?.awaiting.length ?? 0;
  const accounts = feed?.accounts ?? [];
  const algoOn = accounts.length > 0 && accounts.every((a) => a.trading_enabled);

  async function toggleAlgo() {
    if (!accounts.length) {
      router.push("/connect");
      return;
    }
    const next = !algoOn;
    if (!next && !confirm("Switch algo trading OFF on every account? No new trades will be opened. Open trades stay open and keep being managed.")) return;
    setBusy(true);
    try {
      for (const a of accounts) await api(`/api/accounts/${a.id}`, { method: "PATCH", body: { trading_enabled: next } });
      toast(next ? "Algo trading is ON" : "Algo trading is OFF — no new trades will open");
      await refresh();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const runSearch = (v: string) => {
    setSearch(v);
    const url = `/journal?q=${encodeURIComponent(v)}`;
    if (path.startsWith("/journal")) router.replace(url);
    else router.push(url);
  };

  return (
    <div className="shell">
      <aside className="side">
        <Link href="/" className="brand">
          <img src="/icons/icon-192.png" alt="" />
          EdgePilot
        </Link>
        <nav className="nav">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={isOn(n.href) ? "on" : ""}>
              <n.icon />
              {n.label}
              {n.count && awaiting > 0 && <span className="count">{awaiting}</span>}
            </Link>
          ))}
        </nav>
        <div className="side-foot">
          <div className="health">
            {accounts.length === 0 && (
              <div>
                <span className="dot off" /> No terminal connected
              </div>
            )}
            {accounts.map((a) => (
              <div key={a.id} title={a.last_seen_at ? `Last heard ${ago(a.last_seen_at)}` : "Never connected"}>
                <span className={`dot ${a.online ? (a.trade_allowed === false ? "wait" : "ok") : "off"}`} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {a.name} · {a.online ? (a.trade_allowed === false ? "AutoTrading off" : "live") : a.last_seen_at ? "offline" : "waiting"}
                </span>
              </div>
            ))}
          </div>
          <button className="btn sm" onClick={signOut} style={{ justifyContent: "flex-start" }}>
            <ILogout /> Sign out{feed ? ` · ${feed.user.name.split(" ")[0]}` : ""}
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="top">
          <Link href="/" className="brand-m">
            <img src="/icons/icon-192.png" alt="" />
            EdgePilot
          </Link>
          <div className={`search ${searchOpen ? "open" : ""}`}>
            <ISearch />
            <input placeholder="Search trades: symbol, edge, tag, note…" value={search} autoFocus={searchOpen} onBlur={() => setSearchOpen(false)} onChange={(e) => runSearch(e.target.value)} />
          </div>
          <div className="spacer" />
          <span className={`live ${stale ? "stale" : ""}`}>
            <span className="pulse" />
            <span className="txt">{error ? "Reconnecting…" : updatedAt ? `Live · ${ago(new Date(updatedAt).toISOString())}` : "Connecting…"}</span>
          </span>
          <button className="iconbtn only-m" onClick={() => setSearchOpen(true)} aria-label="Search">
            <ISearch />
          </button>
          <button className={`btn ${algoOn ? "algo-on" : "algo-off"}`} onClick={toggleAlgo} disabled={busy || !feed} title="Master switch for opening new trades on every account">
            <IPower />
            <span>{!accounts.length ? "Connect MT5" : algoOn ? "Algo trading on" : "Algo trading off"}</span>
          </button>
        </header>
        <main className="content">
          <div className="route page-in" key={path}>
            {children}
          </div>
        </main>
      </div>

      <nav className="tabbar">
        {NAV.filter((n) => TABS.includes(n.href)).map((n) => (
          <Link key={n.href} href={n.href} className={isOn(n.href) ? "on" : ""}>
            <n.icon />
            {n.label}
            {n.count && awaiting > 0 && <span className="count">{awaiting}</span>}
          </Link>
        ))}
      </nav>

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.err ? "err" : ""}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
