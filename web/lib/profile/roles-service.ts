// Changing a person's roles (ADR 0013 decisions 6 and 7). Server-only. The same rules hold whether the person
// changes their own roles or an administrator does it for them.
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { replaceRoles } from "@/lib/auth/account-roles";
import { PROFESSIONAL_ROLES, type PersonRole } from "@/lib/auth/roles";

export type RolesError = "not_found" | "forbidden" | "open_requests" | "open_client_requests" | "open_child_requests";
export type RolesResult = { ok: true; roles: PersonRole[] } | { ok: false; error: RolesError };

const OPEN = "('sent', 'in_review', 'accepted')";
const anyOf = (roles: readonly PersonRole[], set: readonly PersonRole[]) => roles.some((r) => set.includes(r));

/**
 * Replaces the roles of the person `targetId` with `roles` (validated, non-empty). `actor` is the person themself or
 * an administrator (`reason` then required by the route). Refused while a role being removed still has open work:
 *   - the last professional role, while requests to the own profile are open (`open_requests`);
 *   - `client`, while own requests for themself are open (`open_client_requests`);
 *   - `parent`, while own requests for a child are open (`open_child_requests`).
 * Removing the last professional role takes the profile out of the catalog; adding one back publishes a profile that
 * moderators had already confirmed. Data of a removed role (profile, children, services) is kept. Audited.
 */
export async function changeRoles(actor: { id: string; admin: boolean }, targetId: string, roles: PersonRole[], reason = ""): Promise<RolesResult> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const r = await changeRolesIn(client, actor, targetId, roles, reason);
    await client.query(r.ok ? "COMMIT" : "ROLLBACK");
    return r;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The same change inside the caller's open transaction (the specialist questionnaire saves roles with the profile).
 * Nothing is committed or rolled back here: on `ok: false` the caller must roll back.
 */
export async function changeRolesIn(client: PoolClient, actor: { id: string; admin: boolean }, targetId: string, roles: PersonRole[], reason = ""): Promise<RolesResult> {
  const target = await client.query<{ account_kind: string }>("SELECT account_kind FROM users WHERE id = $1 FOR UPDATE", [targetId]);
  const kind = target.rows[0]?.account_kind;
  if (!kind) return fail("not_found");
  if (kind !== "person") return fail("forbidden");

  const cur = await client.query<{ role: PersonRole }>("SELECT role FROM user_roles WHERE user_id = $1", [targetId]);
  const before = cur.rows.map((r) => r.role);
  const wasProfessional = anyOf(before, PROFESSIONAL_ROLES);
  const isProfessional = anyOf(roles, PROFESSIONAL_ROLES);

  if (wasProfessional && !isProfessional) {
    const open = await client.query(
      `SELECT 1 FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
        WHERE p.user_id = $1 AND r.status IN ${OPEN} LIMIT 1`,
      [targetId],
    );
    if (open.rows.length) return fail("open_requests");
  }
  for (const [role, forSelf, error] of [
    ["client", true, "open_client_requests"],
    ["parent", false, "open_child_requests"],
  ] as const) {
    if (!before.includes(role) || roles.includes(role)) continue;
    const open = await client.query(
      `SELECT 1 FROM service_requests WHERE parent_user_id = $1 AND for_self = $2 AND status IN ${OPEN} LIMIT 1`,
      [targetId, forSelf],
    );
    if (open.rows.length) return fail(error);
  }

  const { added, removed } = await replaceRoles(client, targetId, roles);
  if (wasProfessional && !isProfessional) {
    await client.query("UPDATE specialist_profiles SET is_published = false, updated_at = now() WHERE user_id = $1 AND is_published", [targetId]);
  } else if (!wasProfessional && isProfessional) {
    await client.query(
      "UPDATE specialist_profiles SET is_published = true, updated_at = now() WHERE user_id = $1 AND verification_status = 'confirmed' AND NOT is_published",
      [targetId],
    );
  }
  if (added.length || removed.length) {
    // Role names only: nothing about health, documents or children.
    await client.query("INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)", [
      actor.id,
      actor.admin ? "user.roles_changed_by_admin" : "user.roles_changed",
      targetId,
      JSON.stringify({ before, after: roles, ...(actor.admin ? { reason } : {}) }),
    ]);
  }
  return { ok: true, roles };
}

const fail = (error: RolesError): RolesResult => ({ ok: false, error });
