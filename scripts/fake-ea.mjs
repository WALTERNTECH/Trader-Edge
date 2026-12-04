// A simulated MT5 terminal for local testing. Speaks the same protocol as mt5/EdgePilotBridge.mq5:
// signs in a local test user (kept in .local/test-user.json), makes a "Simulator" account and a demo
// edge on M1, then syncs every 2 s. Each sync moves simulated time forward one minute, so new bars,
// signals, fills, stop/target hits and journal entries arrive quickly.
//
//   node scripts/fake-ea.mjs [--url http://localhost:5350] [--syncs 120] [--realtime]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const URL_ = arg("url", "http://localhost:5350");
const SYNCS = Number(arg("syncs", "120"));
const REALTIME = process.argv.includes("--realtime");
const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const SYMS = { XAUUSD: { price: 2650, vol: 0.9, point: 0.01, digits: 2, contract: 100, spread: 18 }, EURUSD: { price: 1.0842, vol: 0.00012, point: 0.00001, digits: 5, contract: 100000, spread: 9 } };

// ---- test user ----
mkdirSync(".local", { recursive: true });
const credFile = ".local/test-user.json";
const cred = existsSync(credFile) ? JSON.parse(readFileSync(credFile, "utf8")) : { email: "trader@edgepilot.test", password: randomBytes(12).toString("base64url"), name: "Test Trader" };
writeFileSync(credFile, JSON.stringify(cred, null, 2));
let cookie = "";
async function call(path, body, method) {
  const r = await fetch(URL_ + path, { method: method ?? (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || r.status), { status: r.status });
  return j;
}
try {
  await call("/api/auth/login", { email: cred.email, password: cred.password });
} catch {
  await call("/api/auth/signup", { ...cred, tz: "Africa/Nairobi" });
}
let { accounts } = await call("/api/accounts");
let acct = accounts.find((a) => a.name === "Simulator");
let token;
if (!acct) {
  const r = await call("/api/accounts", { name: "Simulator" });
  acct = { id: r.id };
  token = r.token;
} else token = (await call(`/api/accounts/${acct.id}/token`, {})).token;
const { edges } = await call("/api/edges");
if (!edges.some((e) => e.name === "Sim momentum")) {
  await call("/api/edges", {
    name: "Sim momentum",
    account_id: acct.id,
    mode: "auto",
    spec: {
      symbols: ["XAUUSD", "EURUSD"],
      tf: "M1",
      direction: "both",
      sessions: { tz: "UTC", windows: [{ start: "00:00", end: "23:59" }], days: [1, 2, 3, 4, 5, 6, 7] },
      conditions: [
        { type: "ema_trend", tf: "M5", period: 20 },
        { type: "rsi", tf: "entry", period: 7, mode: "momentum", level: 55 },
      ],
      risk: { mode: "percent", value: 0.5 },
      stop: { kind: "atr", value: 1.2, buffer: 0 },
      target: { kind: "r", value: 1.5 },
      manage: { breakevenAtR: 0.8, partialAtR: null, partialPct: 50, trailAtr: null, closeAtSessionEnd: false },
      limits: { maxTradesPerDay: 50, maxOpen: 1, maxSpreadPoints: null },
      notes: "Simulator edge",
    },
  });
  console.log("created demo edge 'Sim momentum' (Auto)");
}
console.log(`test user in ${credFile}; account Simulator ready`);

// ---- simulated market ----
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
// --ahead N starts N minutes ahead of the clock, so a second run continues after the bars a first run already sent.
let simNow = Math.floor(Date.now() / 60000) * 60 - 60 + Number(arg("ahead", "0")) * 60;
const series = new Map(); // `${sym}|${tf}` → bars [t,o,h,l,c]
function bars(sym, tf, count) {
  const k = `${sym}|${tf}`;
  const s = SYMS[sym];
  const sec = TF_SEC[tf];
  let b = series.get(k);
  const lastClosed = Math.floor(simNow / sec) * sec - sec;
  if (!b) {
    b = [];
    let p = s.price;
    for (let t = lastClosed - (count - 1) * sec; t <= lastClosed; t += sec) b.push(next(p, s, sec, t)), (p = b.at(-1)[4]);
    series.set(k, b);
  }
  while (b.at(-1)[0] < lastClosed) b.push(next(b.at(-1)[4], s, sec, b.at(-1)[0] + sec));
  return b;
}
function next(o, s, sec, t) {
  const k = s.vol * Math.sqrt(sec / 60);
  const c = o + (rnd() - 0.5) * 2 * k;
  const h = Math.max(o, c) + rnd() * k * 0.6;
  const l = Math.min(o, c) - rnd() * k * 0.6;
  const r = (x) => +x.toFixed(s.digits);
  return [t, r(o), r(h), r(l), r(c)];
}
const price = (sym) => bars(sym, "M1", 400).at(-1)[4];

// ---- simulated terminal ----
let feeds = [];
const sent = new Map();
let results = [];
let positions = [];
let deals = [];
let balance = 10000;
let ticketNo = 5000;
let sendSymbols = false;
const done = new Set();

function fill(cmd) {
  const [, id, sym, side, mode, val, slD, tpD, , comment] = cmd;
  if (done.has(id)) return;
  done.add(id);
  const s = SYMS[sym];
  if (!s) return results.push({ id, ok: false, error: "symbol not available" });
  const buy = side === "BUY";
  const px = price(sym) + (buy ? s.spread * s.point : 0);
  const sl = +(buy ? px - +slD : px + +slD).toFixed(s.digits);
  const tp = +tpD > 0 ? +(buy ? px + +tpD : px - +tpD).toFixed(s.digits) : 0;
  const lots = mode === "L" ? +val : Math.max(0.01, Math.floor(((balance * +val) / 100 / (+slD * s.contract)) * 100) / 100);
  const ticket = String(++ticketNo);
  positions.push({ ticket, symbol: sym, side: buy ? "buy" : "sell", volume: lots, open_time: simNow, open_price: +px.toFixed(s.digits), sl, tp, first_sl: sl, comment });
  results.push({ id, ok: true, ticket, price: +px.toFixed(s.digits), volume: lots, sl, tp, retcode: 10009 });
  console.log(`  FILL ${side} ${lots} ${sym} @ ${px.toFixed(s.digits)} sl ${sl} tp ${tp}`);
}
function closePos(p, px, vol) {
  const s = SYMS[p.symbol];
  const d = p.side === "buy" ? 1 : -1;
  const v = vol && vol < p.volume ? +vol.toFixed(2) : p.volume;
  const profit = +((px - p.open_price) * d * v * s.contract).toFixed(2);
  balance += profit;
  p.realized = (p.realized ?? 0) + profit;
  p.closedVol = (p.closedVol ?? 0) + v;
  p.closePxSum = (p.closePxSum ?? 0) + px * v;
  p.volume = +(p.volume - v).toFixed(2);
  if (p.volume <= 0) {
    positions = positions.filter((x) => x !== p);
    deals.push({ ticket: p.ticket, symbol: p.symbol, side: p.side, volume: p.closedVol, open_time: p.open_time, open_price: p.open_price, close_time: simNow, close_price: +(p.closePxSum / p.closedVol).toFixed(s.digits), sl: p.first_sl, profit: +p.realized.toFixed(2), commission: -0.7 * p.closedVol * 10, swap: 0 });
    console.log(`  CLOSED ${p.side} ${p.symbol} @ ${px} → ${p.realized.toFixed(2)}`);
  }
}
function handle(text) {
  const nf = [];
  for (const line of text.split("\n")) {
    const f = line.trim().split("|");
    if (f[0] === "SYMBOLS") sendSymbols = true;
    else if (f[0] === "FEED") nf.push({ symbol: f[1], tf: f[2], count: Number(f[3]) });
    else if (f[0] === "OPEN") fill(f);
    else if (f[0] === "MODIFY") {
      if (done.has(f[1])) continue;
      done.add(f[1]);
      const p = positions.find((x) => x.ticket === f[2]);
      if (p) {
        if (+f[3]) p.sl = +f[3];
        if (+f[4]) p.tp = +f[4];
        console.log(`  MODIFY ${p.symbol} sl → ${p.sl}`);
      }
      results.push({ id: f[1], ok: !!p, ticket: f[2], sl: p?.sl ?? 0, tp: p?.tp ?? 0, error: p ? undefined : "position is not open" });
    } else if (f[0] === "CLOSE") {
      if (done.has(f[1])) continue;
      done.add(f[1]);
      const p = positions.find((x) => x.ticket === f[2]);
      if (p) closePos(p, price(p.symbol), +f[3]);
      results.push({ id: f[1], ok: true, ticket: f[2] });
    } else if (f[0] === "ERR") console.log("  server:", line);
  }
  if (text.startsWith("OK")) feeds = nf;
}

for (let n = 0; n < SYNCS; n++) {
  // Stops and targets hit on the newest minute bar.
  for (const p of [...positions]) {
    const b = bars(p.symbol, "M1", 400).at(-1);
    const buy = p.side === "buy";
    if (p.sl && (buy ? b[3] <= p.sl : b[2] >= p.sl)) closePos(p, p.sl);
    else if (p.tp && (buy ? b[2] >= p.tp : b[3] <= p.tp)) closePos(p, p.tp);
  }
  const out = [];
  const pend = new Map();
  for (const f of feeds) {
    const all = bars(f.symbol, f.tf, f.count);
    const last = sent.get(`${f.symbol}|${f.tf}`) ?? 0;
    if (last && all.at(-1)[0] <= last) continue;
    const rates = last ? all.filter((r) => r[0] >= last) : all.slice(-f.count);
    out.push({ symbol: f.symbol, tf: f.tf, rates });
    pend.set(`${f.symbol}|${f.tf}`, all.at(-1)[0]);
  }
  const equity = balance + positions.reduce((s, p) => s + (price(p.symbol) - p.open_price) * (p.side === "buy" ? 1 : -1) * p.volume * SYMS[p.symbol].contract, 0);
  const body = {
    v: 1, login: 51234567, server: "Simulator-Demo", company: "EdgePilot Simulator", currency: "USD",
    balance: +balance.toFixed(2), equity: +equity.toFixed(2), margin: 0, free_margin: +equity.toFixed(2), leverage: 100, gmt_offset: 7200, trade_allowed: true,
    symbols: sendSymbols || n === 0 ? ["XAUUSD", "EURUSD", "GBPUSD", "US30", "NAS100", "BTCUSD"] : undefined,
    quotes: [...new Set(feeds.map((f) => f.symbol))].filter((s) => SYMS[s]).map((s) => ({ symbol: s, bid: price(s), ask: +(price(s) + SYMS[s].spread * SYMS[s].point).toFixed(SYMS[s].digits), point: SYMS[s].point, digits: SYMS[s].digits, spread: SYMS[s].spread })),
    positions: positions.map((p) => ({ ticket: p.ticket, symbol: p.symbol, side: p.side, volume: p.volume, open_time: p.open_time, open_price: p.open_price, sl: p.sl, tp: p.tp, price: price(p.symbol), profit: +((price(p.symbol) - p.open_price) * (p.side === "buy" ? 1 : -1) * p.volume * SYMS[p.symbol].contract).toFixed(2), swap: 0, magic: 880088, comment: p.comment })),
    deals,
    results,
    bars: out,
  };
  const t0 = Date.now();
  const r = await fetch(URL_ + "/api/bridge/sync", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const text = await r.text();
  if (r.ok) {
    for (const [k, v] of pend) sent.set(k, v);
    results = [];
    deals = [];
    sendSymbols = false;
    handle(text);
  } else console.log(`sync ${r.status}: ${text.trim()}`);
  const cmds = text.split("\n").filter((l) => /^(OPEN|MODIFY|CLOSE)/.test(l)).length;
  console.log(`sync ${n + 1}/${SYNCS} ${new Date(simNow * 1000).toISOString().slice(11, 16)} → ${r.status} in ${Date.now() - t0} ms, ${out.length} bar sets, ${feeds.length} feeds, ${cmds} commands, ${positions.length} open, balance ${balance.toFixed(2)}`);
  await new Promise((res) => setTimeout(res, 2000));
  simNow += REALTIME ? 2 : 60;
}
console.log("done");
