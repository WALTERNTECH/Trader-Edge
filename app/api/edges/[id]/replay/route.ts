import { z } from "zod";
import { authed, body, json, HttpError } from "@/lib/api";
import { db, one } from "@/lib/db";
import { SpecSchema, feedsFor } from "@/lib/edge";
import { evaluate } from "@/lib/evaluate";
import { replay, summarize } from "@/lib/replay";
import { loadFeeds } from "@/lib/engine";

// History check on the bars the terminal has already sent. Takes the saved rules, or unsaved ones from the builder.
const Body = z.object({ spec: SpecSchema.optional(), account_id: z.string().uuid().optional() });

export const POST = authed(async (req, user, p) => {
  const b = Body.parse(await body(req).catch(() => ({})));
  const d = await db();
  let spec = b.spec;
  let accountId = b.account_id;
  if (p.id !== "draft") {
    const e = await one<{ spec: unknown; account_id: string }>(d, `select spec, account_id from edges where id = $1 and user_id = $2`, [p.id, user.id]);
    if (!e) throw new HttpError(404, "Edge not found.");
    spec ??= SpecSchema.parse(e.spec);
    accountId ??= e.account_id;
  }
  if (!spec || !accountId) throw new HttpError(400, "Pick an account and set the rules first.");
  const acct = await one<{ quotes: Record<string, { point: number }> }>(d, `select quotes from accounts where id = $1 and user_id = $2`, [accountId, user.id]);
  if (!acct) throw new HttpError(404, "Account not found.");
  const tfs = [...new Set(feedsFor(spec).map((f) => f.tf))];
  const results = [];
  for (const symbol of spec.symbols) {
    const feeds = await loadFeeds(d, accountId, symbol, tfs);
    const ev = evaluate(spec, feeds);
    if (!ev.ready) {
      results.push({ symbol, missing: ev.missing, bars: ev.entry.t.length, trades: [], from: null, to: null });
      continue;
    }
    results.push({ ...replay(spec, ev, symbol, acct.quotes?.[symbol]?.point ?? null), missing: [] });
  }
  const all = results.flatMap((r) => r.trades);
  return json({ results: results.map((r) => ({ ...r, trades: r.trades.slice(-200) })), summary: summarize(all) });
});
