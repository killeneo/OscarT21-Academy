import { isClientOrProfessional } from "@/lib/auth/roles";
import { ok } from "@/lib/auth/http";
import { cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { diaryFailure } from "@/lib/diary/route";
import { deleteEntry } from "@/lib/diary/service";

/** Deletes one diary entry. The specialist of the series only; the parent gets 403, anyone else 404. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/diary/[seriesId]/entries/[entryId]">) {
  try {
    const g = await cabinetRequest(req, isClientOrProfessional, "diary", 200);
    if (!g.ok) return g.response;
    const { seriesId, entryId } = await ctx.params;
    const r = await deleteEntry(g.user.id, seriesId, entryId);
    return r.ok ? ok() : diaryFailure(r.error);
  } catch (err) {
    return logFailure("delete diary entry", err);
  }
}
