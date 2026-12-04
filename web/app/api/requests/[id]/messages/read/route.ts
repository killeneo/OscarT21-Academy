import { fail, ok, readJson } from "@/lib/auth/http";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { markChatRead } from "@/lib/requests/chat-service";

/** Marks the chat read up to the last message the client has shown (`lastMessageId`). */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/messages/read">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: true, scope: "chat-read", limit: 1200, windowSeconds: 3600 });
    if (!g.ok) return g.response;
    const body = await readJson(req);
    if (!body || typeof body.lastMessageId !== "string") return fail("invalid_input", 400);
    const result = await markChatRead(g.user.id, g.requestId, body.lastMessageId);
    return result.ok ? ok() : chatFail(result.error);
  } catch (err) {
    logChatError("chat read", err);
    return fail("server_error", 500);
  }
}
