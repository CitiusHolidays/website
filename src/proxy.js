import { NextResponse } from "next/server";
import { withoutPrivateParams } from "@/lib/privateAddress";
import { withReturnPathHeader } from "@/lib/requestReturnPath";

const isStaffWorkspace = (pathname) => pathname === "/portal" || pathname.startsWith("/portal/");

/**
 * Hands the requested Staff Workspace path to the portal layout, so a signed-out visitor is sent
 * back to that page after signing in. No auth decision is made here.
 *
 * An old address can hold a password or a message, from a form that was sent before its scripts were
 * there. The browser is sent to the same page without them before the page or its counters run.
 */
export function proxy(request) {
  const address = new URL(request.url);
  if (isStaffWorkspace(address.pathname)) {
    return NextResponse.next({
      request: { headers: withReturnPathHeader(request.headers, request.url) },
    });
  }
  const clean = withoutPrivateParams(address);
  if (clean.searchParams.size === address.searchParams.size) {
    return NextResponse.next();
  }
  const answer = NextResponse.redirect(clean, 303);
  answer.headers.set("Cache-Control", "no-store");
  answer.headers.set("Referrer-Policy", "no-referrer");
  return answer;
}

export const config = {
  matcher: [
    "/portal",
    "/portal/:path*",
    "/auth",
    "/auth/:path*",
    // Only for an address that the Contact form made, whichever of its fields was filled in: an empty one
    // does not count as there. Any other visit does not pass through here.
    { has: [{ key: "email", type: "query" }], source: "/contact" },
    { has: [{ key: "message", type: "query" }], source: "/contact" },
    { has: [{ key: "name", type: "query" }], source: "/contact" },
    { has: [{ key: "phone", type: "query" }], source: "/contact" },
    { has: [{ key: "subject", type: "query" }], source: "/contact" },
  ],
};
