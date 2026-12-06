import { isProfessional } from "@/lib/auth/roles";
import { fail, ok, readJson } from "@/lib/auth/http";
import { checkAvailability } from "@/lib/cabinet/availability";
import { cabinetRead, cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { getSpecialistAvailability, setSpecialistAvailability } from "@/lib/lessons/availability-service";

// The session specialist's weekly free time. Specialists only; the profile is always the caller's own.

export async function GET() {
  try {
    const g = await cabinetRead(isProfessional, "availability");
    if (!g.ok) return g.response;
    const availability = await getSpecialistAvailability(g.user.id);
    return availability ? ok({ availability }) : fail("not_found", 404);
  } catch (err) {
    return logFailure("read specialist availability", err);
  }
}

/** Replaces the whole schedule: `{ timezone, slots: [{ day: 1..7, start: "HH:MM", end: "HH:MM" }] }`. */
export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "availability");
    if (!g.ok) return g.response;
    const checked = checkAvailability(await readJson(req));
    if (!checked.ok) return fail("invalid_input", 400, { issue: checked.issue });
    return (await setSpecialistAvailability(g.user.id, checked.value)) ? ok({ availability: checked.value }) : fail("not_found", 404);
  } catch (err) {
    return logFailure("update specialist availability", err);
  }
}

/** Clears the schedule (the time zone is kept). Booked lessons stay. */
export async function DELETE(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "availability");
    if (!g.ok) return g.response;
    return (await setSpecialistAvailability(g.user.id, null)) ? ok() : fail("not_found", 404);
  } catch (err) {
    return logFailure("clear specialist availability", err);
  }
}
