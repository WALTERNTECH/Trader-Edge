import { authed, json } from "@/lib/api";
import { db } from "@/lib/db";

// Journal: every closed trade on the trader's accounts, newest first. ?format=csv downloads it.
export const GET = authed(async (req, user) => {
  const q = req.nextUrl.searchParams;
  const { rows } = await (await db()).query<Record<string, unknown>>(
    `select t.*, e.name as edge_name, a.name as account_name, a.currency
       from trades t left join edges e on e.id = t.edge_id join accounts a on a.id = t.account_id
      where t.user_id = $1
        and ($2::timestamptz is null or t.close_time >= $2) and ($3::timestamptz is null or t.close_time < $3)
        and ($4::uuid is null or t.account_id = $4) and ($5::text is null or ($5 = 'manual' and t.edge_id is null) or t.edge_id::text = $5)
        and ($6::text is null or t.symbol = $6)
      order by t.close_time desc limit 2000`,
    [user.id, q.get("from"), q.get("to"), q.get("account"), q.get("edge"), q.get("symbol")],
  );
  if (q.get("format") === "csv") {
    const cols = ["close_time", "open_time", "account_name", "edge_name", "source", "symbol", "side", "volume", "open_price", "close_price", "sl", "profit", "commission", "swap", "net", "r_multiple", "session", "rating", "emotion", "followed_plan", "tags", "notes"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : Array.isArray(v) ? v.join(" ") : v instanceof Date ? v.toISOString() : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
    return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="edgepilot-journal.csv"` } });
  }
  return json({ trades: rows });
});
