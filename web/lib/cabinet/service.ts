// MVP cabinets: database work. Server-only. Every function takes the session user's id from the route and touches only
// that user's rows (or public, approved rows).
import { isStaff, type RoleHolder } from "@/lib/auth/roles";
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import type { Notice } from "@/lib/notifications/kinds";
import { notify } from "@/lib/notifications/service";
import { everyWordMatches, relevance } from "@/lib/search/sql";
import {
  MAX_CHILDREN, MAX_SERVICES, orgModerationTarget, orgReasonRequired, statusAfterEdit,
  canEditOrganization, canSubmitOrganization,
  type ChildInput, type OrgAction, type OrganizationInput, type OrgStatus, type ServiceInput,
} from "./validate";
import { storedAvailability, type Availability } from "./availability";

export type CabinetError = "not_found" | "forbidden" | "limit" | "invalid_transition" | "reason_required";
export type Result<T> = { ok: true; value: T } | { ok: false; error: CabinetError };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const v = await fn(client);
    await client.query("COMMIT");
    return v;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ---------- Specialist services ----------

export type ServiceRow = ServiceInput & { id: string };
const SERVICE_COLS = `id, title, description, format, price, duration_minutes AS "durationMinutes"`;

export async function listServices(profileId: string): Promise<ServiceRow[]> {
  const { rows } = await db().query<ServiceRow>(`SELECT ${SERVICE_COLS} FROM specialist_services WHERE specialist_profile_id = $1 ORDER BY created_at, id`, [profileId]);
  return rows;
}

/** Adds a service to the session user's own specialist profile (at most MAX_SERVICES). */
export async function createService(userId: string, input: ServiceInput): Promise<Result<{ id: string }>> {
  return tx(async (c) => {
    const p = await c.query<{ id: string; status: string }>("SELECT id, verification_status AS status FROM specialist_profiles WHERE user_id = $1 FOR UPDATE", [userId]);
    if (!p.rows[0]) return { ok: false, error: "not_found" };
    if (p.rows[0].status === "blocked") return { ok: false, error: "forbidden" };
    const n = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM specialist_services WHERE specialist_profile_id = $1", [p.rows[0].id]);
    if (n.rows[0].n >= MAX_SERVICES) return { ok: false, error: "limit" };
    const r = await c.query<{ id: string }>(
      "INSERT INTO specialist_services (specialist_profile_id, title, description, format, price, duration_minutes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
      [p.rows[0].id, input.title, input.description, input.format, input.price, input.durationMinutes],
    );
    return { ok: true, value: { id: r.rows[0].id } };
  });
}

export async function updateService(userId: string, id: string, input: ServiceInput): Promise<Result<null>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const r = await db().query(
    `UPDATE specialist_services s SET title = $3, description = $4, format = $5, price = $6, duration_minutes = $7, updated_at = now()
       FROM specialist_profiles p
      WHERE s.id = $1 AND p.id = s.specialist_profile_id AND p.user_id = $2 AND p.verification_status <> 'blocked'`,
    [id, userId, input.title, input.description, input.format, input.price, input.durationMinutes],
  );
  return r.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

export async function deleteService(userId: string, id: string): Promise<Result<null>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const r = await db().query(
    "DELETE FROM specialist_services s USING specialist_profiles p WHERE s.id = $1 AND p.id = s.specialist_profile_id AND p.user_id = $2",
    [id, userId],
  );
  return r.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

// ---------- Parent: favourites and viewing history ----------

