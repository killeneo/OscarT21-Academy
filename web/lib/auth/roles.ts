// Role groups (pure, no imports: unit-tested with node --test).
//
// A user has exactly one role. "Clients" are the roles that look for help: a parent (for their children) and an
// individual (an adult, for themself, ADR 0011). Both send requests, talk in the request chat, book lessons, read the
// diary, keep favourites and history and file complaints. Child records stay parent-only.

export const ROLES = ["parent", "individual", "specialist", "organization", "moderator", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const CLIENT_ROLES = ["parent", "individual"] as const;
export type ClientRole = (typeof CLIENT_ROLES)[number];

export function isClient(role: unknown): role is ClientRole {
  return role === "parent" || role === "individual";
}

/** Roles with their own cabinet and onboarding (everything but staff). */
export function isSelfServiceRole(role: unknown): role is "parent" | "individual" | "specialist" | "organization" {
  return isClient(role) || role === "specialist" || role === "organization";
}
