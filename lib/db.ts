import "server-only";
import pg from "pg";
import path from "node:path";

// One query interface over node-postgres (Supabase in production) and PGlite (local development).
export type Row = Record<string, unknown>;
export interface Q {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Q {
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
}

export const SCHEMA = "edgepilot";

pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

function pgDb(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10_000,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
  });
  pool.on("error", (e) => console.error("pg pool error", e.message));
  const withClient = async <T>(fn: (c: pg.PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try {
      await c.query(`set search_path to ${SCHEMA}, public`);
      return await fn(c);
    } finally {
      c.release();
    }
  };
  return {
    query: (sql, params) => withClient((c) => c.query(sql, params as unknown[]) as never),
    exec: (sql) => withClient(async (c) => void (await c.query(sql))),
    tx: (fn) =>
      withClient(async (c) => {
        await c.query("begin");
        try {
          const out = await fn({ query: (s, p) => c.query(s, p as unknown[]) as never });
          await c.query("commit");
          return out;
        } catch (e) {
          await c.query("rollback").catch(() => {});
          throw e;
        }
      }),
  };
}

async function pgliteDb(dir: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  await lite.exec(`create schema if not exists ${SCHEMA}; set search_path to ${SCHEMA}, public;`);
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>) => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };
  return {
    query: (sql, params) => serial(() => lite.query(sql, params as unknown[]) as never),
    exec: (sql) => serial(async () => void (await lite.exec(sql))),
    tx: (fn) => serial(() => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p as unknown[]) as never }))),
  };
}

// Everything that must never happen twice (a signal on the same bar, a trade journaled twice)
// is a unique rule here, in the database.
const MIGRATION = `
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null default '',
  pass_hash text not null,
  tz text not null default 'Africa/Nairobi',
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  token_hint text not null,
  status text not null default 'waiting',
  last_seen_at timestamptz,
  login text, server text, company text, currency text,
  balance double precision, equity double precision, margin double precision, free_margin double precision,
  leverage int, gmt_offset int, trade_allowed boolean,
  symbols text[] not null default '{}',
  quotes jsonb not null default '{}',
  trading_enabled boolean not null default true,
  daily_loss_pct double precision,
  max_total_open int,
  day_key text,
  day_start_equity double precision,
  created_at timestamptz not null default now()
);
create table if not exists edges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid references accounts(id) on delete set null,
  name text not null,
  mode text not null default 'off' check (mode in ('off', 'alerts', 'auto')),
  spec jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists feeds (
  account_id uuid not null references accounts(id) on delete cascade,
  symbol text not null,
  tf text not null,
  t double precision[] not null default '{}',
  o double precision[] not null default '{}',
  h double precision[] not null default '{}',
  l double precision[] not null default '{}',
  c double precision[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (account_id, symbol, tf)
);
create table if not exists edge_state (
  edge_id uuid not null references edges(id) on delete cascade,
  symbol text not null,
  bar_time bigint not null,
  checklist jsonb not null,
  long_ok int not null default 0,
  short_ok int not null default 0,
  total int not null default 0,
  in_session boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (edge_id, symbol)
);
create table if not exists signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  edge_id uuid not null references edges(id) on delete cascade,
  symbol text not null,
  tf text not null,
  side int not null,
  bar_time bigint not null,
  status text not null,
  reason text,
  checklist jsonb not null default '[]',
  entry_ref double precision,
  sl_dist double precision,
  tp_dist double precision,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  unique (edge_id, symbol, bar_time, side)
);
create index if not exists signals_user_time on signals (user_id, created_at desc);
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  edge_id uuid references edges(id) on delete set null,
  signal_id uuid references signals(id) on delete set null,
  op text not null check (op in ('open', 'modify', 'close')),
  symbol text not null,
  side text,
  risk_mode text,
  risk_value double precision,
  sl_dist double precision,
  tp_dist double precision,
  ticket text,
  sl double precision,
  tp double precision,
  volume double precision,
  reason text,
  status text not null default 'queued',
  error text,
  fill_price double precision,
  fill_volume double precision,
  fill_sl double precision,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  done_at timestamptz,
  expires_at timestamptz not null
);
create index if not exists orders_account_status on orders (account_id, status);
create index if not exists orders_ticket on orders (account_id, ticket);
create table if not exists positions (
  account_id uuid not null references accounts(id) on delete cascade,
  ticket text not null,
  symbol text not null,
  side text not null,
  volume double precision not null,
  open_time timestamptz not null,
  open_price double precision not null,
  sl double precision,
  tp double precision,
  price double precision,
  profit double precision not null default 0,
  swap double precision not null default 0,
  magic bigint,
  comment text,
  edge_id uuid,
  order_id uuid,
  first_sl double precision,
  be_done boolean not null default false,
  partial_done boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (account_id, ticket)
);
create table if not exists trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  edge_id uuid references edges(id) on delete set null,
  signal_id uuid,
  order_id uuid,
  ticket text not null,
  symbol text not null,
  side text not null,
  volume double precision not null,
  open_time timestamptz,
  open_price double precision,
  close_time timestamptz not null,
  close_price double precision not null,
  sl double precision,
  tp double precision,
  profit double precision not null,
  commission double precision not null default 0,
  swap double precision not null default 0,
  net double precision not null,
  r_multiple double precision,
  source text not null default 'manual',
  session text,
  checklist jsonb,
  notes text not null default '',
  tags text[] not null default '{}',
  rating int,
  emotion text,
  followed_plan boolean,
  created_at timestamptz not null default now(),
  unique (account_id, ticket)
);
create index if not exists trades_user_close on trades (user_id, close_time desc);
create table if not exists events (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  account_id uuid,
  edge_id uuid,
  level text not null default 'info',
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists events_user_time on events (user_id, created_at desc);
-- Only this app's own role reads these tables; RLS on with no policies keeps every other API role out.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = current_schema() loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;
`;

type G = { __ep_db?: Promise<Db> };
const g = globalThis as G;

export function db(): Promise<Db> {
  if (!g.__ep_db) {
    g.__ep_db = (async () => {
      const url = process.env.DATABASE_URL;
      if (!url && process.env.VERCEL) throw new Error("DATABASE_URL is not set");
      const d = url ? pgDb(url) : await pgliteDb(path.join(process.cwd(), ".local", "pglite"));
      await d.exec(MIGRATION);
      return d;
    })().catch((e) => {
      g.__ep_db = undefined;
      throw e;
    });
  }
  return g.__ep_db;
}

export async function one<T extends Row>(q: Q, sql: string, params?: unknown[]): Promise<T | null> {
  const { rows } = await q.query<T>(sql, params);
  return rows[0] ?? null;
}

export async function event(q: Q, e: { user_id: string; account_id?: string | null; edge_id?: string | null; level?: "info" | "warn" | "error" | "trade"; message: string }) {
  await q.query(`insert into events (user_id, account_id, edge_id, level, message) values ($1, $2, $3, $4, $5)`, [
    e.user_id,
    e.account_id ?? null,
    e.edge_id ?? null,
    e.level ?? "info",
    e.message.slice(0, 1000),
  ]);
}