/** Only a profile the user could open (published, owner active) can be added; removing always works. */
export async function setFavorite(userId: string, profileId: string, favorite: boolean): Promise<Result<null>> {
  if (!isUuid(profileId)) return { ok: false, error: "not_found" };
  if (!favorite) {
    await db().query("DELETE FROM favorite_specialists WHERE user_id = $1 AND specialist_profile_id = $2", [userId, profileId]);
    return { ok: true, value: null };
  }
  const r = await db().query(
    `INSERT INTO favorite_specialists (user_id, specialist_profile_id)
     SELECT $1, p.id FROM specialist_profiles p
      WHERE p.id = $2 AND p.is_published AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = p.user_id AND ou.status <> 'active')
     ON CONFLICT DO NOTHING`,
    [userId, profileId],
  );
  if (r.rowCount) return { ok: true, value: null };
  const exists = await db().query("SELECT 1 FROM favorite_specialists WHERE user_id = $1 AND specialist_profile_id = $2", [userId, profileId]);
  return exists.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

export async function isFavorite(userId: string, profileId: string): Promise<boolean> {
  if (!isUuid(profileId)) return false;
  return ((await db().query("SELECT 1 FROM favorite_specialists WHERE user_id = $1 AND specialist_profile_id = $2", [userId, profileId])).rowCount ?? 0) > 0;
}

export type ShortProfile = {
  id: string;
  displayName: string;
  categoryName: Record<string, string>;
  city: string;
  priceFrom: number;
  priceTo: number;
  ratingAvg: number;
  reviewsCount: number;
  verified: boolean;
};

/** The user's favourites / recently viewed profiles that are still public. */
async function shortList(table: "favorite_specialists" | "profile_views", order: string, userId: string, limit: number): Promise<ShortProfile[]> {
  const { rows } = await db().query<ShortProfile>(
    `SELECT p.id, p.display_name AS "displayName", c.name AS "categoryName", p.city,
            p.price_from AS "priceFrom", p.price_to AS "priceTo", p.rating_avg::float8 AS "ratingAvg",
            p.reviews_count AS "reviewsCount", (p.verification_status = 'confirmed') AS verified
       FROM ${table} t JOIN specialist_profiles p ON p.id = t.specialist_profile_id JOIN specialist_categories c ON c.slug = p.category
      WHERE t.user_id = $1 AND p.is_published AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = p.user_id AND ou.status <> 'active')
      ORDER BY ${order} LIMIT $2`,
    [userId, limit],
  );
  return rows;
}
export const listFavorites = (userId: string) => shortList("favorite_specialists", "t.created_at DESC", userId, 50);
export const listViews = (userId: string) => shortList("profile_views", "t.viewed_at DESC", userId, 10);

export async function recordView(userId: string, profileId: string): Promise<void> {
  await db().query(
    `INSERT INTO profile_views (user_id, specialist_profile_id) VALUES ($1, $2)
     ON CONFLICT (user_id, specialist_profile_id) DO UPDATE SET viewed_at = now()`,
    [userId, profileId],
  );
  // Keep the history short: only the latest 50 per user.
  await db().query(
    `DELETE FROM profile_views WHERE user_id = $1 AND specialist_profile_id NOT IN
       (SELECT specialist_profile_id FROM profile_views WHERE user_id = $1 ORDER BY viewed_at DESC LIMIT 50)`,
    [userId],
  );
}

export async function clearViews(userId: string): Promise<void> {
  await db().query("DELETE FROM profile_views WHERE user_id = $1", [userId]);
}

// ---------- Parent: children ----------

export type ChildRow = ChildInput & { id: string; availability: Availability };

export async function listChildren(userId: string): Promise<ChildRow[]> {
  const { rows } = await db().query<ChildInput & { id: string; slots: unknown; tz: string }>(
    `SELECT id, label, birth_year AS "birthYear", directions, needs, needs_other AS "needsOther", city, interests, education, availability AS slots, availability_tz AS tz
       FROM child_profiles WHERE parent_user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
  return rows.map(({ slots, tz, ...r }) => ({ ...r, availability: storedAvailability(slots, tz) }));
}

/** The weekly availability of one of the parent's own children; anyone else's id looks unknown. */
export async function getChildAvailability(userId: string, id: string): Promise<Result<Availability>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const { rows } = await db().query<{ slots: unknown; tz: string }>(
    "SELECT availability AS slots, availability_tz AS tz FROM child_profiles WHERE id = $1 AND parent_user_id = $2",
    [id, userId],
  );
  return rows[0] ? { ok: true, value: storedAvailability(rows[0].slots, rows[0].tz) } : { ok: false, error: "not_found" };
}

/** Replaces the whole schedule (already checked by `checkAvailability`); `null` clears it. */
export async function setChildAvailability(userId: string, id: string, av: Availability | null): Promise<Result<null>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const r = av
    ? await db().query(
        "UPDATE child_profiles SET availability = $3::jsonb, availability_tz = $4, updated_at = now() WHERE id = $1 AND parent_user_id = $2",
        [id, userId, JSON.stringify(av.slots), av.timezone],
      )
    : await db().query("UPDATE child_profiles SET availability = '[]'::jsonb, updated_at = now() WHERE id = $1 AND parent_user_id = $2", [id, userId]);
  return r.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

/** An individual's own notes (ADR 0011). Never read for anyone but their owner. */
export type SelfNeeds = { needs: string[]; consentAt: Date | null };

export async function getSelfNeeds(userId: string): Promise<SelfNeeds> {
  const { rows } = await db().query<{ needs: string[]; needs_consent_at: Date | null }>(
    "SELECT needs, needs_consent_at FROM individual_profiles WHERE user_id = $1",
    [userId],
  );
  return { needs: rows[0]?.needs ?? [], consentAt: rows[0]?.needs_consent_at ?? null };
}

/**
 * Replaces the notes (already checked by `parseSelfNeeds`). Notes are stored with the consent version and time; an
 * empty list deletes the row, consent included, so nothing is kept that the user did not ask to keep.
 */
export async function setSelfNeeds(userId: string, needs: string[], consentVersion: string): Promise<void> {
  if (needs.length === 0) {
    await clearSelfNeeds(userId);
    return;
  }
  await db().query(
    `INSERT INTO individual_profiles (user_id, needs, needs_consent_version, needs_consent_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET needs = $2, needs_consent_version = $3, needs_consent_at = now(), updated_at = now()`,
    [userId, needs, consentVersion],
  );
}

/** Deletes the notes and the consent given for them. */
export async function clearSelfNeeds(userId: string): Promise<void> {
  await db().query("DELETE FROM individual_profiles WHERE user_id = $1", [userId]);
}

/** The child needs the session specialist works with, or null when they have no profile yet. */
export async function getSpecialistNeeds(userId: string): Promise<string[] | null> {
  const { rows } = await db().query<{ needs: string[] }>("SELECT child_needs AS needs FROM specialist_profiles WHERE user_id = $1", [userId]);
  return rows[0]?.needs ?? null;
}

/** Replaces the whole list (already checked by `parseSpecialistNeeds`). False when the user has no specialist profile. */
export async function setSpecialistNeeds(userId: string, needs: string[]): Promise<boolean> {
  const r = await db().query("UPDATE specialist_profiles SET child_needs = $2, updated_at = now() WHERE user_id = $1", [userId, needs]);
  return (r.rowCount ?? 0) === 1;
}

export async function createChild(userId: string, input: ChildInput): Promise<Result<{ id: string }>> {
  return tx(async (c) => {
    await c.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const n = await c.query<{ n: number }>("SELECT count(*)::int AS n FROM child_profiles WHERE parent_user_id = $1", [userId]);
    if (n.rows[0].n >= MAX_CHILDREN) return { ok: false, error: "limit" };
    const r = await c.query<{ id: string }>(
      `INSERT INTO child_profiles (parent_user_id, label, birth_year, directions, needs, needs_other, city, interests, education)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [userId, input.label, input.birthYear, input.directions, input.needs, input.needsOther, input.city, input.interests, input.education],
    );
    return { ok: true, value: { id: r.rows[0].id } };
  });
}

