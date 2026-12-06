import { isPerson, parsePersonRoles } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { changeRoles } from "@/lib/profile/roles-service";

// The session person's own roles (ADR 0013): always the caller's own account, chosen by the session.

export async function GET() {
  try {
    const g = await cabinetRead(isPerson, "roles");
    if (!g.ok) return g.response;
    return ok({ roles: g.user.roles });
  } catch (err) {
    return logFailure("read roles", err);
  }
}

/**
 * Replaces the roles: `{ roles: [...] }`, at least one. 409 with `open_requests`, `open_client_requests` or
 * `open_child_requests` while a role being removed still has open requests (lib/profile/roles-service.ts).
 */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isPerson, "roles", 30);
    if (!g.ok) return g.response;
    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    const roles = parsePersonRoles(body.roles);
    if (!roles) return fail(Array.isArray(body.roles) && body.roles.length === 0 ? "roles_required" : "invalid_input", 400);
    const r = await changeRoles({ id: g.user.id, admin: false }, g.user.id, roles);
    if (!r.ok) return r.error === "not_found" || r.error === "forbidden" ? fail("forbidden", 403) : fail(r.error, 409);
    return ok({ roles: r.roles });
  } catch (err) {
    return logFailure("update roles", err);
  }
}
