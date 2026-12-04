import { authed, json } from "@/lib/api";
import { db } from "@/lib/db";

export const GET = authed(async (req, user) => {
  const level = req.nextUrl.searchParams.get("level");
  const { rows } = await (await db()).query(
    `select ev.id, ev.level, ev.message, ev.created_at, e.name as edge_name, a.name as account_name
       from events ev left join edges e on e.id = ev.edge_id left join accounts a on a.id = ev.account_id
      where ev.user_id = $1 and ($2::text is null or ev.level = $2) order by ev.id desc limit 400`,
    [user.id, level],
  );
  return json({ events: rows });
});
