# EdgePilot

Save your trading edge once. EdgePilot watches the market through your own MetaTrader 5 terminal, takes the trade when every condition lines up inside your sessions, manages it, and journals it — with the period's full analysis.

## How it works

```
MT5 terminal (EdgePilotBridge.mq5)  ──every 3 s──▶  /api/bridge/sync  (Vercel)
   sends: closed bars, quotes, account,                │ stores bars, positions, closed trades
          open positions, closed trades,               │ runs every edge on each new closed bar
          results of earlier orders                    │ manages open trades (BE, partials, trail)
   ◀── replies: FEED / OPEN / MODIFY / CLOSE lines ────┘
```

- **Edges** (`lib/edge.ts`): symbols, entry timeframe, direction, sessions (any time zone, overnight windows), up to 12 conditions that must **all** agree, risk (% of balance or fixed lots), stop (ATR, swing, signal candle, points), target (R, ATR, points, none), management (break-even, partial, ATR trail, close at session end), limits (trades/day, open at once, max spread).
- **Conditions** (`lib/evaluate.ts`): EMA trend, EMA stack, EMA cross, RSI (momentum / reversal / not stretched), MACD, ADX with DI, N-bar breakout, yesterday's high/low (break / sweep / bias), session range (Asia range break / sweep), candle patterns (engulfing, pin bar, inside-bar break, strong close), Bollinger (break / revert), stochastic cross, market structure, fair value gap retest, volatility. Any condition can read a higher timeframe.
- **Trigger**: a trade fires on the first closed bar where every condition agrees on the same side, inside the sessions. Modes per edge: **Off** (watch only), **Ask me first** (Take trade / Skip on Overview), **Auto**.
- **Safety**: global and per-account Algo trading switch, daily loss limit (% of equity from the broker day's start), max open positions, never trades a bar older than one bar + 90 s.
- **Journal**: every closed position on the account (EdgePilot's and manual), with R multiple, session, the checklist on the entry bar, and the trader's review (followed plan, rating, emotion, tags, notes). CSV export.
- **Analytics** (`lib/stats.ts`): net, win rate, profit factor, expectancy, drawdown, streaks, equity curve, daily bars, calendar, breakdowns by session / edge / symbol / weekday / hour / side / system-vs-manual, R distribution.
- **History check** (`lib/replay.ts`): plays an edge over the bars the terminal has sent (3,000 on the entry chart), in R, before costs.

## MT5 setup

1. Connect MT5 → add the account, copy its bridge token (shown once).
2. Download `EdgePilotBridge.mq5` (the download has this site's address filled in), put it in `MQL5/Experts`, compile.
3. Tools → Options → Expert Advisors: allow algorithmic trading and WebRequest for the site address.
4. Attach the EA to one chart, paste the token, keep Algo Trading green. A VPS keeps it running 24/5.

## Development

```
npm install
npm run dev        # Next on :5350 with a local PGlite database in .local/pglite
npm test           # engine, sessions, history check and analytics checks
npm run fake-ea    # a simulated MT5 terminal: test user, demo edge, fills, stops, journal
```

Production: Vercel (`fra1`), Postgres schema `edgepilot` owned by its own role. Tables are created at boot. Env: `DATABASE_URL` (Supabase pooler, port 6543).
