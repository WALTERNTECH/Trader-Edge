import { authed, json } from "@/lib/api";
import { db } from "@/lib/db";

export const GET = authed(async (req, user) => {
  const status = req.nextUrl.searchParams.get("status");
  const { rows } = await (await db()).query(
    `select s.id, s.symbol, s.tf, s.side, s.bar_time, s.status, s.reason, s.checklist, s.entry_ref, s.sl_dist, s.tp_dist, s.created_at, s.expires_at,
            e.name as edge_name, e.id as edge_id, a.name as account_name
       from signals s join edges e on e.id = s.edge_id join accounts a on a.id = s.account_id
      where s.user_id = $1 and ($2::text is null or s.status = $2) order by s.created_at desc limit 300`,
    [user.id, status],
  );
  return json({ signals: rows });
});
