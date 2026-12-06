// Writes an account's kind and roles (ADR 0013). Server-only; takes the caller's transaction client. users.role is
// kept in step by a database trigger (migration 0031) and is never written here.
import type { PoolClient } from "pg";
import type { PersonRole, SignupChoice } from "./roles.ts";

/** Gives a just-created person account its roles; nothing for an organization. */
export async function insertInitialRoles(client: PoolClient, userId: string, choice: SignupChoice): Promise<void> {
  if (choice.kind !== "person") return;
  await client.query("INSERT INTO user_roles (user_id, role) SELECT $1, unnest($2::person_role[]) ON CONFLICT DO NOTHING", [
    userId,
    choice.roles,
  ]);
}

/** Replaces a person's roles with `roles` (already validated); returns what was added and removed. */
export async function replaceRoles(
  client: PoolClient,
  userId: string,
  roles: readonly PersonRole[],
): Promise<{ added: PersonRole[]; removed: PersonRole[] }> {
  const cur = await client.query<{ role: PersonRole }>("SELECT role FROM user_roles WHERE user_id = $1 FOR UPDATE", [userId]);
  const before = cur.rows.map((r) => r.role);
  const added = roles.filter((r) => !before.includes(r));
  const removed = before.filter((r) => !roles.includes(r));
  if (removed.length) await client.query("DELETE FROM user_roles WHERE user_id = $1 AND role = ANY ($2::person_role[])", [userId, removed]);
  if (added.length) await client.query("INSERT INTO user_roles (user_id, role) SELECT $1, unnest($2::person_role[])", [userId, added]);
  return { added, removed };
}
