import { isPerson } from "@/lib/auth/roles";
import { BADGES_CONSENT_VERSION } from "@/lib/auth/config";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { parseBadges } from "@/lib/profile/badges";
import { clearOwnBadges, getOwnBadges, setOwnBadges } from "@/lib/profile/badges-service";

// The session user's own profile badges (ADR 0012): individuals and specialists. Always the caller's own row, chosen
// by the session. Contents are never logged.

export async function GET() {
  try {
    const g = await cabinetRead(isPerson, "badges");
    if (!g.ok) return g.response;
    const b = await getOwnBadges(g.user.id);
    return ok({ features: b.features, communication: b.communication, roles: b.roles, showInProfile: b.showInProfile, consentAt: b.consentAt });
  } catch (err) {
    return logFailure("read badges", err);
  }
}

/** Replaces the badges: `{ features, communication, roles, showInProfile, consent }`; nothing ticked deletes them. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isPerson, "badges");
    if (!g.ok) return g.response;
    const parsed = parseBadges(await readJson(req), { forChild: false });
    if (!parsed) return fail("invalid_input", 400);
    await setOwnBadges(g.user.id, parsed, BADGES_CONSENT_VERSION);
    return ok();
  } catch (err) {
    return logFailure("update badges", err);
  }
}

/** Deletes the badges and the consent. */
export async function DELETE(req: Request) {
  try {
    const g = await cabinetRequest(req, isPerson, "badges");
    if (!g.ok) return g.response;
    await clearOwnBadges(g.user.id);
    return ok();
  } catch (err) {
    return logFailure("delete badges", err);
  }
}
