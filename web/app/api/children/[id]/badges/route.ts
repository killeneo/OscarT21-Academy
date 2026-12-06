import { isParent } from "@/lib/auth/roles";
import { BADGES_CONSENT_VERSION } from "@/lib/auth/config";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { EMPTY_BADGES, parseBadges } from "@/lib/profile/badges";
import { setChildBadges } from "@/lib/profile/badges-service";

// Badges of one of the session parent's own children (ADR 0012): features and ways of communicating only. Anyone
// else's child id looks unknown (404). Contents are never logged.

/** Replaces the child's badges: `{ features, communication, showInProfile, consent }`; nothing ticked deletes them. */
export async function POST(req: Request, ctx: RouteContext<"/api/children/[id]/badges">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const parsed = parseBadges(await readJson(req), { forChild: true });
    if (!parsed) return fail("invalid_input", 400);
    const done = await setChildBadges(g.user.id, (await ctx.params).id, parsed, BADGES_CONSENT_VERSION);
    return done ? ok() : fail("not_found", 404);
  } catch (err) {
    return logFailure("update child badges", err);
  }
}

/** Deletes the child's badges and the consent. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/children/[id]/badges">) {
  try {
    const g = await cabinetRequest(req, isParent, "children");
    if (!g.ok) return g.response;
    const done = await setChildBadges(g.user.id, (await ctx.params).id, { ...EMPTY_BADGES, consent: false }, BADGES_CONSENT_VERSION);
    return done ? ok() : fail("not_found", 404);
  } catch (err) {
    return logFailure("delete child badges", err);
  }
}
