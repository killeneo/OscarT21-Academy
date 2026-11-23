// Pure rules of the request workflow (no imports, unit-tested with node --test).

export const REQUEST_STATUSES = [
  "new", "sent", "in_review", "accepted", "awaiting_payment", "paid", "declined", "cancelled", "completed", "refund",
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type RequestAction = "review" | "accept" | "decline" | "cancel" | "complete";
export type Actor = "parent" | "specialist";

/**
 * Release 1 state machine (payment statuses exist in the enum but are not reachable yet):
 *   sent → in_review → accepted → completed
 *   sent / in_review → declined (specialist only)
 *   sent / in_review / accepted → cancelled (parent, or the specialist for an accepted request)
 * Terminal: declined, cancelled, completed.
 */
const TRANSITIONS: Record<RequestAction, { from: RequestStatus[]; to: RequestStatus; by: Actor[] }> = {
  review: { from: ["sent"], to: "in_review", by: ["specialist"] },
  accept: { from: ["sent", "in_review"], to: "accepted", by: ["specialist"] },
  decline: { from: ["sent", "in_review"], to: "declined", by: ["specialist"] },
  cancel: { from: ["sent", "in_review", "accepted"], to: "cancelled", by: ["parent", "specialist"] },
  complete: { from: ["accepted"], to: "completed", by: ["specialist"] },
};

export const OPEN_STATUSES: RequestStatus[] = ["sent", "in_review", "accepted"];

export function isAction(value: unknown): value is RequestAction {
  return typeof value === "string" && Object.hasOwn(TRANSITIONS, value);
}

/** The status an action leads to, or null when the actor may not do it or the current status does not allow it. */
export function nextStatus(action: RequestAction, actor: Actor, current: RequestStatus): RequestStatus | null {
  const t = TRANSITIONS[action];
  return t.by.includes(actor) && t.from.includes(current) ? t.to : null;
}

/** Actions an actor may be offered for a request in `current` (drives which buttons the UI shows). */
export function availableActions(actor: Actor, current: RequestStatus): RequestAction[] {
  return (Object.keys(TRANSITIONS) as RequestAction[]).filter((a) => nextStatus(a, actor, current) !== null);
}
