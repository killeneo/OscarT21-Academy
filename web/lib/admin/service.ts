// Administration panel: database work. Server-only. Callers (routes and pages) check that the session user is an
// administrator; every change here is recorded in audit_events with the acting administrator.
import { db } from "@/lib/auth/db";
import { escapeLike } from "@/lib/search/params";
import { isPersonRole, type AccountKind, type PersonRole } from "@/lib/auth/roles";
import {
  ADMIN_PAGE_SIZE, userActionAllowed,
  type CategoryInput, type UserAction, type UserFilters, type UserStatus,
} from "./validate";

export type AdminError = "not_found" | "forbidden" | "invalid_transition" | "already_exists";
export type Result<T> = { ok: true; value: T } | { ok: false; error: AdminError };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminUserRow = {
  id: string;
  email: string | null;
  displayName: string;
  accountKind: AccountKind;
  roles: PersonRole[];
  status: UserStatus;
  emailVerified: boolean;
  createdAt: Date;
};

/** Users matching the filters, newest first. E-mail and name search is a parameterised ILIKE. */
export async function listUsers(f: UserFilters): Promise<{ rows: AdminUserRow[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.q) {
    args.push(`%${escapeLike(f.q)}%`);
    where.push(`(u.email ILIKE $${args.length} OR u.display_name ILIKE $${args.length})`);
  }
  if (f.role) {
    args.push(f.role);
    where.push(
      isPersonRole(f.role)
        ? `EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = $${args.length}::person_role)`
        : `u.account_kind = $${args.length}::account_kind`,
    );
  }
  if (f.status) {
    args.push(f.status);
    where.push(`u.status = $${args.length}`);
  }
  args.push(ADMIN_PAGE_SIZE, (f.page - 1) * ADMIN_PAGE_SIZE);
  const { rows } = await db().query<AdminUserRow & { total: number }>(
    `SELECT u.id, u.email, u.display_name AS "displayName", u.account_kind AS "accountKind", u.status,
            ARRAY(SELECT r.role::text FROM user_roles r WHERE r.user_id = u.id ORDER BY r.role) AS roles,
            u.email_verified_at IS NOT NULL AS "emailVerified", u.created_at AS "createdAt",
            count(*) OVER ()::int AS total
       FROM users u
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY u.created_at DESC, u.id
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

/**
 * Suspends or reactivates an account. Suspension ends every session at once (sign-in is refused for suspended
 * accounts, and their specialist profiles disappear from the catalog). Recorded with the reason.
 */
export async function setUserStatus(actorId: string, targetId: string, action: UserAction, reason: string): Promise<Result<{ status: UserStatus }>> {
  if (!UUID_RE.test(targetId)) return { ok: false, error: "not_found" };
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string; accountKind: string; status: string }>(
      `SELECT id, account_kind AS "accountKind", status FROM users WHERE id = $1 FOR UPDATE`,
      [targetId],
    );
    const target = rows[0];
    if (!target) {
      await client.query("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    const allowed = userActionAllowed(action, actorId, target);
    if (allowed !== "ok") {
      await client.query("ROLLBACK");
      return { ok: false, error: allowed };
    }
    const status: UserStatus = action === "suspend" ? "suspended" : "active";
    await client.query("UPDATE users SET status = $2, updated_at = now() WHERE id = $1", [target.id, status]);
    if (status === "suspended") await client.query("DELETE FROM sessions WHERE user_id = $1", [target.id]);
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)",
      [actorId, action === "suspend" ? "user.suspended" : "user.reactivated", target.id, JSON.stringify({ reason })],
    );
    await client.query("COMMIT");
    return { ok: true, value: { status } };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type AdminCategoryRow = { slug: string; name: Record<string, string>; sortOrder: number; isActive: boolean; profiles: number };

export async function listCategoriesForAdmin(): Promise<AdminCategoryRow[]> {
  const { rows } = await db().query<AdminCategoryRow>(
    `SELECT c.slug, c.name, c.sort_order AS "sortOrder", c.is_active AS "isActive",
            (SELECT count(*)::int FROM specialist_profiles p WHERE p.category = c.slug) AS profiles
       FROM specialist_categories c ORDER BY c.sort_order, c.slug`,
  );
  return rows;
}

export async function createCategory(actorId: string, slug: string, input: CategoryInput): Promise<Result<null>> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      `INSERT INTO specialist_categories (slug, name, sort_order, is_active) VALUES ($1, $2, $3, $4)
       ON CONFLICT (slug) DO NOTHING`,
      [slug, JSON.stringify(input.name), input.sortOrder, input.isActive],
    );
    if (inserted.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, error: "already_exists" };
    }
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, details) VALUES ($1, 'category.created', $2)",
      [actorId, JSON.stringify({ slug, active: input.isActive })],
    );
    await client.query("COMMIT");
    return { ok: true, value: null };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateCategory(actorId: string, slug: string, input: CategoryInput): Promise<Result<null>> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      "UPDATE specialist_categories SET name = $2, sort_order = $3, is_active = $4, updated_at = now() WHERE slug = $1",
      [slug, JSON.stringify(input.name), input.sortOrder, input.isActive],
    );
    if (updated.rowCount === 0) {
      await client.query("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, details) VALUES ($1, 'category.updated', $2)",
      [actorId, JSON.stringify({ slug, active: input.isActive })],
    );
    await client.query("COMMIT");
    return { ok: true, value: null };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type AuditRow = {
  id: string;
  createdAt: Date;
  /** e.g. user.suspended, category.updated, verification.confirmed */
  action: string;
  /** null = the operator command (database access) */
  actorName: string | null;
  actorRole: string | null;
  targetName: string | null;
  targetEmail: string | null;
  slug: string | null;
  reason: string;
};

/**
 * Privileged actions, newest first: administrators' actions and role changes (audit_events) and moderators'
 * verification decisions (verification_events with an acting staff member). No document names or contents.
 */
export async function listAudit(page: number): Promise<{ rows: AuditRow[]; total: number }> {
  const { rows } = await db().query<AuditRow & { total: number }>(
    `WITH log AS (
       SELECT 'a' || a.id AS id, a.created_at, a.action, a.actor_user_id, a.target_user_id,
              a.details ->> 'slug' AS slug, coalesce(a.details ->> 'reason', '') AS reason
         FROM audit_events a
       UNION ALL
       SELECT 'v' || v.id, v.created_at, 'verification.' || v.to_status, v.actor_user_id, p.user_id, NULL, v.reason
         FROM verification_events v JOIN specialist_profiles p ON p.id = v.specialist_profile_id
        WHERE v.actor_user_id IS NOT NULL AND v.actor_user_id IS DISTINCT FROM p.user_id
     )
     SELECT l.id, l.created_at AS "createdAt", l.action, a.display_name AS "actorName", a.account_kind AS "actorRole",
            t.display_name AS "targetName", t.email AS "targetEmail", l.slug, l.reason,
            count(*) OVER ()::int AS total
       FROM log l
       LEFT JOIN users a ON a.id = l.actor_user_id
       LEFT JOIN users t ON t.id = l.target_user_id
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT $1 OFFSET $2`,
    [ADMIN_PAGE_SIZE, (page - 1) * ADMIN_PAGE_SIZE],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}
