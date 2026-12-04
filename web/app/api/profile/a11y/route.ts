import { db } from "@/lib/auth/db";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { logFailure } from "@/lib/cabinet/route";
import { parseA11y, readA11y } from "@/lib/profile/a11y";

// The signed-in user's own accessibility settings (any role). Read by the panel on page load, written when the user
// changes them. `prefs: null` means nothing saved yet. A visitor without a session gets `signedIn: false` (not 401, so
// every public page does not log a failed request).

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return ok({ signedIn: false, prefs: null });
    const { rows } = await db().query<{ a11y_prefs: unknown }>("SELECT a11y_prefs FROM users WHERE id = $1", [user.id]);
    const raw = rows[0]?.a11y_prefs ?? null;
    return ok({ signedIn: true, prefs: raw === null ? null : readA11y(raw) });
  } catch (err) {
    return logFailure("read a11y prefs", err);
  }
}

/** Replaces the settings: `{ text, contrast, motion, links }`. */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!(await allow(`a11y:user:${user.id}`, 120, 3600))) return fail("rate_limited", 429);
    const prefs = parseA11y(await readJson(req));
    if (!prefs) return fail("invalid_input", 400);
    await db().query("UPDATE users SET a11y_prefs = $2::jsonb, updated_at = now() WHERE id = $1", [user.id, JSON.stringify(prefs)]);
    return ok({ prefs });
  } catch (err) {
    return logFailure("save a11y prefs", err);
  }
}
