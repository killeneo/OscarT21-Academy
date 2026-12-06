import { isProfessional } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { getSpecialistNeeds, setSpecialistNeeds } from "@/lib/cabinet/service";
import { parseSpecialistNeeds } from "@/lib/cabinet/validate";

// Which child needs the session specialist works with. Specialists only; the profile is always the caller's own.

export async function GET() {
  try {
    const g = await cabinetRead(isProfessional, "child-needs");
    if (!g.ok) return g.response;
    const needs = await getSpecialistNeeds(g.user.id);
    return needs ? ok({ needs }) : fail("not_found", 404);
  } catch (err) {
    return logFailure("read specialist child needs", err);
  }
}

/** Replaces the whole list: `{ needs: ["speech", "pace", ...] }` from the fixed list; an empty list clears it. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "child-needs");
    if (!g.ok) return g.response;
    const body = await readJson(req);
    const needs = parseSpecialistNeeds(body && typeof body === "object" ? (body as Record<string, unknown>).needs : undefined);
    if (!needs) return fail("invalid_input", 400);
    return (await setSpecialistNeeds(g.user.id, needs)) ? ok({ needs }) : fail("not_found", 404);
  } catch (err) {
    return logFailure("update specialist child needs", err);
  }
}
