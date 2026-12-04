"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "./util";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await api(`/api/auth/${mode}`, { body: mode === "signup" ? { ...f, tz } : { email: f.email, password: f.password } });
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = mode === "signup" ? "/connect" : next && next.startsWith("/") ? next : "/";
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <div className="brand-row">
          <img src="/icons/icon-192.png" alt="" />
          EdgePilot
        </div>
        <div>
          <h1>{mode === "login" ? "Sign in" : "Create your account"}</h1>
          <p className="sub" style={{ margin: "6px 0 0" }}>
            {mode === "login" ? "Your edges, your MT5 accounts and your journal." : "Save your edge once. EdgePilot watches the market through your MT5 terminal, takes the trade when everything lines up, and journals it."}
          </p>
        </div>
        {mode === "signup" && (
          <div className="field">
            <label htmlFor="name">Your name</label>
            <input id="name" className="input" value={f.name} onChange={set("name")} autoComplete="name" required />
          </div>
        )}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" className="input" type="email" value={f.email} onChange={set("email")} autoComplete="email" required />
        </div>
        <div className="field">
          <label htmlFor="pw">Password</label>
          <input id="pw" className="input" type="password" value={f.password} onChange={set("password")} autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "signup" ? 8 : undefined} required />
          {mode === "signup" && <span className="hint">At least 8 characters.</span>}
        </div>
        {err && <div className="notice err">{err}</div>}
        <button className="btn primary" disabled={busy} type="submit">
          {busy ? "One moment…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
        <p className="small" style={{ margin: 0, textAlign: "center" }}>
          {mode === "login" ? (
            <>
              New here? <Link href="/signup" style={{ color: "var(--blue)", fontWeight: 600 }}>Create an account</Link>
            </>
          ) : (
            <>
              Already have one? <Link href="/login" style={{ color: "var(--blue)", fontWeight: 600 }}>Sign in</Link>
            </>
          )}
        </p>
      </form>
    </div>
  );
}
