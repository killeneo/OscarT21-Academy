import { fail, ok, readLimitedBytes } from "@/lib/auth/http";
import { ATTACHMENT_MAX_BYTES } from "@/lib/requests/chat";
import { chatFail, chatRequest, logChatError } from "@/lib/requests/chat-route";
import { uploadAttachment } from "@/lib/requests/chat-service";
import { cleanFileName, hasActivePdfContent, sniffMime } from "@/lib/verification/files";

/**
 * Uploads one file for the next chat message. Same rules as qualification documents (ADR 0002): raw body, the
 * percent-encoded name in `X-File-Name`, at most 10 MB, the type from the content only (PDF, JPEG, PNG), PDFs with
 * active content refused. The file stays private to the uploader until it is sent with a message.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/requests/[id]/attachments">) {
  try {
    const g = await chatRequest(req, ctx.params, { mutating: true, scope: "chat-upload", limit: 30, windowSeconds: 3600 });
    if (!g.ok) return g.response;
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > ATTACHMENT_MAX_BYTES) return fail("file_too_large", 413);
    const bytes = await readLimitedBytes(req, ATTACHMENT_MAX_BYTES);
    if (bytes === null) return fail("file_too_large", 413);
    if (bytes.byteLength === 0) return fail("invalid_input", 400);
    const mimeType = sniffMime(bytes);
    if (!mimeType) return fail("unsupported_file", 415);
    if (mimeType === "application/pdf" && hasActivePdfContent(bytes)) return fail("active_content", 415);
    const fileName = cleanFileName(req.headers.get("x-file-name"), mimeType);
    const result = await uploadAttachment(g.user.id, g.requestId, { fileName, mimeType, bytes });
    return result.ok ? ok({ attachment: result.value }, 201) : chatFail(result.error);
  } catch (err) {
    logChatError("chat upload", err);
    return fail("server_error", 500);
  }
}
