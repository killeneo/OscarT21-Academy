// Shared checks of the request chat API routes. Server-only.
import { fail, hasSameOrigin } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { isClient } from "@/lib/auth/roles";
import { getSessionUser, type SessionUser } from "@/lib/auth/session";
import type { ChatError } from "./chat-service";
import { isUuid } from "./validate";

type Guard = { ok: true; user: SessionUser; requestId: string } | { ok: false; response: Response };

/**
 * Session, a parent or specialist account, a well-formed request id and a per-user rate limit; state-changing calls
 * also need a same-origin request. Other roles get the same 404 as a stranger: chats are read by staff only through
 * the audited moderation route. Whether the user is a side of this request is decided by the service.
 */
export async function chatRequest(
  req: Request,
  params: Promise<{ id: string }>,
  opts: { mutating: boolean; scope: string; limit: number; windowSeconds: number },
): Promise<Guard> {
  if (opts.mutating && !hasSameOrigin(req)) return { ok: false, response: fail("forbidden_origin", 403) };
  const user = await getSessionUser();
  if (!user) return { ok: false, response: fail("unauthorized", 401) };
  const { id } = await params;
  if ((!isClient(user.role) && user.role !== "specialist") || !isUuid(id)) return { ok: false, response: fail("not_found", 404) };
  if (!(await allow(`${opts.scope}:user:${user.id}`, opts.limit, opts.windowSeconds))) return { ok: false, response: fail("rate_limited", 429) };
  return { ok: true, user, requestId: id.toLowerCase() };
}

export function chatFail(error: ChatError): Response {
  switch (error) {
    case "chat_closed":
      return fail("chat_closed", 409);
    case "unavailable":
      return fail("unavailable", 409);
    case "invalid_input":
      return fail("invalid_input", 400);
    case "forbidden":
      return fail("forbidden", 403);
    case "limit_reached":
      return fail("limit_reached", 409);
    case "not_configured":
      return fail("not_configured", 503);
    case "translation_failed":
      return fail("translation_failed", 502);
    case "rate_limited":
      return fail("rate_limited", 429);
    default:
      return fail("not_found", 404);
  }
}

export function logChatError(label: string, err: unknown): void {
  // Never the message text, file names or ids of people: the error message only.
  console.error(`${label} failed:`, err instanceof Error ? err.message : "unknown error");
}