export async function updateChild(userId: string, id: string, input: ChildInput): Promise<Result<null>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const r = await db().query(
    `UPDATE child_profiles SET label = $3, birth_year = $4, directions = $5, needs = $6, needs_other = $7, city = $8, interests = $9,
            education = $10, updated_at = now() WHERE id = $1 AND parent_user_id = $2`,
    [id, userId, input.label, input.birthYear, input.directions, input.needs, input.needsOther, input.city, input.interests, input.education],
  );
  return r.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

export async function deleteChild(userId: string, id: string): Promise<Result<null>> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  const r = await db().query("DELETE FROM child_profiles WHERE id = $1 AND parent_user_id = $2", [id, userId]);
  return r.rowCount ? { ok: true, value: null } : { ok: false, error: "not_found" };
}

// ---------- Organizations ----------

export type OrganizationRow = OrganizationInput & { id: string; status: OrgStatus; statusReason: string };
const ORG_COLS = `id, name, org_type AS "orgType", city, description, address, phone, website, public_email AS "publicEmail",
  services, programs, audiences, status, status_reason AS "statusReason"`;

export async function ownOrganization(userId: string): Promise<OrganizationRow | null> {
  const { rows } = await db().query<OrganizationRow>(`SELECT ${ORG_COLS} FROM organizations WHERE owner_user_id = $1`, [userId]);
  return rows[0] ?? null;
}

