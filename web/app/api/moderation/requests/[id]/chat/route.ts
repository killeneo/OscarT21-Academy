import { isStaff } from "@/lib/auth/roles";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { parseModerationReason } from "@/lib/requests/chat";
import { chatFail, logChatError } from "@/lib/requests/chat-route";
import { staffOpenChat } from "@/lib/requests/chat-service";

/**
 * A moderator or administrator reads a request chat (read-only). A reason is required and goes to the audit log
 * with the actor and the request. POST, not GET: it writes the audit entry and the reason stays out of URLs and
 * access logs. Everyone else gets the same 404 as for a route that does not exist.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/moderation/requests/[id]/chat">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isStaff(user)) return fail("not_found", 404);
    if (!(await allow(`moderation-chat:user:${user.id}`, 60, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    const reason = body ? parseModerationReason(body.reason) : null;
    if (!reason) return fail("reason_required", 400);
    const { id } = await ctx.params;
    const result = await staffOpenChat(user.id, id, reason);
    return result.ok ? ok(result.value) : chatFail(result.error);
  } catch (err) {
    logChatError("moderation chat", err);
    return fail("server_error", 500);
  }
}
