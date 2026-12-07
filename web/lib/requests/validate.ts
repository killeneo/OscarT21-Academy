// Pure validation of the request form (no imports, unit-tested with node --test).

export type RequestInput = {
  specialistId: string;
  contactName: string;
  contactPhone: string;
  helpDirection: string;
  preferredFormat: "online" | "offline" | "any";
  contactTime: string;
  comment: string;
  /** The parent's own child whose card is passed to the specialist (with the parent's consent); null: none. */
  childId: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z_]{1,40}$/;

export const COMMENT_MAX = 1000;
/** Long enough for a weekly schedule copied from a child's availability (lib/cabinet/availability.ts). */
export const CONTACT_TIME_MAX = 300;
export const REASON_MAX = 500;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function line(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  const len = [...v].length;
  return len >= min && len <= max ? v : null;
}

/** Multi-line text: line breaks kept (one empty line at most), control characters refused. Empty is allowed. */
export function freeText(value: unknown, max: number): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) return null;
  return [...v].length <= max ? v : null;
}

/** "+998 90 123-45-67" gives "+998901234567". Accepts 9 to 15 digits (Uzbek and international numbers), else null. */
export function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  if (!/^[+\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 15) return null;
  return `+${digits}`;
}

/**
 * `isCategory` tells whether a slug is a known help direction (the list lives in the database).
 * Any invalid field gives null: the form is small, so one generic error is enough.
 */
export function parseRequestInput(body: Record<string, unknown> | null, isCategory: (slug: string) => boolean): RequestInput | null {
  if (!body) return null;
  if (!isUuid(body.specialistId)) return null;
  const contactName = line(body.contactName, 1, 80);
  const contactPhone = normalizePhone(body.contactPhone);
  const helpDirection = typeof body.helpDirection === "string" && SLUG_RE.test(body.helpDirection) && isCategory(body.helpDirection) ? body.helpDirection : null;
  const fmt = body.preferredFormat;
  const preferredFormat = fmt === "online" || fmt === "offline" || fmt === "any" ? fmt : null;
  const contactTime = body.contactTime === undefined || body.contactTime === "" ? "" : line(body.contactTime, 0, CONTACT_TIME_MAX);
  const comment = freeText(body.comment, COMMENT_MAX);
  const childId = body.childId === undefined || body.childId === null || body.childId === "" ? null : isUuid(body.childId) ? body.childId.toLowerCase() : undefined;
  if (!contactName || !contactPhone || !helpDirection || !preferredFormat || contactTime === null || comment === null || childId === undefined) return null;
  return { specialistId: body.specialistId.toLowerCase(), contactName, contactPhone, helpDirection, preferredFormat, contactTime, comment, childId };
}
