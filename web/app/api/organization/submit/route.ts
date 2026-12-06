import { isOrganization } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { submitOrganization } from "@/lib/cabinet/service";

/** Sends the session user's own organization profile to a moderator (from draft or after a rejection). */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isOrganization, "organization-submit", 20);
    if (!g.ok) return g.response;
    if (g.user.email !== null && !g.user.emailVerified) return fail("email_unverified", 403);
    if (!(await readJson(req))) return fail("invalid_input", 400);
    const r = await submitOrganization(g.user.id);
    return r.ok ? ok({ status: r.value.status }) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("submit organization", err);
  }
}
