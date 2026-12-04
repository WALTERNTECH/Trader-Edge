import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { userFrom, type User } from "./auth";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

type Ctx = { params: Promise<Record<string, string>> };

function fail(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return json({ error: `${i.path.join(".") || "input"}: ${i.message}` }, 400);
  }
  console.error(e);
  if (e instanceof Error && e.message === "DATABASE_URL is not set") return json({ error: "EdgePilot is not connected to its database yet. Try again shortly." }, 503);
  return json({ error: "Something went wrong on our side. Try again." }, 500);
}

/** A route that needs a signed-in trader. */
export function authed(fn: (req: NextRequest, user: User, params: Record<string, string>) => Promise<Response>) {
  return async (req: NextRequest, ctx: Ctx) => {
    try {
      const user = await userFrom(req);
      if (!user) return json({ error: "Sign in again." }, 401);
      return await fn(req, user, ctx?.params ? await ctx.params : {});
    } catch (e) {
      return fail(e);
    }
  };
}

export function open(fn: (req: NextRequest, params: Record<string, string>) => Promise<Response>) {
  return async (req: NextRequest, ctx: Ctx) => {
    try {
      return await fn(req, ctx?.params ? await ctx.params : {});
    } catch (e) {
      return fail(e);
    }
  };
}

export async function body(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "The request body is not JSON.");
  }
}
