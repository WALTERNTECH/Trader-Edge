import { NextResponse, type NextRequest } from "next/server";

// Screens need a signed-in trader; the sign-in page, the EA's bridge and static files don't.
const PUBLIC = [/^\/login$/, /^\/signup$/, /^\/api\//, /^\/icons\//, /^\/manifest\.webmanifest$/, /^\/favicon/, /^\/_next\//];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  if (req.cookies.get("ep_session")?.value) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
