import { isProfessional } from "@/lib/auth/roles";
import { fail, hasSameOrigin, ok, readLimitedBytes } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { cleanFileName, hasActivePdfContent, isDocumentKind, MAX_FILE_BYTES, sniffMime } from "@/lib/verification/files";
import { addDocument } from "@/lib/verification/service";

/**
 * Uploads one qualification document to the session user's own specialist profile. The body is the raw file
 * (no multipart parsing); the kind and the display name come in headers (`X-Document-Kind`, percent-encoded
 * `X-File-Name`), never in the URL. The size is enforced while reading and the type is taken from the content.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isProfessional(user)) return fail("forbidden", 403);
    if (!(await allow(`verification-upload:user:${user.id}`, 30, 3600))) return fail("rate_limited", 429);

    const kind = req.headers.get("x-document-kind");
    if (!isDocumentKind(kind)) return fail("invalid_input", 400);
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) return fail("file_too_large", 413);
    const bytes = await readLimitedBytes(req, MAX_FILE_BYTES);
    if (bytes === null) return fail("file_too_large", 413);
    if (bytes.byteLength === 0) return fail("invalid_input", 400);
    const mimeType = sniffMime(bytes);
    if (!mimeType) return fail("unsupported_file", 415);
    if (mimeType === "application/pdf" && hasActivePdfContent(bytes)) return fail("active_content", 415);

    const fileName = cleanFileName(req.headers.get("x-file-name"), mimeType);
    const result = await addDocument(user.id, { kind, fileName, mimeType, bytes });
    if (!result.ok) {
      if (result.error === "not_configured") return fail("not_configured", 503);
      if (result.error === "not_found") return fail("not_found", 404);
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      if (result.error === "too_many_documents") return fail("too_many_documents", 409);
      if (result.error === "duplicate_document") return fail("duplicate_document", 409);
      return fail("server_error", 500);
    }
    return ok({ id: result.value.id }, 201);
  } catch (err) {
    console.error("document upload failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
