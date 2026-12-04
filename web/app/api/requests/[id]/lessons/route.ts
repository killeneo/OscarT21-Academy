import { afterResponse } from "@/lib/auth/background";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { lessonFailure } from "@/lib/lessons/route";
import { bookSeries, bookingContext } from "@/lib/lessons/service";
import { deliverEmails } from "@/lib/notifications/service";

// Regular lessons of an accepted request. Only the client (parent or individual) who sent the request may see the free windows and book;
// anyone else (the specialist included) gets the same 404 as for an unknown id.

/** Free windows per own child: `{ specialist: { timezone, slots }, children: [{ id, label, availability, windows }] }`. */
export async function GET(_req: Request, ctx: RouteContext<"/api/requests/[id]/lessons">) {
  try {
    const g = await cabinetRead(["parent", "individual"], "lessons");
    if (!g.ok) return g.response;
    const context = await bookingContext(g.user.id, (await ctx.params).id, g.user.role === "individual");
    return context ? ok(context) : fail("not_found", 404);
  } catch (err) {
    return logFailure("read lesson booking", err);
  }
}

/** Books weekly slots: `{ childId, subject?, slots: [{ day: 1..7, start: "HH:MM", end: "HH:MM" }] }` in the specialist's zone. */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/lessons">) {
  try {
    const g = await cabinetRequest(req, ["parent", "individual"], "lessons", 60);
    if (!g.ok) return g.response;
    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    const r = await bookSeries(g.user.id, (await ctx.params).id, { childId: body.childId, slots: body.slots, subject: body.subject }, g.user.role === "individual");
    if (!r.ok) return lessonFailure(r.error, r.issue);
    afterResponse("notification e-mail", () => deliverEmails(r.value.notices));
    return ok({ id: r.value.id }, 201);
  } catch (err) {
    return logFailure("book lessons", err);
  }
}
