import { isStaff } from "@/lib/auth/roles";
import { afterResponse } from "@/lib/auth/background";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { parseDecision } from "@/lib/complaints/rules";
import { decideComplaint } from "@/lib/complaints/service";
import { deliverEmails } from "@/lib/notifications/service";

/**
 * A moderator's or administrator's decision on a complaint: take into review, resolve or reject (with a reason).
 * Recorded in the audit log; the reporter is notified of a final decision. Everyone else gets 404.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/moderation/complaints/[id]">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isStaff(user)) return fail("not_found", 404);
    if (!(await allow(`complaint-decision:user:${user.id}`, 120, 3600))) return fail("rate_limited", 429);
    const decision = parseDecision(await readJson(req));
    if (!decision) return fail("reason_required", 400);
    const { id } = await ctx.params;
    const result = await decideComplaint(user.id, id, decision);
    if (!result.ok) {
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      if (result.error === "forbidden") return fail("forbidden", 403);
      return fail("not_found", 404);
    }
    const notices = result.value.notices;
    if (notices.length) afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ status: result.value.status });
  } catch (err) {
    console.error("complaint decision failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
