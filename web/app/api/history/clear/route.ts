import { isClient } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { clearViews } from "@/lib/cabinet/service";

/** Clears the session user's own viewing history. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isClient, "history");
    if (!g.ok) return g.response;
    if (!(await readJson(req))) return fail("invalid_input", 400);
    await clearViews(g.user.id);
    return ok();
  } catch (err) {
    return logFailure("clear history", err);
  }
}
