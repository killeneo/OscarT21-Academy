// Profile badges (ADR 0012): pure lists and validation (no imports, unit-tested with node --test).
//
// Three groups of icons a person picks for their profile. Features and ways of communicating are health-related and
// need a separate consent; professional roles do not. A child (picked by the parent) has no professional roles.

export const BADGE_FEATURES = ["mobility", "hearing", "vision", "intellectual", "autism", "cerebral_palsy", "speech", "invisible"] as const;
export const BADGE_COMMUNICATION = ["oral", "sign", "captions", "braille", "aac"] as const;
export const BADGE_ROLES = ["tutor", "expert", "mentor", "specialist", "volunteer"] as const;

export type BadgeFeature = (typeof BADGE_FEATURES)[number];
export type BadgeCommunication = (typeof BADGE_COMMUNICATION)[number];
export type BadgeRole = (typeof BADGE_ROLES)[number];

export type Badges = { features: BadgeFeature[]; communication: BadgeCommunication[]; roles: BadgeRole[]; showInProfile: boolean };
export type BadgesInput = Badges & { consent: boolean };

export const EMPTY_BADGES: Badges = { features: [], communication: [], roles: [], showInProfile: false };

/** Whether this set holds anything that needs the separate consent. */
export const needsConsent = (b: Pick<Badges, "features" | "communication">) => b.features.length + b.communication.length > 0;
export const isEmpty = (b: Pick<Badges, "features" | "communication" | "roles">) => b.features.length + b.communication.length + b.roles.length === 0;

function pick<T extends string>(raw: unknown, list: readonly T[]): T[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > list.length) return null;
  if (!raw.every((v) => typeof v === "string" && (list as readonly string[]).includes(v))) return null;
  return list.filter((v) => raw.includes(v));
}

/**
 * `{ features, communication, roles, showInProfile, consent }`. Features and ways of communicating need
 * `consent: true`; `forChild` refuses professional roles. Deduplicated, in list order. Null for anything else.
 */
export function parseBadges(body: unknown, opts: { forChild: boolean }): BadgesInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const features = pick(b.features, BADGE_FEATURES);
  const communication = pick(b.communication, BADGE_COMMUNICATION);
  const roles = pick(b.roles, BADGE_ROLES);
  if (!features || !communication || !roles) return null;
  if (opts.forChild && roles.length > 0) return null;
  if (b.showInProfile !== undefined && typeof b.showInProfile !== "boolean") return null;
  const consent = b.consent === true;
  if (needsConsent({ features, communication }) && !consent) return null;
  return { features, communication, roles, showInProfile: b.showInProfile === true, consent };
}
