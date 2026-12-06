import { fail, ok, readJson } from "@/lib/auth/http";
import { adminRequest } from "@/lib/admin/route-guard";
import { parseReason } from "@/lib/admin/validate";
import { parsePersonRoles } from "@/lib/auth/roles";
import { isUuid } from "@/lib/requests/validate";
import { changeRoles } from "@/lib/profile/roles-service";

/**
 * Changes a person's roles (administrators only, ADR 0013 decision 7): `{ roles: [...], reason }`, reason required.
 * Only person accounts; organization and staff kinds are never changed here (the operator command does that). The
 * same rules as for the person themself (open requests block removing a role). Recorded in the audit log.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/users/[id]/roles">) {
  try {
    const guard = await adminRequest(req);
    if (!guard.ok) return guard.response;
    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    const roles = parsePersonRoles(body.roles);
    if (!roles) return fail(Array.isArray(body.roles) && body.roles.length === 0 ? "roles_required" : "invalid_input", 400);
    const reason = parseReason(body.reason);
    if (reason === null) return fail("invalid_input", 400);
    if (reason === "") return fail("reason_required", 400);

    const { id } = await ctx.params;
    if (!isUuid(id)) return fail("not_found", 404);
    const r = await changeRoles({ id: guard.user.id, admin: true }, id.toLowerCase(), roles, reason);
    if (!r.ok) {
      if (r.error === "not_found") return fail("not_found", 404);
      if (r.error === "forbidden") return fail("forbidden", 403);
      return fail(r.error, 409);
    }
    return ok({ roles: r.roles });
  } catch (err) {
    console.error("admin user roles failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
