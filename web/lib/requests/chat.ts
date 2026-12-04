// Pure rules of the request chat (no imports, unit-tested with node --test).

export const MESSAGE_MAX = 2000;
export const MESSAGES_PAGE = 50;
/** Changes returned by one poll at most; a client that is further behind asks again. */
export const POLL_BATCH = 200;
export const ATTACHMENTS_PER_MESSAGE = 3;
export const ATTACHMENTS_PER_REQUEST = 100;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
/** All attachments of one request together: with a 10 MB file limit alone, 100 files would be 1 GB per request. */
export const ATTACHMENT_BYTES_PER_REQUEST = 200 * 1024 * 1024;
export const MODERATION_REASON_MIN = 5;
export const MODERATION_REASON_MAX = 500;

/**
 * The chat opens when the specialist accepts the request and stays writable while the work goes on (the payment
 * statuses are not reachable yet but belong to the same engagement).
 */
const WRITABLE = ["accepted", "awaiting_payment", "paid"];

export function canWrite(status: string): boolean {
  return WRITABLE.includes(status);
}

/**
 * Whether the chat exists at all: only for a request that was accepted at some point. A request declined or
 * cancelled before acceptance never had one. Afterwards (completed, cancelled) the history stays readable.
 */
export function chatVisible(status: string, wasAccepted: boolean): boolean {
  return canWrite(status) || wasAccepted;
}

/** Message text: line breaks kept (one empty line at most), control characters refused. Empty is allowed here. */
export function parseBody(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").replace(/ +$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) return null;
  return [...v].length <= MESSAGE_MAX ? v : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A list of distinct attachment ids (at most ATTACHMENTS_PER_MESSAGE), or null for invalid input. Missing = []. */
export function parseAttachmentIds(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > ATTACHMENTS_PER_MESSAGE) return null;
  if (!value.every((v) => typeof v === "string" && UUID_RE.test(v))) return null;
  const ids = [...new Set((value as string[]).map((v) => v.toLowerCase()))];
  return ids.length === value.length ? ids : null;
}

export type NewMessage = { body: string; replyToId: string | null; attachmentIds: string[] };

/** A new message needs text or at least one attachment. */
export function parseNewMessage(body: Record<string, unknown> | null): NewMessage | null {
  if (!body) return null;
  const text = parseBody(body.body);
  const attachmentIds = parseAttachmentIds(body.attachmentIds);
  const reply = body.replyToId;
  const replyToId = reply === undefined || reply === null || reply === "" ? null : typeof reply === "string" && UUID_RE.test(reply) ? reply.toLowerCase() : undefined;
  if (text === null || attachmentIds === null || replyToId === undefined) return null;
  if (text === "" && attachmentIds.length === 0) return null;
  return { body: text, replyToId, attachmentIds };
}

/** Poll cursor: a non-negative integer sequence value, as a string (bigint in the database). */
export function parseCursor(value: string | null): string | null {
  if (value === null || value === "") return "0";
  return /^\d{1,18}$/.test(value) ? String(BigInt(value)) : null;
}

/** A moderator must say why they open a chat; the reason goes to the audit log. */
export function parseModerationReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  const len = [...v].length;
  return len >= MODERATION_REASON_MIN && len <= MODERATION_REASON_MAX ? v : null;
}

/**
 * Whether a new message notifies the other side: only when they have no unread chat notification for this request
 * yet, so a burst of messages gives one notification (and one e-mail), not one each.
 */
export function shouldNotify(hasUnreadChatNotice: boolean): boolean {
  return !hasUnreadChatNotice;
}

/** A short one-line preview of a message being answered. */
export function snippet(body: string, max = 120): string {
  const flat = body.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max - 1).join("")}…`;
}
