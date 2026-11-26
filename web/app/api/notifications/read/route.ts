import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { parseIds } from "@/lib/notifications/kinds";
import { markRead } from "@/lib/notifications/service";

/** Marks the session user's own notifications as read: `{ all: true }` or `{ ids: [...] }`. Others' ids do nothing. */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!(await allow(`notifications-read:user:${user.id}`, 120, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    const ids = body.all === true ? "all" : parseIds(body.ids);
    if (ids === null) return fail("invalid_input", 400);
    const updated = await markRead(user.id, ids);
    return ok({ updated });
  } catch (err) {
    console.error("mark notifications read failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
