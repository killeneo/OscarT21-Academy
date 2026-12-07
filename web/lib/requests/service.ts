import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { hasProfessionalRoleSql } from "@/lib/auth/role-sql";
import { requestStatusRecipient, type Notice } from "@/lib/notifications/kinds";
import { notify } from "@/lib/notifications/service";
import { endSeriesOfRequest } from "@/lib/lessons/service";
import { isUuid } from "./validate";
import { nextStatus, type Actor, type RequestAction, type RequestStatus } from "./state";
import type { RequestInput } from "./validate";

export type ServiceError = "not_found" | "forbidden" | "unavailable" | "duplicate_request" | "invalid_transition" | "invalid_child";
export type Result<T> = { ok: true; value: T } | { ok: false; error: ServiceError };

export type RequestRow = {
  id: string;
  status: RequestStatus;
  createdAt: Date;
  updatedAt: Date;
  helpDirection: string;
  preferredFormat: "online" | "offline" | "any";
  contactTime: string;
  comment: string;
  declineReason: string;
  /** The other side: the specialist for a parent, the parent for a specialist. */
  counterpartName: string;
  specialistId: string;
  /** Phone and name of the parent. Only ever filled for the addressed specialist. */
  contactName: string | null;
  contactPhone: string | null;
  /**
   * For the specialist only: whether the request came from an individual (help for themself) rather than a parent
   * (help for a child), ADR 0011. A neutral label only; nothing about the person's needs. Null for the sender's view.
   */
  forSelf: boolean | null;
  /** Name or nickname of the child whose card was passed with the request ("" when unnamed); null when none was passed. */
  childLabel: string | null;
};

type Tx<T> = (client: PoolClient) => Promise<T>;

export async function transaction<T>(fn: Tx<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function categorySlugs(): Promise<Set<string>> {
  // Only active categories can be chosen for a new request.
  const { rows } = await db().query<{ slug: string }>("SELECT slug FROM specialist_categories WHERE is_active");
  return new Set(rows.map((r) => r.slug));
}

/**
 * Creates a request from a client (ADR 0013: `client` or `parent`; `forSelf` says whom it is for). Only clients may send one, only to a published profile that has an active owner
 * (demo profiles have none and cannot answer). "Unavailable" covers every other case so hidden profiles are not
 * revealed. One open request per parent and specialist is enforced by a unique index.
 */
export async function createRequest(parentUserId: string, input: RequestInput, forSelf: boolean): Promise<Result<{ id: string; notices: Notice[] }>> {
  return transaction(async (client) => {
    const { rows: profiles } = await client.query<{ id: string; user_id: string }>(
      `SELECT p.id, p.user_id FROM specialist_profiles p JOIN users u ON u.id = p.user_id
        WHERE p.id = $1::uuid AND p.is_published AND u.status = 'active' AND ${hasProfessionalRoleSql("u.id")} AND p.user_id <> $2::uuid`,
      [input.specialistId, parentUserId],
    );
    if (!profiles[0]) return { ok: false as const, error: "unavailable" as const };
    // A child's card goes only with a request for a child, and only the sender's own child (anyone else's id is refused
    // the same way as an unknown one).
    if (input.childId) {
      const own = forSelf ? { rows: [] } : await client.query("SELECT 1 FROM child_profiles WHERE id = $1::uuid AND parent_user_id = $2", [input.childId, parentUserId]);
      if (own.rows.length === 0) return { ok: false as const, error: "invalid_child" as const };
    }
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO service_requests
         (parent_user_id, specialist_profile_id, status, contact_name, contact_phone, help_direction, preferred_format, contact_time, comment, for_self,
          child_id, child_shared_at)
       VALUES ($1, $2, 'sent', $3, $4, $5, $6, $7, $8, $9, $10::uuid, CASE WHEN $10::uuid IS NULL THEN NULL ELSE now() END)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [parentUserId, input.specialistId, input.contactName, input.contactPhone, input.helpDirection, input.preferredFormat, input.contactTime, input.comment, forSelf, input.childId],
    );
    const id = inserted.rows[0]?.id;
    if (!id) return { ok: false as const, error: "duplicate_request" as const };
    await client.query("INSERT INTO service_request_events (request_id, actor_user_id, from_status, to_status) VALUES ($1, $2, NULL, 'sent')", [id, parentUserId]);
    // TZ 4, step 6: the specialist is notified of the new request.
    const notice = await notify(client, { userId: profiles[0].user_id, kind: "request_new", entityId: id, status: "sent" });
    return { ok: true as const, value: { id, notices: [notice] } };
  });
}

