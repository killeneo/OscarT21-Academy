import { isOrganization } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { saveOrganization } from "@/lib/cabinet/service";
import { parseOrganization } from "@/lib/cabinet/validate";
import { isCity } from "@/lib/geo";

/**
 * Saves the session user's own organization profile. Needs a confirmed e-mail (anyone can sign up with someone else's
 * address). The status never comes from the body; an approved profile returns to review if its name or type changes.
 */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isOrganization, "organization", 60);
    if (!g.ok) return g.response;
    if (g.user.email !== null && !g.user.emailVerified) return fail("email_unverified", 403);
    const input = parseOrganization(await readJson(req), isCity);
    if (!input) return fail("invalid_input", 400);
    const r = await saveOrganization(g.user.id, input);
    return r.ok ? ok({ status: r.value.status }) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("save organization", err);
  }
}
