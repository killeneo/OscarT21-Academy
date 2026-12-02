import { afterResponse } from "@/lib/auth/background";
import { fail, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { deliverEmails } from "@/lib/notifications/service";
import { parseCursor, parseNewMessage } from "@/lib/requests/chat";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { listChanges, listOlder, sendMessage } from "@/lib/requests/chat-service";

/**
 * Polling: `?after=<seq>` returns every message added, edited or deleted after that change counter, plus the
 * request status. `?before=<messageId>` returns the page of earlier messages. Only the two sides of the request.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/requests/[id]/messages">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: false, scope: "chat-read", limit: 1200, windowSeconds: 3600 });
    if (!g.ok) return g.response;
    const url = new URL(req.url);
    const before = url.searchParams.get("before");
    if (before !== null) {
      const result = await listOlder(g.user.id, g.requestId, before);
      return result.ok ? ok(result.value) : chatFail(result.error);
    }
    const after = parseCursor(url.searchParams.get("after"));
    if (after === null) return fail("invalid_input", 400);
    const result = await listChanges(g.user.id, g.requestId, after);
    return result.ok ? ok(result.value) : chatFail(result.error);
  } catch (err) {
    logChatError("chat poll", err);
    return fail("server_error", 500);
  }
}

/** Sends a message: text (up to 2000 characters) and/or up to 3 uploaded attachments, optionally answering one. */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/messages">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: true, scope: "chat-send", limit: 30, windowSeconds: 600 });
    if (!g.ok) return g.response;
    const input = parseNewMessage(await readJson(req));
    if (!input) return fail("invalid_input", 400);
    if (!(await allow(`chat-send:request:${g.requestId}`, 200, 86400))) return fail("rate_limited", 429);
    const result = await sendMessage(g.user.id, g.requestId, input);
    if (!result.ok) return chatFail(result.error);
    const { notices } = result.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ message: result.value.message }, 201);
  } catch (err) {
    logChatError("chat send", err);
    return fail("server_error", 500);
  }
}
