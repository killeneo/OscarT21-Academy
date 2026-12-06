import { isPerson } from "@/lib/auth/roles";
import { SELF_NEEDS_CONSENT_VERSION } from "@/lib/auth/config";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { clearSelfNeeds, getSelfNeeds, setSelfNeeds } from "@/lib/cabinet/service";
import { parseSelfNeeds } from "@/lib/cabinet/validate";

// An individual's optional notes about what is important to know (ADR 0011). Individuals only; always the caller's
// own row, chosen by the session. Nobody else can read them: not specialists, not moderators, not the admin card.
// Contents are never logged.

export async function GET() {
  try {
    const g = await cabinetRead(isPerson, "self-needs");
    if (!g.ok) return g.response;
    const s = await getSelfNeeds(g.user.id);
    return ok({ needs: s.needs, consentAt: s.consentAt });
  } catch (err) {
    return logFailure("read self needs", err);
  }
}

/** Replaces the notes: `{ needs: [...], consent: true }`; an empty list deletes them with the consent. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isPerson, "self-needs");
    if (!g.ok) return g.response;
    const parsed = parseSelfNeeds(await readJson(req));
    if (!parsed) return fail("invalid_input", 400);
    await setSelfNeeds(g.user.id, parsed.needs, SELF_NEEDS_CONSENT_VERSION);
    return ok({ needs: parsed.needs });
  } catch (err) {
    return logFailure("update self needs", err);
  }
}

/** Deletes the notes and the consent. */
export async function DELETE(req: Request) {
  try {
    const g = await cabinetRequest(req, isPerson, "self-needs");
    if (!g.ok) return g.response;
    await clearSelfNeeds(g.user.id);
    return ok();
  } catch (err) {
    return logFailure("delete self needs", err);
  }
}
