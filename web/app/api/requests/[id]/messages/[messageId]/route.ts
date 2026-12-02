import { fail, ok, readJson } from "@/lib/auth/http";
import { parseBody } from "@/lib/requests/chat";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { deleteMessage, editMessage } from "@/lib/requests/chat-service";

const LIMITS = { mutating: true, scope: "chat-edit", limit: 60, windowSeconds: 3600 } as const;

/** Edits the text of the caller's own message while the chat is open. Someone else's message gives 403. */
export async function PATCH(req: Request, ctx: RouteContext<"/api/requests/[id]/messages/[messageId]">) {
  try {
    const g = await chatRequest(req, ctx.params, LIMITS);
    if (!g.ok) return g.response;
    const body = await readJson(req);
    const text = body ? parseBody(body.body) : null;
    if (text === null) return fail("invalid_input", 400);
    const { messageId } = await ctx.params;
    const result = await editMessage(g.user.id, g.requestId, messageId, text);
    return result.ok ? ok(result.value) : chatFail(result.error);
  } catch (err) {
    logChatError("chat edit", err);
    return fail("server_error", 500);
  }
}

/** Deletes the caller's own message (text and files) while the chat is open; a "deleted" mark stays. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/requests/[id]/messages/[messageId]">) {
  try {
    const g = await chatRequest(req, ctx.params, LIMITS);
    if (!g.ok) return g.response;
    const { messageId } = await ctx.params;
    const result = await deleteMessage(g.user.id, g.requestId, messageId);
    return result.ok ? ok(result.value) : chatFail(result.error);
  } catch (err) {
    logChatError("chat delete", err);
    return fail("server_error", 500);
  }
}
