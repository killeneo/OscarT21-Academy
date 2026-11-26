import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { createChild } from "@/lib/cabinet/service";
import { parseChild } from "@/lib/cabinet/validate";
import { categorySlugs } from "@/lib/requests/service";

/** Adds a child (label, birth year, help directions) to the session parent's private profile. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, ["parent"], "children");
    if (!g.ok) return g.response;
    const slugs = await categorySlugs();
    const input = parseChild(await readJson(req), (s) => slugs.has(s), new Date().getUTCFullYear());
    if (!input) return fail("invalid_input", 400);
    const r = await createChild(g.user.id, input);
    return r.ok ? ok({ id: r.value.id }, 201) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("create child", err);
  }
}
