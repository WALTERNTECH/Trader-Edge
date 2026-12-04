import "server-only";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextRequest } from "next/server";
import { db, one } from "./db";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const COOKIE = "ep_session";
const SESSION_DAYS = 30;

export type User = { id: string; email: string; name: string; tz: string };

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const token = (bytes = 32) => randomBytes(bytes).toString("base64url");

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [kind, s, k] = stored.split("$");
  if (kind !== "scrypt" || !s || !k) return false;
  const want = Buffer.from(k, "base64");
  const got = await scrypt(pw, Buffer.from(s, "base64"), want.length);
  return timingSafeEqual(want, got);
}

export async function createSession(userId: string): Promise<{ value: string; maxAge: number }> {
  const value = token();
  const d = await db();
  await d.query(`insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + interval '${SESSION_DAYS} days')`, [sha256(value), userId]);
  await d.query(`delete from sessions where expires_at < now()`);
  return { value, maxAge: SESSION_DAYS * 86400 };
}

export async function endSession(value: string | undefined) {
  if (!value) return;
  await (await db()).query(`delete from sessions where token_hash = $1`, [sha256(value)]);
}

export async function userFrom(req: NextRequest): Promise<User | null> {
  const v = req.cookies.get(COOKIE)?.value;
  if (!v) return null;
  return one<User>(
    await db(),
    `select u.id, u.email, u.name, u.tz from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()`,
    [sha256(v)],
  );
}

export const cookieOpts = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});
