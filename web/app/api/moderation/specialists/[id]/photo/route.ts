import { isStaff } from "@/lib/auth/roles";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { decidePhoto } from "@/lib/profile/photo-service";

/**
 * A moderator's decision on a pending profile photo: `{ approve: true | false }`. Everyone else gets the same 404 as
 * for an unknown profile; nobody decides on their own photo. Recorded in the audit log.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/moderation/specialists/[id]/photo">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isStaff(user)) return fail("not_found", 404);
    if (!(await allow(`moderation:user:${user.id}`, 300, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    if (!body || typeof body.approve !== "boolean") return fail("invalid_input", 400);
    const { id } = await ctx.params;
    const r = await decidePhoto(user, id, body.approve);
    if (!r.ok) return r.error === "nothing_pending" ? fail("invalid_transition", 409) : fail("not_found", 404);
    return ok();
  } catch (err) {
    console.error("photo decision failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
