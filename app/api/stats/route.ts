import { authed, json } from "@/lib/api";
import { db, one } from "@/lib/db";
import { analyse, type StatTrade } from "@/lib/stats";

export const GET = authed(async (req, user) => {
  const q = req.nextUrl.searchParams;
  const d = await db();
  const params = [user.id, q.get("from"), q.get("to"), q.get("account"), q.get("edge")];
  const where = `t.user_id = $1 and ($2::timestamptz is null or t.close_time >= $2) and ($3::timestamptz is null or t.close_time < $3)
        and ($4::uuid is null or t.account_id = $4) and ($5::text is null or ($5 = 'manual' and t.edge_id is null) or t.edge_id::text = $5)`;
  const { rows } = await d.query<StatTrade>(
    `select t.net, t.r_multiple, t.open_time, t.close_time, t.symbol, t.side, e.name as edge_name, t.session, t.source, t.followed_plan
       from trades t left join edges e on e.id = t.edge_id where ${where}`,
    params,
  );
  const bal = await one<{ bal: number | null; cur: string | null; later: number }>(
    d,
    `select (select sum(balance) from accounts where user_id = $1 and ($3::uuid is null or id = $3)) as bal,
            (select min(currency) from accounts where user_id = $1 and ($3::uuid is null or id = $3)) as cur,
            (select coalesce(sum(net), 0) from trades t where t.user_id = $1 and ($2::timestamptz is null or t.close_time >= $2) and ($3::uuid is null or t.account_id = $3)) as later`,
    [user.id, q.get("from"), q.get("account")],
  );
  const startBalance = bal?.bal != null ? bal.bal - (bal.later ?? 0) : null;
  const ser = rows.map((r) => ({ ...r, open_time: r.open_time ? new Date(r.open_time).toISOString() : null, close_time: new Date(r.close_time).toISOString() }));
  return json({ stats: analyse(ser, user.tz, startBalance), currency: bal?.cur ?? null, startBalance });
});