/**
 * Saves the session user's own organization profile (creates it if missing). A blocked profile cannot be edited; an
 * approved one goes back to review when its name or type changes.
 */
export async function saveOrganization(userId: string, input: OrganizationInput): Promise<Result<{ status: OrgStatus }>> {
  return tx(async (c) => {
    const cur = await c.query<{ id: string; status: OrgStatus; name: string; org_type: string }>(
      "SELECT id, status, name, org_type FROM organizations WHERE owner_user_id = $1 FOR UPDATE",
      [userId],
    );
    const row = cur.rows[0];
    if (row && !canEditOrganization(row.status)) return { ok: false, error: "forbidden" };
    const status = row ? statusAfterEdit(row.status, row.name !== input.name || row.org_type !== input.orgType) : "draft";
    const values = [userId, input.name, input.orgType, input.city, input.description, input.address, input.phone, input.website, input.publicEmail, input.services, input.programs, status, input.audiences];
    if (row) {
      await c.query(
        `UPDATE organizations SET name = $2, org_type = $3, city = $4, description = $5, address = $6, phone = $7, website = $8,
                public_email = $9, services = $10, programs = $11, status = $12::organization_status, audiences = $13,
                submitted_at = CASE WHEN $12::organization_status = 'pending' AND status <> 'pending' THEN now() ELSE submitted_at END, updated_at = now()
          WHERE owner_user_id = $1`,
        values,
      );
    } else {
      await c.query(
        `INSERT INTO organizations (owner_user_id, name, org_type, city, description, address, phone, website, public_email, services, programs, status, audiences)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::organization_status, $13)`,
        values,
      );
    }
    await c.query("UPDATE users SET city = $2, onboarding_completed_at = coalesce(onboarding_completed_at, now()), updated_at = now() WHERE id = $1", [userId, input.city]);
    return { ok: true, value: { status } };
  });
}

export async function submitOrganization(userId: string): Promise<Result<{ status: OrgStatus }>> {
  return tx(async (c) => {
    const cur = await c.query<{ id: string; status: OrgStatus; description: string }>("SELECT id, status, description FROM organizations WHERE owner_user_id = $1 FOR UPDATE", [userId]);
    const row = cur.rows[0];
    if (!row) return { ok: false, error: "not_found" };
    if (!canSubmitOrganization(row.status)) return { ok: false, error: "invalid_transition" };
    await c.query("UPDATE organizations SET status = 'pending', status_reason = '', submitted_at = now(), updated_at = now() WHERE id = $1", [row.id]);
    return { ok: true, value: { status: "pending" } };
  });
}

export type OrgFilters = { q: string; city: string | null; orgType: string | null; page: number };
export const ORG_PAGE_SIZE = 12;
export type OrgCard = { id: string; name: string; orgType: string; city: string; description: string };