/**
 * Applies a status action. The actor is derived from ownership, never from the request body: the parent who owns the
 * request, or the owner of the addressed specialist profile. Anyone else gets "not_found" (no existence leak).
 */
export async function applyAction(
  userId: string,
  requestId: string,
  action: RequestAction,
  reason: string,
): Promise<Result<{ status: RequestStatus; notices: Notice[] }>> {
  if (!isUuid(requestId)) return { ok: false, error: "not_found" };
  return transaction(async (client) => {
    const { rows } = await client.query<{ status: RequestStatus; parent_user_id: string; specialist_user_id: string | null }>(
      `SELECT r.status, r.parent_user_id, p.user_id AS specialist_user_id
         FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
        WHERE r.id = $1::uuid FOR UPDATE OF r`,
      [requestId],
    );
    const r = rows[0];
    if (!r) return { ok: false as const, error: "not_found" as const };
    const actor: Actor | null = r.parent_user_id === userId ? "parent" : r.specialist_user_id === userId ? "specialist" : null;
    if (!actor) return { ok: false as const, error: "not_found" as const };
    const to = nextStatus(action, actor, r.status);
    if (!to) return { ok: false as const, error: "invalid_transition" as const };
    await client.query(
      "UPDATE service_requests SET status = $2::request_status, decline_reason = CASE WHEN $2::request_status = 'declined' THEN $3 ELSE decline_reason END, updated_at = now() WHERE id = $1",
      [requestId, to, reason],
    );
    await client.query("INSERT INTO service_request_events (request_id, actor_user_id, from_status, to_status) VALUES ($1, $2, $3, $4)", [requestId, userId, r.status, to]);
    // A cancelled or completed request ends its regular lessons and frees the booked time.
    if (to === "cancelled" || to === "completed") await endSeriesOfRequest(client, requestId, userId);
    // TZ 4, step 9: the other side hears about the change (never the actor about their own action).
    const recipient = requestStatusRecipient(actor, r.parent_user_id, r.specialist_user_id);
    const notices = recipient ? [await notify(client, { userId: recipient, kind: "request_status", entityId: requestId, status: to })] : [];
    return { ok: true as const, value: { status: to, notices } };
  });
}

const LIMIT = 100;

