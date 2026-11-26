import { afterResponse } from "@/lib/auth/background";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { cabinetFailure, logFailure } from "@/lib/cabinet/route";
import { decideOrganization } from "@/lib/cabinet/service";
import { isOrgAction } from "@/lib/cabinet/validate";
import { deliverEmails } from "@/lib/notifications/service";
import { multilineText } from "@/lib/profile/validate";

/** A moderator's or administrator's decision on an organization profile; everyone else gets 404. */
export async function POST(req: Request, ctx: RouteContext<"/api/moderation/organizations/[id]">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (user.role !== "moderator" && user.role !== "admin") return fail("not_found", 404);
    if (!(await allow(`moderation:user:${user.id}`, 300, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    if (!body || !isOrgAction(body.action)) return fail("invalid_input", 400);
    const reason = multilineText(body.reason, 1000);
    if (reason === null) return fail("invalid_input", 400);
    const r = await decideOrganization({ id: user.id, role: user.role }, (await ctx.params).id, body.action, reason);
    if (!r.ok) return cabinetFailure(r.error);
    const { notices } = r.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ status: r.value.status });
  } catch (err) {
    return logFailure("organization decision", err);
  }
}
