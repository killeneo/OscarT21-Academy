import { isClientOrProfessional } from "@/lib/auth/roles";
import { afterResponse } from "@/lib/auth/background";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { diaryFailure } from "@/lib/diary/route";
import { loadDiary, saveEntry, seriesStartDate } from "@/lib/diary/service";
import { checkEntry } from "@/lib/diary/validate";
import { deliverEmails } from "@/lib/notifications/service";

// The diary of one lesson series (test version, ADR 0008). Both sides read; only the specialist writes.

export async function GET(_req: Request, ctx: RouteContext<"/api/diary/[seriesId]">) {
  try {
    const g = await cabinetRead(isClientOrProfessional, "diary");
    if (!g.ok) return g.response;
    const d = await loadDiary(g.user.id, (await ctx.params).seriesId);
    return d ? ok({ entries: d.entries, side: d.series.side, status: d.series.status }) : fail("not_found", 404);
  } catch (err) {
    return logFailure("read diary", err);
  }
}

/** Creates or replaces the entry of a lesson date: `{ lessonDate: "YYYY-MM-DD", topic, homework?, grade?: 1..5, comment? }`. */
export async function POST(req: Request, ctx: RouteContext<"/api/diary/[seriesId]">) {
  try {
    const g = await cabinetRequest(req, isClientOrProfessional, "diary", 200);
    if (!g.ok) return g.response;
    const { seriesId } = await ctx.params;
    // Ownership first, so a stranger cannot learn anything from validation errors.
    const d = await loadDiary(g.user.id, seriesId);
    if (!d) return fail("not_found", 404);
    if (d.series.side !== "specialist") return fail("forbidden", 403);
    const from = (await seriesStartDate(d.series.id)) ?? new Date().toISOString().slice(0, 10);
    const checked = checkEntry(await readJson(req), new Date().toISOString().slice(0, 10), from);
    if (!checked.ok) return fail("invalid_input", 400, { issue: checked.issue });
    const r = await saveEntry(g.user.id, seriesId, checked.value);
    if (!r.ok) return diaryFailure(r.error);
    afterResponse("notification e-mail", () => deliverEmails(r.value.notices));
    return ok({ id: r.value.id, created: r.value.created }, r.value.created ? 201 : 200);
  } catch (err) {
    return logFailure("save diary entry", err);
  }
}
