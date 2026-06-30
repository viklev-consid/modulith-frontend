import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import type { GetCurrentUserResponse } from "@/api/generated";
import { fetchBackend, publicUser, refreshSession } from "@/lib/backend";
import {
  getSession,
  hasRefreshableSession,
  hasUsableSession,
  shouldRefreshSession,
} from "@/lib/session";

/**
 * Render-safe session read. Returns the session only when its access token is
 * still usable. It NEVER refreshes or writes the cookie, because in a Server
 * Component / prefetch render the cookie store is read-only — `session.save()`
 * there throws "Cookies can only be modified in a Server Action or Route
 * Handler". Refresh + cookie rotation for rendered requests is owned by the
 * proxy (`proxy.ts`), which runs before render and can write the response
 * cookie. By the time render reads the cookie, the token is already fresh.
 */
export const getUsableServerSession = cache(async () => {
  const session = await getSession();

  if (!hasRefreshableSession(session) || !hasUsableSession(session)) {
    return null;
  }

  return session;
});

/**
 * Route-handler session read. Refreshes and persists the rotated token when
 * needed. Safe to call only from Route Handlers / Server Actions (where cookie
 * writes are allowed). Used by the auth route handlers, which the proxy matcher
 * excludes from its pre-render refresh.
 */
export async function ensureUsableServerSession() {
  const session = await getSession();

  if (!hasRefreshableSession(session)) {
    return null;
  }

  if (!hasUsableSession(session) || shouldRefreshSession(session)) {
    const nextSession = await refreshSession(session);

    if (!nextSession) {
      session.destroy();
      return null;
    }

    Object.assign(session, nextSession);
    await session.save();
  }

  return session;
}

export async function getServerSessionUser() {
  const session = await getUsableServerSession();

  if (!session?.user) {
    return null;
  }

  return publicUser(session.user);
}

export async function getServerCurrentUser() {
  const session = await getUsableServerSession();

  if (!session) {
    return null;
  }

  const response = await fetchBackend("/v1/users/me", {
    headers: {
      authorization: `Bearer ${session.accessToken}`,
    },
  });

  if (!response.ok) {
    return null;
  }

  return (await response.json()) as GetCurrentUserResponse;
}

export async function requireServerPermission(permission: string) {
  const currentUser = await getServerCurrentUser();

  if (!currentUser?.permissions.includes(permission)) {
    redirect("/app");
  }

  return currentUser;
}
