// Profile badges (ADR 0012): pure lists and validation (no imports, unit-tested with node --test).
//
// Three groups of icons a person picks for their profile. Features and ways of communicating are health-related and
// need a separate consent; the third group does not. A child (picked by the parent) has no third group.
// Tutor, expert, mentor and specialist used to be badges; since ADR 0013 they are real roles (lib/auth/roles.ts), so
// the third group keeps only "volunteer" until phase 2 turns it into a way of taking part.

export const BADGE_FEATURES = ["mobility", "hearing", "vision", "intellectual", "autism", "cerebral_palsy", "speech", "invisible"] as const;
export const BADGE_COMMUNICATION = ["oral", "sign", "captions", "braille", "aac"] as const;
export const BADGE_ROLES = ["volunteer"] as const;

export type BadgeFeature = (typeof BADGE_FEATURES)[number];
export type BadgeCommunication = (typeof BADGE_COMMUNICATION)[number];
export type BadgeRole = (typeof BADGE_ROLES)[number];

/**
 * `conditions`: technical and organizational conditions the person needs (free text, up to CONDITIONS_MAX). Health-
 * related like features, so it needs the same consent. Never for a child (the parent describes a child elsewhere).
 */
export type Badges = { features: BadgeFeature[]; communication: BadgeCommunication[]; roles: BadgeRole[]; conditions: string; showInProfile: boolean };
export type BadgesInput = Badges & { consent: boolean };

export const EMPTY_BADGES: Badges = { features: [], communication: [], roles: [], conditions: "", showInProfile: false };
export const CONDITIONS_MAX = 500;

/** Whether this set holds anything that needs the separate consent. */
export const needsConsent = (b: Pick<Badges, "features" | "communication"> & { conditions?: string }) =>
  b.features.length + b.communication.length > 0 || (b.conditions ?? "") !== "";
/** Drops badge roles that became real roles (ADR 0013) from a stored row. */
export const knownBadgeRoles = (roles: readonly string[]): BadgeRole[] => BADGE_ROLES.filter((r) => roles.includes(r));

export const isEmpty = (b: Pick<Badges, "features" | "communication" | "roles"> & { conditions?: string }) =>
  b.features.length + b.communication.length + b.roles.length === 0 && (b.conditions ?? "") === "";

/** Multi-line text: line breaks kept (one empty line at most), other control characters refused. Null when invalid. */
function conditionsText(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) return null;
  return [...v].length <= CONDITIONS_MAX ? v : null;
}

function pick<T extends string>(raw: unknown, list: readonly T[]): T[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > list.length) return null;
  if (!raw.every((v) => typeof v === "string" && (list as readonly string[]).includes(v))) return null;
  return list.filter((v) => raw.includes(v));
}

/**
 * `{ features, communication, roles, conditions, showInProfile, consent }`. Features, ways of communicating and
 * conditions need `consent: true`; `forChild` refuses roles and conditions. Deduplicated, in list order. Null for
 * anything else.
 */
export function parseBadges(body: unknown, opts: { forChild: boolean }): BadgesInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const features = pick(b.features, BADGE_FEATURES);
  const communication = pick(b.communication, BADGE_COMMUNICATION);
  const roles = pick(b.roles, BADGE_ROLES);
  const conditions = conditionsText(b.conditions);
  if (!features || !communication || !roles || conditions === null) return null;
  if (opts.forChild && (roles.length > 0 || conditions !== "")) return null;
  if (b.showInProfile !== undefined && typeof b.showInProfile !== "boolean") return null;
  const consent = b.consent === true;
  if (needsConsent({ features, communication, conditions }) && !consent) return null;
  return { features, communication, roles, conditions, showInProfile: b.showInProfile === true, consent };
}
