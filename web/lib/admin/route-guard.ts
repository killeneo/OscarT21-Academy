// Shared checks of every administration API route. Server-only.
import { isAdmin } from "@/lib/auth/roles";
import { fail, hasSameOrigin } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";

/**
 * Same-origin request, a session, the administrator role and the per-administrator rate limit. Everyone who is not an
 * administrator gets the same 404 as for a route that does not exist.
 */
export async function adminRequest(req: Request): Promise<{ ok: true; user: SessionUser } | { ok: false; response: Response }> {
  if (!hasSameOrigin(req)) return { ok: false, response: fail("forbidden_origin", 403) };
  const user = await getSessionUser();
  if (!user) return { ok: false, response: fail("unauthorized", 401) };
  if (!isAdmin(user)) return { ok: false, response: fail("not_found", 404) };
  if (!(await allow(`admin:user:${user.id}`, 300, 3600))) return { ok: false, response: fail("rate_limited", 429) };
  return { ok: true, user };
}
