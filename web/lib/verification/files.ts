// Pure checks of uploaded qualification documents (no imports, unit-tested with node --test).

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS = 10;
export const DOCUMENT_KINDS = ["diploma", "certificate", "training", "qualification"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type DocumentMime = "application/pdf" | "image/jpeg" | "image/png";

export function isDocumentKind(value: unknown): value is DocumentKind {
  return typeof value === "string" && (DOCUMENT_KINDS as readonly string[]).includes(value);
}

const startsWith = (bytes: Uint8Array, sig: number[], at = 0) => bytes.length >= at + sig.length && sig.every((b, i) => bytes[at + i] === b);

/**
 * The file type from its content, never from the name or the declared Content-Type. Only PDF, JPEG and PNG are
 * accepted: no SVG, HTML, Office files or archives, which can carry scripts or macros.
 */
export function sniffMime(bytes: Uint8Array): DocumentMime | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return null;
}

// PDF names that run code, open other files or embed content. A scanned diploma never needs them. This is a
// heuristic (names inside compressed object streams are not seen); files are still only ever served as downloads.
const ACTIVE_PDF_NAMES = ["/JavaScript", "/Launch", "/EmbeddedFile", "/RichMedia", "/XFA"];

export function hasActivePdfContent(bytes: Uint8Array): boolean {
  const text = new TextDecoder("latin1").decode(bytes);
  return ACTIVE_PDF_NAMES.some((name) => text.includes(name));
}

export const EXTENSIONS: Record<DocumentMime, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

/**
 * The display name of an upload, sent percent-encoded in a header. Only the base name is kept, without control
 * characters, path separators or characters that break headers; the extension always matches the real type.
 */
export function cleanFileName(raw: string | null, mime: DocumentMime): string {
  let name = "";
  if (raw) {
    try {
      name = decodeURIComponent(raw);
    } catch {
      name = "";
    }
  }
  name = name
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f"<>|:*?;]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .trim();
  const ext = EXTENSIONS[mime];
  const base = [...name].slice(0, 120 - ext.length - 1).join("").replace(/^\.+/, "").trim() || "document";
  return `${base}.${ext}`;
}

/** Content-Disposition for a download: ASCII fallback plus the UTF-8 name (RFC 6266 / 5987). */
export function attachmentHeader(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
