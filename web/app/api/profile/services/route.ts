import { isProfessional } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { createService } from "@/lib/cabinet/service";
import { parseService } from "@/lib/cabinet/validate";

/** Adds a service (title, description, format, price, duration) to the session user's own specialist profile. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "services");
    if (!g.ok) return g.response;
    const input = parseService(await readJson(req));
    if (!input) return fail("invalid_input", 400);
    const r = await createService(g.user.id, input);
    return r.ok ? ok({ id: r.value.id }, 201) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("create service", err);
  }
}
