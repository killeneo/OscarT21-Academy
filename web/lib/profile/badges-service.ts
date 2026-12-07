// Profile badges (ADR 0012): database work. Server-only. Owners are always taken from the session by the route; every
// read for someone else checks show_in_profile and the relation (public specialist profile, or the viewer is the
// specialist of the owner's request). Contents are never logged.
import { db } from "@/lib/auth/db";
import { EMPTY_BADGES, isEmpty, knownBadgeRoles, needsConsent, type Badges, type BadgesInput } from "./badges";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export type OwnBadges = Badges & { consentAt: Date | null };

const COLS = `features, communication, roles, conditions, show_in_profile AS "showInProfile"`;
type Row = Badges & { consentAt?: Date | null };
const toBadges = (r: Row): Badges => ({
  features: r.features, communication: r.communication, roles: knownBadgeRoles(r.roles), conditions: r.conditions ?? "", showInProfile: r.showInProfile,
});
/** A pool or a client inside a transaction. */
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown> };

/** The session user's own badges (individual or specialist). */
export async function getOwnBadges(userId: string): Promise<OwnBadges> {
  const { rows } = await db().query<Row>(`SELECT ${COLS}, consent_at AS "consentAt" FROM profile_badges WHERE user_id = $1 AND child_id IS NULL`, [userId]);
  return rows[0] ? { ...toBadges(rows[0]), consentAt: rows[0].consentAt ?? null } : { ...EMPTY_BADGES, consentAt: null };
}

/**
 * Replaces the session user's own badges (already checked by `parseBadges`). Nothing ticked deletes the row, consent
 * included. Consent is kept (with its version and time) only while there are badges that need it.
 */
export async function setOwnBadges(userId: string, b: BadgesInput, consentVersion: string, q: Queryable = db()): Promise<void> {
  if (isEmpty(b)) {
    await clearOwnBadges(userId, q);
    return;
  }
  const version = needsConsent(b) ? consentVersion : null;
  await q.query(
    `INSERT INTO profile_badges (user_id, features, communication, roles, conditions, show_in_profile, consent_version, consent_at)
     VALUES ($1, $2, $3, $4, $7, $5, $6, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END)
     ON CONFLICT (user_id) WHERE child_id IS NULL DO UPDATE SET features = $2, communication = $3, roles = $4, conditions = $7,
       show_in_profile = $5, consent_version = $6, consent_at = CASE WHEN $6::text IS NULL THEN NULL ELSE now() END, updated_at = now()`,
    [userId, b.features, b.communication, b.roles, b.showInProfile, version, b.conditions],
  );
}

export async function clearOwnBadges(userId: string, q: Queryable = db()): Promise<void> {
  await q.query("DELETE FROM profile_badges WHERE user_id = $1 AND child_id IS NULL", [userId]);
}

/** Badges of all the parent's own children, by child id (children without badges are absent). */
export async function listChildBadges(parentId: string): Promise<Record<string, OwnBadges>> {
  const { rows } = await db().query<Row & { childId: string }>(
    `SELECT b.child_id AS "childId", ${COLS}, b.consent_at AS "consentAt"
       FROM profile_badges b JOIN child_profiles c ON c.id = b.child_id AND c.parent_user_id = b.user_id
      WHERE b.user_id = $1`,
    [parentId],
  );
  return Object.fromEntries(rows.map((r) => [r.childId, { ...toBadges(r), consentAt: r.consentAt ?? null }]));
}

/**
 * Replaces the badges of one of the parent's own children; false when the child is not theirs (the route answers 404).
 * A child has no professional roles (`parseBadges(..., { forChild: true })`).
 */
export async function setChildBadges(parentId: string, childId: string, b: BadgesInput, consentVersion: string): Promise<boolean> {
  if (!isUuid(childId)) return false;
  const own = await db().query("SELECT 1 FROM child_profiles WHERE id = $1 AND parent_user_id = $2", [childId, parentId]);
  if (!own.rowCount) return false;
  if (isEmpty(b)) {
    await db().query("DELETE FROM profile_badges WHERE child_id = $1 AND user_id = $2", [childId, parentId]);
    return true;
  }
  await db().query(
    `INSERT INTO profile_badges (user_id, child_id, features, communication, roles, show_in_profile, consent_version, consent_at)
     VALUES ($1, $2, $3, $4, '{}', $5, $6, now())
     ON CONFLICT (child_id) WHERE child_id IS NOT NULL DO UPDATE SET features = $3, communication = $4, show_in_profile = $5,
       consent_version = $6, consent_at = now(), updated_at = now()`,
    [parentId, childId, b.features, b.communication, b.showInProfile, consentVersion],
  );
  return true;
}

/** Badges a specialist chose to show on their catalog profile; null when hidden or none. */
export async function profileBadges(specialistProfileId: string): Promise<Badges | null> {
  if (!isUuid(specialistProfileId)) return null;
  const { rows } = await db().query<Row>(
    `SELECT b.features, b.communication, b.roles, b.conditions, b.show_in_profile AS "showInProfile"
       FROM profile_badges b JOIN specialist_profiles p ON p.user_id = b.user_id
      WHERE p.id = $1 AND b.child_id IS NULL AND b.show_in_profile`,
    [specialistProfileId],
  );
  return rows[0] ? toBadges(rows[0]) : null;
}

export type RequestBadges = { self: Badges | null; children: { label: string; badges: Badges }[] };

/**
 * What the specialist of a request may see: the sender's own badges (a request for themself) and the badges of the children
 * booked in this request's lessons (a parent) — only those their owner chose to show. Empty for anyone but the
 * request's specialist.
 */
export async function requestBadges(viewerId: string, requestId: string): Promise<RequestBadges> {
  const none: RequestBadges = { self: null, children: [] };
  if (!isUuid(requestId)) return none;
  const own = await db().query<{ client: string; forSelf: boolean }>(
    `SELECT r.parent_user_id AS client, r.for_self AS "forSelf" FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
      WHERE r.id = $1 AND p.user_id = $2`,
    [requestId, viewerId],
  );
  const client = own.rows[0]?.client;
  if (!client) return none;
  // The sender's own badges only on a request they sent for themself (ADR 0013: stored, not derived from a role).
  const self = own.rows[0].forSelf
    ? await db().query<Row>(
        `SELECT b.features, b.communication, b.roles, b.conditions, b.show_in_profile AS "showInProfile"
           FROM profile_badges b
          WHERE b.user_id = $1 AND b.child_id IS NULL AND b.show_in_profile`,
        [client],
      )
    : { rows: [] as Row[] };
  const kids = await db().query<Row & { label: string }>(
    `SELECT DISTINCT ON (c.id) c.label, b.features, b.communication, b.roles, b.show_in_profile AS "showInProfile"
       FROM child_profiles c JOIN profile_badges b ON b.child_id = c.id AND b.user_id = $2
      WHERE c.parent_user_id = $2 AND b.show_in_profile
        AND (c.id IN (SELECT s.child_id FROM lesson_series s WHERE s.request_id = $1)
             OR c.id IN (SELECT r.child_id FROM service_requests r WHERE r.id = $1 AND r.status NOT IN ('declined', 'cancelled')))
      ORDER BY c.id`,
    [requestId, client],
  );
  return { self: self.rows[0] ? toBadges(self.rows[0]) : null, children: kids.rows.map((k) => ({ label: k.label, badges: toBadges(k) })) };
}
