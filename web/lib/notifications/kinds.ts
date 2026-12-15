// Pure rules of notifications (no imports, unit-tested with node --test).

export const NOTIFICATION_KINDS = ["request_new", "request_status", "request_message", "verification_decision", "organization_decision",
  "lesson_booked", "lesson_cancelled", "diary_entry", "complaint_decision", "document_decision"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const NOTIFICATIONS_PAGE_SIZE = 20;
export const EMAIL_LOCALES = ["ru", "uz", "uz-cyrl", "kaa", "ky", "kk", "en"] as const;
export type EmailLocale = (typeof EMAIL_LOCALES)[number];

/** A notification to create: who gets it, what happened, about which object, the new status (a code, never text). */
export type Notice = { userId: string; kind: NotificationKind; entityId: string | null; status: string | null };

/** Where a notification leads: the page where the recipient sees the details they are allowed to see. */
export function notificationPath(kind: NotificationKind, lang: string, entityId: string | null = null): string {
  if (kind === "verification_decision" || kind === "document_decision") return `/${lang}/verification`;
  if (kind === "request_message" && entityId && /^[0-9a-f-]{36}$/i.test(entityId)) return `/${lang}/requests/${entityId}#chat`;
  if (kind === "organization_decision") return `/${lang}/organization`;
  if (kind === "complaint_decision") return `/${lang}/complaints`;
  if ((kind === "lesson_booked" || kind === "lesson_cancelled") && entityId && /^[0-9a-f-]{36}$/i.test(entityId)) return `/${lang}/lessons/${entityId}`;
  if (kind === "diary_entry" && entityId && /^[0-9a-f-]{36}$/i.test(entityId)) return `/${lang}/diary/${entityId}`;
  return `/${lang}/requests`;
}

/**
 * Who hears about a request status change: the other side. The parent hears about the specialist's actions and the
 * specialist about the parent's (cancellation). Nobody is notified of their own action.
 */
export function requestStatusRecipient(actor: "parent" | "specialist", parentUserId: string, specialistUserId: string | null): string | null {
  return actor === "specialist" ? parentUserId : specialistUserId;
}

export function isEmailLocale(value: unknown): value is EmailLocale {
  return typeof value === "string" && (EMAIL_LOCALES as readonly string[]).includes(value);
}

/** Ids for "mark as read": a list of up to 100 UUIDs, or null for invalid input. */
export function parseIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) return null;
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return value.every((v) => typeof v === "string" && re.test(v)) ? [...new Set(value as string[])] : null;
}
