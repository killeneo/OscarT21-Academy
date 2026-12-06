import { isClient } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { cabinetFailure, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { setFavorite } from "@/lib/cabinet/service";

/** Adds a public specialist profile to, or removes it from, the session parent's favourites. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isClient, "favorites", 300);
    if (!g.ok) return g.response;
    const body = await readJson(req);
    if (!body || typeof body.specialistId !== "string" || typeof body.favorite !== "boolean") return fail("invalid_input", 400);
    const r = await setFavorite(g.user.id, body.specialistId, body.favorite);
    return r.ok ? ok({ favorite: body.favorite }) : cabinetFailure(r.error);
  } catch (err) {
    return logFailure("favorite", err);
  }
}
