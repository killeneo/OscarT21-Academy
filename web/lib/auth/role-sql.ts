// SQL fragments for role checks inside queries (ADR 0013). Built from the constants in roles.ts, so the lists cannot
// drift apart. Only fixed identifiers are interpolated, never user input.
import { PROFESSIONAL_ROLES } from "./roles";

const PROFESSIONAL_ARRAY = `ARRAY[${PROFESSIONAL_ROLES.map((r) => `'${r}'`).join(", ")}]::person_role[]`;

/** True when the user in column `userCol` (e.g. `u.id`, `p.user_id`) has at least one professional role. */
export function hasProfessionalRoleSql(userCol: string): string {
  return `EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = ${userCol} AND ur.role = ANY (${PROFESSIONAL_ARRAY}))`;
}

/** The professional roles of the user in column `userCol`, in list order, as text[]. */
export function professionalRolesSql(userCol: string): string {
  return `ARRAY(SELECT ur.role::text FROM user_roles ur WHERE ur.user_id = ${userCol} AND ur.role = ANY (${PROFESSIONAL_ARRAY}) ORDER BY ur.role)`;
}
