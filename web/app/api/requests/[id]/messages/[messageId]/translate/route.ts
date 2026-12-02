import { fail, ok, readJson } from "@/lib/auth/http";
import { hasLocale } from "@/lib/i18n";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { translateMessage } from "@/lib/requests/chat-service";

/**
 * Machine translation of one chat message into the reader's interface language (`{ lang }`), on demand. Only the
 * two sides of the request; everyone else gets 404. The text goes to the configured provider (ADR 0007); without
 * one the route answers 503 and the page hides the button.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/messages/[messageId]/translate">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: true, scope: "chat-translate", limit: 60, windowSeconds: 3600 });
    if (!g.ok) return g.response;
    const body = await readJson(req);
    const lang = typeof body?.lang === "string" && hasLocale(body.lang) ? body.lang : null;
    if (!lang) return fail("invalid_input", 400);
    const { messageId } = await ctx.params;
    const result = await translateMessage(g.user.id, g.requestId, messageId, lang);
    return result.ok ? ok({ translation: result.value }) : chatFail(result.error);
  } catch (err) {
    logChatError("chat translate", err);
    return fail("server_error", 500);
  }
}
