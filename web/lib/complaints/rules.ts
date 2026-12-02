// Pure rules of complaints (no imports, unit-tested with node --test). ADR 0009.

export const COMPLAINT_REASONS = ["spam", "fraud", "abuse", "inappropriate", "fake_profile", "safety", "other"] as const;
export type ComplaintReason = (typeof COMPLAINT_REASONS)[number];
export const COMPLAINT_STATUSES = ["new", "in_review", "resolved", "rejected"] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];
export const COMPLAINT_TARGETS = ["specialist_profile", "request_user", "request_message"] as const;
export type ComplaintTarget = (typeof COMPLAINT_TARGETS)[number];

/** Complaints one account may file in 24 hours (on top of the per-hour request rate limit). */
export const COMPLAINTS_PER_DAY = 5;
export const COMPLAINT_BODY_MAX = 1000;
export const DECISION_REASON_MIN = 5;
export const DECISION_REASON_MAX = 1000;
export const COMPLAINTS_PAGE_SIZE = 25;

/**
 * The state machine: a new complaint is taken into review or decided at once; one in review is decided; decisions
 * are final (a wrong decision is corrected by a new complaint, so the history never changes).
 */
const TRANSITIONS: Record<ComplaintStatus, readonly ComplaintStatus[]> = {
  new: ["in_review", "resolved", "rejected"],
  in_review: ["resolved", "rejected"],
  resolved: [],
  rejected: [],
};

export function canTransition(from: string, to: string): boolean {
  return isStatus(from) && isStatus(to) && TRANSITIONS[from].includes(to);
}

/** Statuses a complaint can move to from `from` (for the decision form). */
export function nextStatuses(from: ComplaintStatus): readonly ComplaintStatus[] {
  return TRANSITIONS[from];
}

/** A decision (resolved / rejected) needs a reason; taking a complaint into review does not. */
export function needsReason(to: ComplaintStatus): boolean {
  return to === "resolved" || to === "rejected";
}

export function isClosed(status: ComplaintStatus): boolean {
  return status === "resolved" || status === "rejected";
}

export function isStatus(v: unknown): v is ComplaintStatus {
  return typeof v === "string" && (COMPLAINT_STATUSES as readonly string[]).includes(v);
}
export function isReason(v: unknown): v is ComplaintReason {
  return typeof v === "string" && (COMPLAINT_REASONS as readonly string[]).includes(v);
}
export function isTarget(v: unknown): v is ComplaintTarget {
  return typeof v === "string" && (COMPLAINT_TARGETS as readonly string[]).includes(v);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): string | null => (typeof v === "string" && UUID_RE.test(v) ? v.toLowerCase() : null);

/** Free text: line breaks kept (one empty line at most), control characters refused, at most `max` characters. */
export function parseText(value: unknown, max: number): string | null {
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
  return [...v].length <= max ? v : null;
}

export type NewComplaint = {
  target: ComplaintTarget;
  /** The specialist profile (specialist_profile) or the request (request_user, request_message). */
  targetId: string;
  messageId: string | null;
  reason: ComplaintReason;
  body: string;
};

/**
 * A complaint from the API: target kind, its id, the message id for a message complaint, a reason from the list and
 * an optional text (required, at least 10 characters, when the reason is "other").
 */
export function parseNewComplaint(input: unknown): NewComplaint | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const b = input as Record<string, unknown>;
  if (!isTarget(b.target) || !isReason(b.reason)) return null;
  const targetId = uuid(b.targetId);
  if (!targetId) return null;
  let messageId: string | null = null;
  if (b.target === "request_message") {
    messageId = uuid(b.messageId);
    if (!messageId) return null;
  } else if (b.messageId !== undefined && b.messageId !== null) return null;
  const body = parseText(b.body, COMPLAINT_BODY_MAX);
  if (body === null) return null;
  if (b.reason === "other" && [...body].length < 10) return null;
  return { target: b.target, targetId, messageId, reason: b.reason, body };
}

export type Decision = { to: ComplaintStatus; reason: string };

/** A staff decision: the new status and, for resolved / rejected, a reason of 5 to 1000 characters. */
export function parseDecision(input: unknown): Decision | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const b = input as Record<string, unknown>;
  if (!isStatus(b.to) || b.to === "new") return null;
  const reason = parseText(b.reason, DECISION_REASON_MAX);
  if (reason === null) return null;
  if (needsReason(b.to) && [...reason].length < DECISION_REASON_MIN) return null;
  return { to: b.to, reason };
}

export type ComplaintFilters = { status: ComplaintStatus | null; target: ComplaintTarget | null; page: number };

type Query = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** List filters from the query string; unknown values are ignored ("open" = new + in review is the default view). */
export function parseComplaintFilters(q: Query): ComplaintFilters & { open: boolean } {
  const s = first(q.status);
  const t = first(q.type);
  const p = Number(first(q.page));
  return {
    status: isStatus(s) ? s : null,
    open: s === undefined || s === "" || s === "open",
    target: isTarget(t) ? t : null,
    page: Number.isInteger(p) && p >= 1 && p <= 1000 ? p : 1,
  };
}
