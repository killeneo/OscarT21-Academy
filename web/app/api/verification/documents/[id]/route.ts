import { isProfessional } from "@/lib/auth/roles";
import { fail, hasSameOrigin, ok } from "@/lib/auth/http";
import { getSessionUser } from "@/lib/auth/session";
import { attachmentHeader } from "@/lib/verification/files";
import { deleteDocument, readDocument } from "@/lib/verification/service";

/**
 * Downloads a document: the owner of the profile by session; a moderator / administrator (and, when
 * PUBLIC_DOCUMENT_DOWNLOADS is on, any signed-in user for an approved document of a published profile) by session
 * plus a short-lived link signed for them (`?exp=…&sig=…`, ADR 0015). Everyone else gets the same 404 as for an
 * unknown id. Always a download (never rendered by the browser), sandboxed and never cached.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/verification/documents/[id]">) {
  try {
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    const { id } = await ctx.params;
    const query = new URL(req.url).searchParams;
    const doc = await readDocument(user, id, { exp: query.get("exp"), sig: query.get("sig") });
    if (!doc) return fail("not_found", 404);
    return new Response(new Uint8Array(doc.bytes), {
      status: 200,
      headers: {
        "Content-Type": doc.meta.mimeType,
        "Content-Length": String(doc.bytes.byteLength),
        "Content-Disposition": attachmentHeader(doc.meta.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        // next.config.ts sets the same policy for this path; the site-wide one would otherwise replace it.
        "Content-Security-Policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (err) {
    console.error("document download failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}

/** Deletes a document of the session user's own profile while it is a draft or waits for more documents. */
export async function DELETE(req: Request, ctx: RouteContext<"/api/verification/documents/[id]">) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isProfessional(user)) return fail("forbidden", 403);
    const { id } = await ctx.params;
    const result = await deleteDocument(user.id, id);
    if (!result.ok) {
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      if (result.error === "not_configured") return fail("not_configured", 503);
      return fail("not_found", 404);
    }
    return ok();
  } catch (err) {
    console.error("document delete failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
