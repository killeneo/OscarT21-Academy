// Pure rules of the qualification check workflow (no imports, unit-tested with node --test).

export const VERIFICATION_STATUSES = [
  "draft", "submitted", "auto_check", "awaiting_moderation", "needs_documents", "confirmed", "rejected", "blocked",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** Statuses in which the specialist may change the questionnaire basis and the documents, and send them for review. */
export const EDITABLE: readonly VerificationStatus[] = ["draft", "needs_documents"];

export function isEditable(status: string | null | undefined): boolean {
  return status === undefined || status === null || (EDITABLE as readonly string[]).includes(status);
}

export type ModerationAction = "approve" | "request_documents" | "reject" | "block";

/**
 * Moderator decisions (TZ 6, stage 4). The automated check never reaches `confirmed`: only `approve` does.
 *   awaiting_moderation → confirmed | needs_documents | rejected | blocked
 *   confirmed → needs_documents (re-check) | blocked
 * Every decision except approval needs a reason, which the specialist sees.
 */
const MODERATION: Record<ModerationAction, { from: VerificationStatus[]; to: VerificationStatus; reason: boolean }> = {
  approve: { from: ["awaiting_moderation"], to: "confirmed", reason: false },
  request_documents: { from: ["awaiting_moderation", "confirmed"], to: "needs_documents", reason: true },
  reject: { from: ["awaiting_moderation"], to: "rejected", reason: true },
  block: { from: ["awaiting_moderation", "confirmed"], to: "blocked", reason: true },
};

export function isModerationAction(value: unknown): value is ModerationAction {
  return typeof value === "string" && Object.hasOwn(MODERATION, value);
}

export function reasonRequired(action: ModerationAction): boolean {
  return MODERATION[action].reason;
}

/** The status a moderator decision leads to, or null when the current status does not allow it. */
export function moderationTarget(action: ModerationAction, current: string): VerificationStatus | null {
  const t = MODERATION[action];
  return (t.from as string[]).includes(current) ? t.to : null;
}

/** Decisions a moderator may be offered for a profile in `current` (drives which buttons the UI shows). */
export function moderationActions(current: string): ModerationAction[] {
  return (Object.keys(MODERATION) as ModerationAction[]).filter((a) => moderationTarget(a, current) !== null);
}

/** Only a confirmed profile is public; every other status hides it. */
export function isPublishedStatus(status: VerificationStatus): boolean {
  return status === "confirmed";
}
