// Who an organization works with: the same eight groups as the "features" badges (lib/profile/badges.ts), but about
// the organization's audience, not about a person. Shown on the public organization page, so no consent is involved.
// Pure, no imports: unit-tested with node --test.

export const ORG_AUDIENCES = ["mobility", "hearing", "vision", "intellectual", "autism", "cerebral_palsy", "speech", "invisible"] as const;
export type OrgAudience = (typeof ORG_AUDIENCES)[number];

/** Known groups only, deduplicated, in list order; an empty list is fine. Null for anything that is not such a list. */
export function parseAudiences(raw: unknown): OrgAudience[] | null {
  if (!Array.isArray(raw) || raw.length > ORG_AUDIENCES.length) return null;
  if (!raw.every((v) => typeof v === "string" && (ORG_AUDIENCES as readonly string[]).includes(v))) return null;
  return ORG_AUDIENCES.filter((a) => raw.includes(a));
}
