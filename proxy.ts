import { type NextRequest, NextResponse } from "next/server";
import { routeSignin, signinPaths } from "./server/lib/signin-paths";

// Set on the rewrite to a sign-in page, which comes back through the proxy: it carries the secret
// address, so only a request that already knew it gets past the hiding.
const VIA = "x-fika-signin-via";

/** Shows the staff and admin sign-in pages at their secret addresses only (server/lib/signin-paths.ts). */
export function proxy(req: NextRequest) {
  const paths = signinPaths();
  const route = routeSignin(req.nextUrl.pathname, paths);
  if (!route) return NextResponse.next();
  if (route === "hide") {
    // Each page only behind its own address: the staff one doesn't open the admin page.
    const via = req.headers.get(VIA);
    const back = via ? routeSignin(via, paths) : null;
    const page = req.nextUrl.pathname.toLowerCase();
    if (back && back !== "hide" && (page === back.show || page.startsWith(`${back.show}/`))) {
      return NextResponse.next();
    }
    // No such route: Next answers with its usual "page not found" and a 404.
    return NextResponse.rewrite(new URL("/__not-found", req.url));
  }
  const headers = new Headers(req.headers);
  headers.set(VIA, req.nextUrl.pathname.toLowerCase().replace(/\/+$/, ""));
  const res = NextResponse.rewrite(new URL(route.show + req.nextUrl.search, req.url), {
    request: { headers },
  });
  // Kept out of search engines (the pages also send no Referer: see their metadata).
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  // Single-segment paths (where the secret addresses are) and the hidden routes.
  matcher: ["/:slug", "/auth/staff/:path*", "/auth/admin/:path*"],
};
