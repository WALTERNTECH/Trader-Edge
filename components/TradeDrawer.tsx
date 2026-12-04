"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Checklist } from "./Checklist";
import { IX } from "./icons";
import { api, fmtTime, money, priceFmt, rr, type CheckItem } from "./util";

export type Trade = {
  id: string;
  ticket: string;
  symbol: string;
  side: string;
  volume: number;
  open_time: string | null;
  open_price: number | null;
  close_time: string;
  close_price: number;
  sl: number | null;
  profit: number;
  commission: number;
  swap: number;
  net: number;
  r_multiple: number | null;
  source: string;
  session: string | null;
  checklist: CheckItem[] | null;
  notes: string;
  tags: string[];
  rating: number | null;
  emotion: string | null;
  followed_plan: boolean | null;
  edge_name: string | null;
  account_name: string;
  currency: string | null;
};

const EMOTIONS = ["Calm", "Confident", "Patient", "Hesitant", "Anxious", "Fearful", "Greedy", "FOMO", "Revenge", "Bored", "Tired"];

function duration(a: string | null, b: string) {
  if (!a) return "—";
  const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}

export function TradeDrawer({ t, onClose, onSaved }: { t: Trade; onClose: () => void; onSaved: (t: Trade) => void }) {
  const [notes, setNotes] = useState(t.notes);
  const [tags, setTags] = useState<string[]>(t.tags ?? []);
  const [tagIn, setTagIn] = useState("");
  const [rating, setRating] = useState<number | null>(t.rating);
  const [emotion, setEmotion] = useState<string | null>(t.emotion);
  const [plan, setPlan] = useState<boolean | null>(t.followed_plan);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const side = t.side === "buy" ? 1 : -1;

  async function save() {
    setSaving(true);
    try {
      await api(`/api/trades/${t.id}`, { method: "PATCH", body: { notes, tags, rating, emotion, followed_plan: plan } });
      onSaved({ ...t, notes, tags, rating, emotion, followed_plan: plan });
      setMsg("Saved");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // Rendered on <body>: the page fade-in uses a transform, which would otherwise trap a fixed drawer inside the page.
  return createPortal(
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={`Trade ${t.symbol}`}>
        <div className="drawer-h">
          <div style={{ flex: 1 }}>
            <h2>
              <span className={`side-b ${t.side}`}>{t.side}</span> {t.volume} {t.symbol}
            </h2>
            <div className="small">
              {t.edge_name ?? "Placed by hand"} · {t.account_name} · ticket {t.ticket}
            </div>
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Close">
            <IX />
          </button>
        </div>
        <div className="drawer-b">
          <div className="figs">
            <div className="fig">
              <span>Result</span>
              <b className={t.net > 0 ? "pos" : t.net < 0 ? "neg" : ""}>{money(t.net, t.currency, true)}</b>
            </div>
            <div className="fig">
              <span>R multiple</span>
              <b className={(t.r_multiple ?? 0) > 0 ? "pos" : (t.r_multiple ?? 0) < 0 ? "neg" : ""}>{rr(t.r_multiple)}</b>
            </div>
          </div>
          <div className="facts">
            <div>
              <span>Opened</span>
              <b>{fmtTime(t.open_time)}</b>
            </div>
            <div>
              <span>Closed</span>
              <b>{fmtTime(t.close_time)}</b>
            </div>
            <div>
              <span>Entry → exit</span>
              <b>
                {priceFmt(t.open_price)} → {priceFmt(t.close_price)}
              </b>
            </div>
            <div>
              <span>Initial stop</span>
              <b>{priceFmt(t.sl)}</b>
            </div>
            <div>
              <span>Held</span>
              <b>{duration(t.open_time, t.close_time)}</b>
            </div>
            <div>
              <span>Session</span>
              <b>{t.session ?? "—"}</b>
            </div>
            <div>
              <span>Gross · commission · swap</span>
              <b>
                {money(t.profit)} · {money(t.commission)} · {money(t.swap)}
              </b>
            </div>
            <div>
              <span>Taken by</span>
              <b>{t.source === "edge" ? "EdgePilot" : "You (manual)"}</b>
            </div>
          </div>

          {t.checklist && t.checklist.length > 0 && (
            <div>
              <div className="section-t">WHY IT WAS TAKEN — THE CHECKLIST ON THE ENTRY BAR</div>
              <Checklist items={t.checklist} side={side} />
            </div>
          )}

          <div>
            <div className="section-t">YOUR REVIEW</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Followed the plan?</span>
                <div className="seg">
                  <button className={plan === true ? "on auto" : ""} onClick={() => setPlan(plan === true ? null : true)}>
                    Yes
                  </button>
                  <button className={plan === false ? "on alerts" : ""} onClick={() => setPlan(plan === false ? null : false)}>
                    No
                  </button>
                </div>
              </div>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>Execution</span>
                <span className="stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} className={rating != null && n <= rating ? "on" : ""} onClick={() => setRating(rating === n ? null : n)} aria-label={`${n} stars`}>
                      ★
                    </button>
                  ))}
                </span>
              </div>
              <div className="field">
                <label>How you felt</label>
                <div className="chips">
                  {EMOTIONS.map((e) => (
                    <button key={e} className={`chip ${emotion === e ? "on" : ""}`} onClick={() => setEmotion(emotion === e ? null : e)}>
                      {e}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label>Tags</label>
                <div className="tagin">
                  {tags.map((x) => (
                    <span key={x} className="pill blue">
                      {x}
                      <button onClick={() => setTags(tags.filter((y) => y !== x))} aria-label={`Remove ${x}`}>
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    placeholder="A+ setup, news, moved stop… Enter to add"
                    value={tagIn}
                    onChange={(e) => setTagIn(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.key === "Enter" || e.key === ",") && tagIn.trim()) {
                        e.preventDefault();
                        if (!tags.includes(tagIn.trim())) setTags([...tags, tagIn.trim()].slice(0, 20));
                        setTagIn("");
                      }
                    }}
                  />
                </div>
              </div>
              <div className="field">
                <label>Notes — what you saw, what you'd do differently</label>
                <textarea className="textarea" style={{ minHeight: 130 }} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} />
              </div>
              <div className="row">
                <button className="btn primary" onClick={save} disabled={saving}>
                  {saving ? "Saving…" : "Save review"}
                </button>
                {msg && <span className="small">{msg}</span>}
              </div>
            </div>
          </div>
        </div>
      </aside>
    </>,
    document.body,
  );
}
