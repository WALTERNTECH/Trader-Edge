import { authed, json, HttpError } from "@/lib/api";
import { db, one, event } from "@/lib/db";
import { sha256, token } from "@/lib/auth";

export const POST = authed(async (_req, user, p) => {
  const d = await db();
  const t = `ep_${token(24)}`;
  const a = await one<{ name: string }>(d, `update accounts set token_hash = $3, token_hint = $4, status = 'waiting' where id = $1 and user_id = $2 returning name`, [p.id, user.id, sha256(t), t.slice(-4)]);
  if (!a) throw new HttpError(404, "Account not found.");
  await event(d, { user_id: user.id, account_id: p.id, level: "warn", message: `New bridge token for ${a.name}. Paste it into the EA; the old one no longer works.` });
  return json({ token: t });
});
