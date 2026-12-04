import { fail, ok } from "@/lib/auth/http";
import { getSessionUser } from "@/lib/auth/session";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { deletePendingAttachment, readAttachment } from "@/lib/requests/chat-service";
import { attachmentHeader } from "@/lib/verification/files";

/**
 * Downloads a chat attachment: the two sides of the request, or a moderator / administrator (recorded in the audit
 * log). Everyone else gets the same 404 as for an unknown id. Always a download, sandboxed, never cached.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/requests/[id]/attachments/[attachmentId]">) {
  try {
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    const { id, attachmentId } = await ctx.params;
    const file = await readAttachment({ id: user.id, role: user.role }, id, attachmentId);
    if (!file) return fail("not_found", 404);
    return new Response(new Uint8Array(file.bytes), {
      status: 200,
      headers: {
        "Content-Type": file.meta.mimeType,
        "Content-Length": String(file.bytes.byteLength),
        "Content-Disposition": attachmentHeader(file.meta.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        // next.config.ts sets the same policy for this path; the site-wide one would otherwise replace it.
        "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (err) {
    logChatError("chat attachment download", err);
    return fail("server_error", 500);
  }
}

/** Removes one of the caller's own files that has not been sent yet. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/requests/[id]/attachments/[attachmentId]">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: true, scope: "chat-upload", limit: 30, windowSeconds: 3600 });
    if (!g.ok) return g.response;
    const { attachmentId } = await ctx.params;
    const result = await deletePendingAttachment(g.user.id, g.requestId, attachmentId);
    return result.ok ? ok() : chatFail(result.error);
  } catch (err) {
    logChatError("chat attachment delete", err);
    return fail("server_error", 500);
  }
}