/** The parent's own requests. The specialist's contact data is never selected. */
export async function listForParent(userId: string): Promise<RequestRow[]> {
  const { rows } = await db().query(
    `SELECT r.id, r.status, r.created_at, r.updated_at, r.help_direction, r.preferred_format, r.contact_time, r.comment,
            r.decline_reason, p.display_name AS counterpart_name, p.id AS specialist_id
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
      WHERE r.parent_user_id = $1 ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
    [userId],
  );
  return rows.map((r) => toRow(r, false));
}

/** Requests addressed to the specialist's own profile, with the contact data the parent entered in the form. */
export async function listForSpecialist(userId: string): Promise<RequestRow[]> {
  const { rows } = await db().query(
    `SELECT r.id, r.status, r.created_at, r.updated_at, r.help_direction, r.preferred_format, r.contact_time, r.comment,
            r.decline_reason, r.contact_name, r.contact_phone, r.contact_name AS counterpart_name, p.id AS specialist_id,
            r.for_self
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
      WHERE p.user_id = $1 ORDER BY r.created_at DESC LIMIT ${LIMIT}`,
    [userId],
  );
  return rows.map((r) => toRow(r, true));
}

/**
 * One request, for either side: the parent who sent it or the owner of the addressed profile. Anyone else gets null
 * (the page answers 404, as for an unknown id). The parent's phone is filled only for the specialist.
 */
export async function getRequestForUser(userId: string, requestId: string): Promise<(RequestRow & { side: Actor; sentForSelf: boolean }) | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await db().query(
    `SELECT r.id, r.status, r.created_at, r.updated_at, r.help_direction, r.preferred_format, r.contact_time, r.comment,
            r.decline_reason, r.contact_name, r.contact_phone, p.id AS specialist_id,
            CASE WHEN p.user_id = $1 THEN r.contact_name ELSE p.display_name END AS counterpart_name,
            (p.user_id = $1) AS for_specialist, r.for_self, k.label AS child_label
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
       LEFT JOIN child_profiles k ON k.id = r.child_id
      WHERE r.id = $2::uuid AND (r.parent_user_id = $1 OR p.user_id = $1)`,
    [userId, requestId],
  );
  const r = rows[0];
  if (!r) return null;
  return { ...toRow(r, r.for_specialist), side: r.for_specialist ? "specialist" : "parent", sentForSelf: r.for_self === true };
}

/** The parent's currently open request to this specialist, if any (used to replace the form with a status). */
export async function openRequestId(parentUserId: string, specialistId: string): Promise<string | null> {
  if (!isUuid(specialistId)) return null;
  const { rows } = await db().query<{ id: string }>(
    "SELECT id FROM service_requests WHERE parent_user_id = $1 AND specialist_profile_id = $2::uuid AND status IN ('sent', 'in_review', 'accepted') LIMIT 1",
    [parentUserId, specialistId],
  );
  return rows[0]?.id ?? null;
}

/** Whether a profile can receive requests (published, with an active specialist owner). Demo profiles cannot. */
export async function canReceiveRequests(specialistId: string): Promise<boolean> {
  if (!isUuid(specialistId)) return false;
  const { rows } = await db().query(
    `SELECT 1 FROM specialist_profiles p JOIN users u ON u.id = p.user_id
      WHERE p.id = $1::uuid AND p.is_published AND u.status = 'active' AND ${hasProfessionalRoleSql("u.id")}`,
    [specialistId],
  );
  return rows.length === 1;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toRow(r: any, forSpecialist: boolean): RequestRow {
  return {
    id: r.id,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    helpDirection: r.help_direction,
    preferredFormat: r.preferred_format,
    contactTime: r.contact_time,
    comment: r.comment,
    declineReason: r.decline_reason,
    counterpartName: r.counterpart_name,
    specialistId: r.specialist_id,
    contactName: forSpecialist ? r.contact_name : null,
    contactPhone: forSpecialist ? r.contact_phone : null,
    forSelf: forSpecialist ? r.for_self === true : null,
    childLabel: typeof r.child_label === "string" ? r.child_label : null,
  };
}

/** While a request is declined or cancelled, the specialist no longer sees the child's card or the parent's contacts. */
const SHARED_SQL = "r.status NOT IN ('declined', 'cancelled')";

export type SharedChildCard = {
  label: string; birthYear: number; city: string | null; interests: string; education: string; needs: string[]; needsOther: string;
};

/**
 * The card of the child the parent passed with this request, read live from the child's record: for the addressed
 * specialist only, and only while the request is not declined or cancelled. Anyone else gets null.
 */
export async function sharedChildCard(viewerId: string, requestId: string): Promise<SharedChildCard | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await db().query<SharedChildCard>(
    `SELECT k.label, k.birth_year AS "birthYear", k.city, k.interests, k.education, k.needs, k.needs_other AS "needsOther"
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
       JOIN child_profiles k ON k.id = r.child_id AND k.parent_user_id = r.parent_user_id
      WHERE r.id = $1::uuid AND p.user_id = $2 AND ${SHARED_SQL}`,
    [requestId, viewerId],
  );
  return rows[0] ?? null;
}

export type SharedParentContacts = { relation: string; phone: string | null; email: string | null };

/**
 * The sender's parent questionnaire as the addressed specialist may see it: the relation to the child and only the
 * contacts the parent switched on. Same audience and statuses as the child's card; null for everyone else.
 */
export async function sharedParentContacts(viewerId: string, requestId: string): Promise<SharedParentContacts | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await db().query<SharedParentContacts>(
    `SELECT pp.relation,
            CASE WHEN pp.show_contact_phone THEN pp.contact_phone END AS phone,
            CASE WHEN pp.show_contact_email THEN pp.contact_email END AS email
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
       JOIN parent_profiles pp ON pp.user_id = r.parent_user_id
      WHERE r.id = $1::uuid AND p.user_id = $2 AND NOT r.for_self AND ${SHARED_SQL}`,
    [requestId, viewerId],
  );
  return rows[0] ?? null;
}
