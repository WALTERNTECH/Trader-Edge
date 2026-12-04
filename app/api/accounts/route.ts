import { z } from "zod";
import { authed, body, json } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { sha256, token } from "@/lib/auth";

export const GET = authed(async (_req, user) => {
  const { rows } = await (await db()).query(
    `select id, name, token_hint, status, last_seen_at, login, server, company, currency, balance, equity, margin, free_margin, leverage,
            trade_allowed, trading_enabled, daily_loss_pct, max_total_open, day_start_equity, array_length(symbols, 1) as symbol_count, created_at
       from accounts where user_id = $1 order by created_at`,
    [user.id],
  );
  return json({ accounts: rows });
});

const Body = z.object({ name: z.string().trim().min(1, "name the account").max(60) });

export const POST = authed(async (req, user) => {
  const b = Body.parse(await body(req));
  const d = await db();
  const t = `ep_${token(24)}`;
  const a = await one<{ id: string }>(d, `insert into accounts (user_id, name, token_hash, token_hint) values ($1, $2, $3, $4) returning id`, [user.id, b.name, sha256(t), t.slice(-4)]);
  await event(d, { user_id: user.id, account_id: a!.id, message: `Added account "${b.name}". Waiting for the terminal to connect.` });
  return json({ id: a!.id, token: t });
});
