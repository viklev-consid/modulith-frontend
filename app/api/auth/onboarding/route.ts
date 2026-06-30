import {
  fetchBackend,
  getHasCompletedOnboarding,
  problemResponse,
  readJsonBody,
} from "@/lib/backend";
import { ensureUsableServerSession } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

// Reconcile redirect target. The proxy gates onboarding on the session
// cookie's `hasCompletedOnboarding` flag, which can drift from the backend
// (e.g. onboarding finished on another device). A render that detects the
// drift cannot fix the cookie itself — Server Components have a read-only
// cookie store — so it redirects here instead. We re-read the authoritative
// flag, persist it (legal in a Route Handler), and bounce to the right place.
// Idempotent and force-dynamic, so safe to reach via GET.
export async function GET(request: Request) {
  const session = await ensureUsableServerSession();

  if (!session?.accessToken) {
    return Response.redirect(new URL("/login", request.url));
  }

  session.hasCompletedOnboarding = await getHasCompletedOnboarding(
    session.accessToken,
  );
  await session.save();

  return Response.redirect(
    new URL(
      session.hasCompletedOnboarding ? "/app" : "/onboarding",
      request.url,
    ),
  );
}

export async function POST(request: Request) {
  const session = await ensureUsableServerSession();

  if (!session?.accessToken) {
    return Response.json(
      { title: "Unauthorized", status: 401 },
      { status: 401 },
    );
  }

  const body = await readJsonBody(request);
  if (body instanceof Response) return body;
  const response = await fetchBackend("/v1/users/me/onboarding", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session.accessToken}`,
    },
  });

  if (!response.ok) {
    return problemResponse(response);
  }

  session.hasCompletedOnboarding = true;
  await session.save();

  return new Response(null, { status: 204 });
}

export async function PUT() {
  const session = await ensureUsableServerSession();

  if (!session?.accessToken) {
    return Response.json(
      { title: "Unauthorized", status: 401 },
      { status: 401 },
    );
  }

  session.hasCompletedOnboarding = await getHasCompletedOnboarding(
    session.accessToken,
  );
  await session.save();

  return new Response(null, { status: 204 });
}
