import { fail, ok, readJson } from "@/lib/auth/http";
import { adminRequest } from "@/lib/admin/route-guard";
import { eraseAccount } from "@/lib/admin/erase";
import { parseReason } from "@/lib/admin/validate";

/**
 * Erases a suspended account and its personal data (administrators only). Needs a reason; never one's own account
 * or another administrator's. Recorded in the audit log without personal data.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/users/[id]/erase">) {
  try {
    const guard = await adminRequest(req);
    if (!guard.ok) return guard.response;
    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    const reason = parseReason(body.reason);
    if (reason === null) return fail("invalid_input", 400);
    if (reason === "") return fail("reason_required", 400);

    const { id } = await ctx.params;
    const result = await eraseAccount(guard.user.id, id, reason);
    if (!result.ok) {
      if (result.error === "forbidden") return fail("forbidden", 403);
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      return fail("not_found", 404);
    }
    return ok({ files: result.value.files, filesNotRemoved: result.value.filesNotRemoved });
  } catch (err) {
    console.error("admin account erase failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
