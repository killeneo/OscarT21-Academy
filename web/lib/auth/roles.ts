// Account kinds and person roles (ADR 0013). Pure, no imports: unit-tested with node --test.
//
// An account is of one kind: a person, an organization, a moderator or an administrator. A person has one or more
// roles at the same time (learner, client, parent, specialist, tutor, expert, mentor, job seeker); the other kinds have
// none. Disability information never decides a kind, a role or a permission.
//
// Groups used by the server checks:
//   - clients (`client` or `parent`): send requests, talk in the request chat, book lessons, read the diary, keep
//     favourites and history, file complaints. Child records stay parent-only.
//   - professionals (`specialist`, `tutor`, `expert`, `mentor`): one specialist profile, its documents and check,
//     services, schedule and incoming requests.

export const ACCOUNT_KINDS = ["person", "organization", "moderator", "admin"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const PERSON_ROLES = ["learner", "client", "parent", "specialist", "tutor", "expert", "mentor", "job_seeker", "project_participant"] as const;
export type PersonRole = (typeof PERSON_ROLES)[number];

export const PROFESSIONAL_ROLES = ["specialist", "tutor", "expert", "mentor"] as const satisfies readonly PersonRole[];
export const CLIENT_ROLES = ["client", "parent"] as const satisfies readonly PersonRole[];

/** What the role checks need to know about an account. */
export type RoleHolder = { accountKind: AccountKind; roles: readonly PersonRole[] };

export function isAccountKind(value: unknown): value is AccountKind {
  return typeof value === "string" && (ACCOUNT_KINDS as readonly string[]).includes(value);
}

export function isPersonRole(value: unknown): value is PersonRole {
  return typeof value === "string" && (PERSON_ROLES as readonly string[]).includes(value);
}

export function hasRole(user: RoleHolder, role: PersonRole): boolean {
  return user.accountKind === "person" && user.roles.includes(role);
}

export function hasAnyRole(user: RoleHolder, roles: readonly PersonRole[]): boolean {
  return user.accountKind === "person" && user.roles.some((r) => roles.includes(r));
}

/** Looks for a specialist for themself or for a child. */
export function isClient(user: RoleHolder): boolean {
  return hasAnyRole(user, CLIENT_ROLES);
}

export function isParent(user: RoleHolder): boolean {
  return hasRole(user, "parent");
}

/** Has the professional cabinet (specialist profile, documents, services, schedule, incoming requests). */
export function isProfessional(user: RoleHolder): boolean {
  return hasAnyRole(user, PROFESSIONAL_ROLES);
}

/** Either side of a request, its lessons and diary (ownership is checked by the service). */
export function isClientOrProfessional(user: RoleHolder): boolean {
  return isClient(user) || isProfessional(user);
}

export function isPerson(user: RoleHolder): boolean {
  return user.accountKind === "person";
}

export function isOrganization(user: RoleHolder): boolean {
  return user.accountKind === "organization";
}

export function isStaff(user: RoleHolder): boolean {
  return user.accountKind === "moderator" || user.accountKind === "admin";
}

export function isAdmin(user: RoleHolder): boolean {
  return user.accountKind === "admin";
}

/** Accounts with their own cabinet and onboarding (everything but staff). */
export function isSelfService(user: RoleHolder): boolean {
  return isPerson(user) || isOrganization(user);
}

/**
 * Whom a new request is for, from the sender's roles and the form's `forWhom` ("self" | "child"). A person with only
 * `client` asks for themself, with only `parent` for a child; with both the form must say. Null when it cannot be told.
 */
export function requestForSelf(user: RoleHolder, forWhom: unknown): boolean | null {
  const self = hasRole(user, "client");
  const child = hasRole(user, "parent");
  if (forWhom === "self") return self ? true : null;
  if (forWhom === "child") return child ? false : null;
  if (forWhom !== undefined) return null;
  if (self && !child) return true;
  if (child && !self) return false;
  return null;
}

/**
 * Which profile questionnaire an account fills (onboarding and settings): the organization's; the professional one
 * (it also holds the city) for anyone with a professional role; else the client one, worded for a parent or for
 * someone who signs up for themself. Null for staff.
 */
export type ProfileKind = "parent" | "individual" | "specialist" | "organization";
export function profileKind(user: RoleHolder): ProfileKind | null {
  if (isOrganization(user)) return "organization";
  if (!isPerson(user)) return null;
  if (isProfessional(user)) return "specialist";
  return isParent(user) ? "parent" : "individual";
}

/** Roles in list order, deduplicated; null for anything that is not a non-empty list of known roles. */
export function parsePersonRoles(raw: unknown): PersonRole[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > PERSON_ROLES.length * 2) return null;
  if (!raw.every(isPersonRole)) return null;
  return PERSON_ROLES.filter((r) => raw.includes(r));
}

/** What a person chooses at sign-up: a person account with roles, or an organization account. */
export type SignupChoice = { kind: "person"; roles: PersonRole[] } | { kind: "organization" };

/** Used when a new account is created without any choice (old links, a provider callback without one). */
export const DEFAULT_CHOICE: SignupChoice = { kind: "person", roles: ["learner"] };

/**
 * Sign-up choice from a JSON body: `{ accountKind: "organization" }` or `{ roles: [...] }`. The older single `role`
 * field (parent / individual / specialist / organization) is still understood for one release, so a form opened
 * before the update keeps working. Null when something invalid was sent; `DEFAULT_CHOICE` when nothing was sent.
 */
export function parseSignupChoice(body: unknown): SignupChoice | null {
  if (!body || typeof body !== "object") return DEFAULT_CHOICE;
  const b = body as Record<string, unknown>;
  if (b.accountKind === "organization") return b.roles === undefined ? { kind: "organization" } : null;
  if (b.accountKind !== undefined && b.accountKind !== "person") return null;
  if (b.roles !== undefined) {
    const roles = parsePersonRoles(b.roles);
    return roles ? { kind: "person", roles } : null;
  }
  if (b.role !== undefined) return legacyChoice(b.role);
  return b.accountKind === "person" ? null : DEFAULT_CHOICE;
}

function legacyChoice(role: unknown): SignupChoice | null {
  if (role === "organization") return { kind: "organization" };
  if (role === "parent") return { kind: "person", roles: ["parent"] };
  if (role === "individual") return { kind: "person", roles: ["learner", "client"] };
  if (role === "specialist") return { kind: "person", roles: ["specialist"] };
  return null;
}

/**
 * The choice as one URL / form value, for mailed links, the Google cookie and the Telegram page: "organization" or
 * the roles separated by commas ("learner,expert").
 */
export function encodeChoice(choice: SignupChoice): string {
  return choice.kind === "organization" ? "organization" : choice.roles.join(",");
}

/** Reverse of `encodeChoice`; also reads the older single-role values. Null for anything else. */
export function decodeChoice(value: unknown): SignupChoice | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) return null;
  const legacy = legacyChoice(value);
  if (legacy) return legacy;
  const roles = parsePersonRoles(value.split(","));
  return roles ? { kind: "person", roles } : null;
}