/** Approved organizations of active owners only. */
export async function searchOrganizations(f: OrgFilters): Promise<{ rows: OrgCard[]; total: number }> {
  const where = ["o.status = 'approved'", "NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = o.owner_user_id AND ou.status <> 'active')"];
  const args: unknown[] = [];
  // Every word must be found (name, about, services, programmes, address), also in the other script.
  const NAME = ["o.name ILIKE ANY(?)"];
  const REST = ["o.description ILIKE ANY(?)", "o.services ILIKE ANY(?)", "o.programs ILIKE ANY(?)", "o.address ILIKE ANY(?)"];
  const match = everyWordMatches(f.q, [...NAME, ...REST], args);
  if (match) where.push(`(${match})`);
  if (f.city) {
    args.push(f.city);
    where.push(`o.city = $${args.length}`);
  }
  if (f.orgType) {
    args.push(f.orgType);
    where.push(`o.org_type = $${args.length}`);
  }
  // With a query, organizations whose name matches come first; otherwise (and after that) alphabetical.
  const score = relevance(f.q, NAME, REST, args);
  const order = score ? `(${score}) DESC, o.name, o.id` : "o.name, o.id";
  args.push(ORG_PAGE_SIZE, (f.page - 1) * ORG_PAGE_SIZE);
  const { rows } = await db().query<OrgCard & { total: number }>(
    `SELECT o.id, o.name, o.org_type AS "orgType", o.city, o.description, count(*) OVER ()::int AS total
       FROM organizations o WHERE ${where.join(" AND ")}
      ORDER BY ${order} LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

/** A public organization page, or the owner's own preview. Staff see any (for moderation). */
export async function getOrganization(id: string, viewer: { id: string } & RoleHolder): Promise<(OrganizationRow & { isOwn: boolean }) | null> {
  if (!isUuid(id)) return null;
  const staff = isStaff(viewer);
  const { rows } = await db().query<OrganizationRow & { isOwn: boolean }>(
    `SELECT ${ORG_COLS}, owner_user_id = $2 AS "isOwn" FROM organizations o
      WHERE o.id = $1 AND (
        (o.status = 'approved' AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = o.owner_user_id AND ou.status <> 'active'))
        OR o.owner_user_id = $2 OR $3)`,
    [id, viewer.id, staff],
  );
  return rows[0] ?? null;
}

export type OrgQueueRow = { id: string; name: string; orgType: string; city: string; status: OrgStatus; submittedAt: Date | null };

export async function organizationQueue(status: OrgStatus, page: number): Promise<{ rows: OrgQueueRow[]; total: number }> {
  const { rows } = await db().query<OrgQueueRow & { total: number }>(
    `SELECT id, name, org_type AS "orgType", city, status, submitted_at AS "submittedAt", count(*) OVER ()::int AS total
       FROM organizations WHERE status = $1 ORDER BY submitted_at NULLS LAST, id LIMIT 20 OFFSET $2`,
    [status, (page - 1) * 20],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

/** A moderator's decision on an organization; recorded in audit_events, the owner is notified. Nobody decides on their own. */
export async function decideOrganization(actor: { id: string } & RoleHolder, id: string, action: OrgAction, reason: string): Promise<Result<{ status: OrgStatus; notices: Notice[] }>> {
  if (!isStaff(actor)) return { ok: false, error: "not_found" };
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  if (orgReasonRequired(action) && reason.trim() === "") return { ok: false, error: "reason_required" };
  return tx(async (c) => {
    const cur = await c.query<{ id: string; owner_user_id: string; status: OrgStatus }>("SELECT id, owner_user_id, status FROM organizations WHERE id = $1 FOR UPDATE", [id]);
    const row = cur.rows[0];
    if (!row || row.owner_user_id === actor.id) return { ok: false, error: "not_found" };
    const to = orgModerationTarget(action, row.status);
    if (!to) return { ok: false, error: "invalid_transition" };
    await c.query("UPDATE organizations SET status = $2::organization_status, status_reason = $3, updated_at = now() WHERE id = $1", [row.id, to, reason]);
    await c.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)",
      [actor.id, `organization.${to}`, row.owner_user_id, JSON.stringify({ reason, organization_id: row.id })],
    );
    const notice = await notify(c, { userId: row.owner_user_id, kind: "organization_decision", entityId: row.id, status: to });
    return { ok: true, value: { status: to, notices: [notice] } };
  });
}
