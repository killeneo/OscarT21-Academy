import { fail, ok, readJson } from "@/lib/auth/http";
import { adminRequest } from "@/lib/admin/route-guard";
import { setUserStatus } from "@/lib/admin/service";
import { isUserAction, parseReason } from "@/lib/admin/validate";

/**
 * Suspends or reactivates an account (administrators only). Not one's own account and not another administrator's;
 * suspension needs a reason and ends the account's sessions. Recorded in the audit log.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/users/[id]/status">) {
  try {
    const guard = await adminRequest(req);
    if (!guard.ok) return guard.response;
    const body = await readJson(req);
    if (!body || !isUserAction(body.action)) return fail("invalid_input", 400);
    const reason = parseReason(body.reason);
    if (reason === null) return fail("invalid_input", 400);
    if (body.action === "suspend" && reason === "") return fail("reason_required", 400);

    const { id } = await ctx.params;
    const result = await setUserStatus(guard.user.id, id, body.action, reason);
    if (!result.ok) {
      if (result.error === "forbidden") return fail("forbidden", 403);
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      return fail("not_found", 404);
    }
    return ok({ status: result.value.status });
  } catch (err) {
    console.error("admin user status failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
