import { isProfessional } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { deleteService, updateService } from "@/lib/cabinet/service";
import { parseService } from "@/lib/cabinet/validate";

/** Updates one of the session user's own services; someone else's id looks unknown (404). */
export async function POST(req: Request, ctx: RouteContext<"/api/profile/services/[id]">) {
  try {
    const g = await cabinetRequest(req, isProfessional, "services");
    if (!g.ok) return g.response;
    const input = parseService(await readJson(req));
    if (!input) return fail("invalid_input", 400);
    const r = await updateService(g.user.id, (await ctx.params).id, input);
    return r.ok ? ok() : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("update service", err);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/profile/services/[id]">) {
  try {
    const g = await cabinetRequest(req, isProfessional, "services");
    if (!g.ok) return g.response;
    const r = await deleteService(g.user.id, (await ctx.params).id);
    return r.ok ? ok() : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("delete service", err);
  }
}
