// Shared checks of the cabinet API routes. Server-only.
import { fail, hasSameOrigin } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import type { RoleHolder } from "@/lib/auth/roles";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import type { CabinetError } from "./service";

/** Who may use a route: a check of `lib/auth/roles.ts` such as `isClient` or `isProfessional` (ADR 0013). */
export type Access = (user: RoleHolder) => boolean;

type Guard = { ok: true; user: SessionUser } | { ok: false; response: Response };

/** Same origin, a session, `access` (403 otherwise) and a per-user rate limit for `scope`. */
export async function cabinetRequest(req: Request, access: Access, scope: string, limit = 120): Promise<Guard> {
  if (!hasSameOrigin(req)) return { ok: false, response: fail("forbidden_origin", 403) };
  const user = await getSessionUser();
  if (!user) return { ok: false, response: fail("unauthorized", 401) };
  if (!access(user)) return { ok: false, response: fail("forbidden", 403) };
  if (!(await allow(`${scope}:user:${user.id}`, limit, 3600))) return { ok: false, response: fail("rate_limited", 429) };
  return { ok: true, user };
}

/**
 * The same checks for a read (GET): browsers send no Origin on same-origin GETs, so there is no origin check; reads
 * change nothing, the session cookie is SameSite=Lax and the answer is `no-store` JSON of the user's own data.
 */
export async function cabinetRead(access: Access, scope: string, limit = 300): Promise<Guard> {
  const user = await getSessionUser();
  if (!user) return { ok: false, response: fail("unauthorized", 401) };
  if (!access(user)) return { ok: false, response: fail("forbidden", 403) };
  if (!(await allow(`${scope}:read:user:${user.id}`, limit, 3600))) return { ok: false, response: fail("rate_limited", 429) };
  return { ok: true, user };
}

export function cabinetFailure(error: CabinetError): Response {
  if (error === "limit") return fail("limit_reached", 409);
  if (error === "forbidden") return fail("forbidden", 403);
  if (error === "invalid_transition") return fail("invalid_transition", 409);
  if (error === "reason_required") return fail("reason_required", 400);
  return fail("not_found", 404);
}

export function logFailure(label: string, err: unknown): Response {
  console.error(`${label} failed:`, err instanceof Error ? err.message : "unknown error");
  return fail("server_error", 500);
}
