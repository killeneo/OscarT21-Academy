import { isParent } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { deleteChild, updateChild } from "@/lib/cabinet/service";
import { isCity } from "@/lib/geo";
import { parseChild } from "@/lib/cabinet/validate";
import { categorySlugs } from "@/lib/requests/service";

/** Updates one of the session parent's own children; anyone else's id looks unknown (404). */
export async function POST(req: Request, ctx: RouteContext<"/api/children/[id]">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const slugs = await categorySlugs();
    const input = parseChild(await readJson(req), (s) => slugs.has(s), new Date().getUTCFullYear(), isCity);
    if (!input) return fail("invalid_input", 400);
    const r = await updateChild(g.user.id, (await ctx.params).id, input);
    return r.ok ? ok() : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("update child", err);
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/children/[id]">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const r = await deleteChild(g.user.id, (await ctx.params).id);
    return r.ok ? ok() : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("delete child", err);
  }
}
