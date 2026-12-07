import { isClientOrProfessional } from "@/lib/auth/roles";
import { afterResponse } from "@/lib/auth/background";
import { ok } from "@/lib/auth/http";
import { cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { lessonFailure } from "@/lib/lessons/route";
import { cancelSeries } from "@/lib/lessons/service";
import { deliverEmails } from "@/lib/notifications/service";

/** Cancels a lesson series. Either side of the series may; everyone else gets 404. The other side is notified. */
export async function POST(req: Request, ctx: RouteContext<"/api/lessons/[id]/cancel">) {
  try {
    const g = await cabinetRequest(req, isClientOrProfessional, "lessons", 60);
    if (!g.ok) return g.response;
    const r = await cancelSeries(g.user.id, (await ctx.params).id);
    if (!r.ok) return lessonFailure(r.error);
    afterResponse("notification e-mail", () => deliverEmails(r.value.notices));
    return ok();
  } catch (err) {
    return logFailure("cancel lessons", err);
  }
}
