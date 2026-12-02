import { afterResponse } from "@/lib/auth/background";
import { deliverEmails } from "@/lib/notifications/service";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { isClient } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { applyAction } from "@/lib/requests/service";
import { isAction } from "@/lib/requests/state";
import { REASON_MAX, freeText } from "@/lib/requests/validate";

/**
 * Moves a request along its workflow (review, accept, decline, cancel, complete). Who may do what is decided on the
 * server from ownership: the parent who sent the request or the owner of the addressed profile. Everyone else gets
 * the same "not found" as for an unknown id.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/status">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isClient(user.role) && user.role !== "specialist") return fail("forbidden", 403);
    if (!(await allow(`request-status:user:${user.id}`, 60, 3600))) return fail("rate_limited", 429);

    const body = await readJson(req);
    if (!body || !isAction(body.action)) return fail("invalid_input", 400);
    const reason = freeText(body.reason, REASON_MAX);
    if (reason === null) return fail("invalid_input", 400);

    const { id } = await ctx.params;
    const result = await applyAction(user.id, id, body.action, reason);
    if (!result.ok) {
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      return fail("not_found", 404);
    }
    const { notices } = result.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ status: result.value.status });
  } catch (err) {
    console.error("request status failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
