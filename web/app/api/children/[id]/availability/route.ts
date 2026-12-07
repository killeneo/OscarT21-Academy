import { isParent } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { checkAvailability } from "@/lib/cabinet/availability";
import { cabinetFailure, cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { getChildAvailability, setChildAvailability } from "@/lib/cabinet/service";

// A child's weekly availability. Only the session parent's own child; anyone else's id looks unknown (404).

export async function GET(_req: Request, ctx: RouteContext<"/api/children/[id]/availability">) {
  try {
    const g = await cabinetRead(isParent, "children");
    if (!g.ok) return g.response;
    const r = await getChildAvailability(g.user.id, (await ctx.params).id);
    return r.ok ? ok({ availability: r.value }) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("read child availability", err);
  }
}

/** Replaces the whole schedule: `{ timezone, slots: [{ day: 1..7, start: "HH:MM", end: "HH:MM" }] }`. */
export async function POST(req: Request, ctx: RouteContext<"/api/children/[id]/availability">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const checked = checkAvailability(await readJson(req));
    if (!checked.ok) return fail("invalid_input", 400, { issue: checked.issue });
    const r = await setChildAvailability(g.user.id, (await ctx.params).id, checked.value);
    return r.ok ? ok({ availability: checked.value }) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("update child availability", err);
  }
}

/** Clears the schedule (the time zone is kept). */
export async function DELETE(req: Request, ctx: RouteContext<"/api/children/[id]/availability">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const r = await setChildAvailability(g.user.id, (await ctx.params).id, null);
    return r.ok ? ok() : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("clear child availability", err);
  }
}
