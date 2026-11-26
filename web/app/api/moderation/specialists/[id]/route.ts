import { afterResponse } from "@/lib/auth/background";
import { deliverEmails } from "@/lib/notifications/service";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { multilineText } from "@/lib/profile/validate";
import { decide, REASON_MAX } from "@/lib/verification/service";
import { isModerationAction } from "@/lib/verification/state";

/**
 * A moderator's or administrator's decision on a specialist profile: approve, ask for documents, reject, block.
 * Everyone else gets the same 404 as for an unknown profile. Every decision is recorded with actor and reason.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/moderation/specialists/[id]">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (user.role !== "moderator" && user.role !== "admin") return fail("not_found", 404);
    if (!(await allow(`moderation:user:${user.id}`, 300, 3600))) return fail("rate_limited", 429);

    const body = await readJson(req);
    if (!body || !isModerationAction(body.action)) return fail("invalid_input", 400);
    const reason = multilineText(body.reason, REASON_MAX);
    if (reason === null) return fail("invalid_input", 400);

    const { id } = await ctx.params;
    const result = await decide({ id: user.id, role: user.role }, id, body.action, reason);
    if (!result.ok) {
      if (result.error === "reason_required") return fail("reason_required", 400);
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      return fail("not_found", 404);
    }
    const { notices } = result.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ status: result.value.status });
  } catch (err) {
    console.error("moderation decision failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
