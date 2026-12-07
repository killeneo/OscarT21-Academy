import { isParent } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { summarizeAvailability } from "@/lib/cabinet/availability";
import { cabinetFailure, cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { createChild, listChildren } from "@/lib/cabinet/service";
import { getMessages, hasLocale } from "@/lib/i18n";
import { isCity } from "@/lib/geo";
import { parseChild } from "@/lib/cabinet/validate";
import { categorySlugs } from "@/lib/requests/service";

/**
 * The session parent's children for the request form: the label the parent chose and, when the child has a weekly
 * schedule, that schedule as one readable line in `?lang=` (prefills "convenient time"; "" without one). Nothing else.
 */
export async function GET(req: Request) {
  try {
    const g = await cabinetRead(isParent, "children");
    if (!g.ok) return g.response;
    const lang = new URL(req.url).searchParams.get("lang") ?? "";
    const m = getMessages(hasLocale(lang) ? lang : "ru").parent;
    const children = (await listChildren(g.user.id)).map((c) => ({
      id: c.id,
      title: c.label || m.children.untitled,
      summary: c.availability.slots.length > 0 ? summarizeAvailability(c.availability, m.availability.daysShort, m.availability.timezones[c.availability.timezone]) : "",
    }));
    return ok({ children });
  } catch (err) {
    return logFailure("list children", err);
  }
}

/** Adds a child (label, birth year, help directions) to the session parent's private profile. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const slugs = await categorySlugs();
    const input = parseChild(await readJson(req), (s) => slugs.has(s), new Date().getUTCFullYear(), isCity);
    if (!input) return fail("invalid_input", 400);
    const r = await createChild(g.user.id, input);
    return r.ok ? ok({ id: r.value.id }, 201) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("create child", err);
  }
}
