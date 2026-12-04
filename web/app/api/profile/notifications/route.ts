import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { isEmailLocale } from "@/lib/notifications/kinds";
import { setNotificationPreferences } from "@/lib/notifications/service";

/** The session user's own e-mail notification settings: on/off and the language of the letters. */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!(await allow(`notification-prefs:user:${user.id}`, 60, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    if (!body || typeof body.notifyEmail !== "boolean" || !isEmailLocale(body.locale)) return fail("invalid_input", 400);
    await setNotificationPreferences(user.id, { notifyEmail: body.notifyEmail, locale: body.locale });
    return ok();
  } catch (err) {
    console.error("notification preferences failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
