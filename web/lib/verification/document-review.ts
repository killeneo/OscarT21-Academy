// Pure rules of document tickets (no imports, unit-tested with node --test). ADR 0015.
//
// Every uploaded qualification document is a ticket for moderators:
//   pending  → approved            (approve; no reason)
//   pending  → rejected            (reject; reason required, the owner sees it)
//   approved → rejected            (revoke; reason required)
// A rejected document stays rejected: the owner uploads a corrected file, which is a new ticket.

export const DOCUMENT_REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type DocumentReviewStatus = (typeof DOCUMENT_REVIEW_STATUSES)[number];

export type DocumentReviewAction = "approve" | "reject" | "revoke";

const TRANSITIONS: Record<DocumentReviewAction, { from: DocumentReviewStatus; to: DocumentReviewStatus; reason: boolean }> = {
  approve: { from: "pending", to: "approved", reason: false },
  reject: { from: "pending", to: "rejected", reason: true },
  revoke: { from: "approved", to: "rejected", reason: true },
};

export const DOCUMENT_REASON_MAX = 1000;

export function isDocumentReviewStatus(value: unknown): value is DocumentReviewStatus {
  return typeof value === "string" && (DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(value);
}

export function isDocumentReviewAction(value: unknown): value is DocumentReviewAction {
  return typeof value === "string" && Object.hasOwn(TRANSITIONS, value);
}

export function documentReasonRequired(action: DocumentReviewAction): boolean {
  return TRANSITIONS[action].reason;
}

/** The status a decision leads to, or null when the current status does not allow it. */
export function documentReviewTarget(action: DocumentReviewAction, current: string): DocumentReviewStatus | null {
  const t = TRANSITIONS[action];
  return t.from === current ? t.to : null;
}

/** Decisions a moderator may be offered for a document in `current` (drives which buttons the ticket shows). */
export function documentReviewActions(current: string): DocumentReviewAction[] {
  return (Object.keys(TRANSITIONS) as DocumentReviewAction[]).filter((a) => documentReviewTarget(a, current) !== null);
}

/** A reason as stored: trimmed; null when it is required but empty or too long. */
export function cleanReason(action: DocumentReviewAction, raw: unknown): string | null {
  const reason = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  if (reason.length > DOCUMENT_REASON_MAX) return null;
  if (documentReasonRequired(action) && reason === "") return null;
  return documentReasonRequired(action) ? reason : "";
}

/**
 * Whether the owner may delete a document. Pending and rejected ones always (they were never shown); an approved one
 * only while the profile itself may be edited, so a confirmed profile does not silently lose its verified documents.
 */
export function ownerMayDelete(review: DocumentReviewStatus, profileEditable: boolean): boolean {
  return review !== "approved" || profileEditable;
}

/** Uploads are open in every profile status except `blocked`; each upload is a new ticket. */
export function ownerMayUpload(profileStatus: string | null | undefined): boolean {
  return profileStatus !== "blocked";
}

/** The title shown on the public profile: the display name without its extension. */
export function documentTitle(fileName: string): string {
  return fileName.replace(/\.[a-z0-9]{1,5}$/i, "").trim() || fileName;
}
