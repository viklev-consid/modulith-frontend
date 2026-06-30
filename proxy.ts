import { NextResponse, type NextRequest } from "next/server";

import { refreshSession } from "@/lib/backend";
import { SESSION_COOKIE_NAME } from "@/lib/constants";
import {
  hasRefreshableSession,
  hasUsableSession,
  sealSessionCookie,
  sessionCookieSetOptions,
  shouldRefreshSession,
  unsealSessionCookie,
  type SessionData,
} from "@/lib/session";

const publicRoutes = new Set([
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/confirm-email",
  "/goodbye",
  // Invite landing must be reachable both signed-in (one-click accept)
  // and signed-out (prompt to register/sign in). The page itself
  // branches on session state.
  "/invite",
]);

const publicPrefixes = ["/login/"];

function isPublicRoute(pathname: string) {
  return (
    publicRoutes.has(pathname) ||
    publicPrefixes.some((prefix) => pathname.startsWith(prefix))
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  let session = await unsealSessionCookie(
    request.cookies.get(SESSION_COOKIE_NAME)?.value,
  );

  // Silent refresh happens here — before any Server Component renders — because
  // the proxy is the only pre-render layer that can write the rotated session
  // cookie. Server Components have a read-only cookie store, so refreshing
  // there would throw "Cookies can only be modified in a Server Action or
  // Route Handler". Once we refresh, the new cookie is forwarded to the render
  // (via the request) and to the browser (via the response).
  let refreshedCookie: string | null = null;
  let clearedCookie = false;

  if (
    session &&
    hasRefreshableSession(session) &&
    (!hasUsableSession(session) || shouldRefreshSession(session))
  ) {
    const nextSession = await refreshSession(session);

    if (nextSession) {
      // Preserve fields the refresh response does not carry (e.g.
      // hasCompletedOnboarding) by merging onto the existing session.
      session = { ...session, ...nextSession } satisfies SessionData;
      refreshedCookie = await sealSessionCookie(session);
      request.cookies.set(SESSION_COOKIE_NAME, refreshedCookie);
    } else {
      // Refresh failed (rejected/expired/offline) — drop the session so the
      // guards below treat the request as signed-out.
      session = null;
      clearedCookie = true;
      request.cookies.delete(SESSION_COOKIE_NAME);
    }
  }

  const applyCookie = (response: NextResponse) => {
    if (refreshedCookie) {
      response.cookies.set(
        SESSION_COOKIE_NAME,
        refreshedCookie,
        sessionCookieSetOptions,
      );
    } else if (clearedCookie) {
      response.cookies.set(SESSION_COOKIE_NAME, "", {
        ...sessionCookieSetOptions,
        maxAge: 0,
      });
    }
    return response;
  };

  // Optimistic routing guard. Route handlers and server data loaders still
  // validate the access token before reaching protected data.
  const hasSession = Boolean(session && hasRefreshableSession(session));

  if (!hasSession && !isPublicRoute(pathname)) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return applyCookie(NextResponse.redirect(loginUrl));
  }

  if (
    hasSession &&
    (pathname === "/login" ||
      pathname.startsWith("/login/") ||
      pathname === "/register")
  ) {
    return applyCookie(NextResponse.redirect(new URL("/app", request.url)));
  }

  if (
    hasSession &&
    session?.hasCompletedOnboarding !== true &&
    pathname !== "/onboarding" &&
    !isPublicRoute(pathname)
  ) {
    return applyCookie(
      NextResponse.redirect(new URL("/onboarding", request.url)),
    );
  }

  // Forward the (possibly refreshed) request so the render reads the fresh
  // cookie instead of the stale one it arrived with.
  return applyCookie(NextResponse.next({ request }));
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
