// Pure input rules of the administration panel (only pure imports, unit-tested with node --test).
import { PERSON_ROLES, type AccountKind, type PersonRole } from "../auth/roles.ts";

export const CATEGORY_LOCALES = ["ru", "uz", "uz-cyrl", "kaa", "ky", "kk", "en"] as const;
export type CategoryLocale = (typeof CATEGORY_LOCALES)[number];
/** What the user list can be filtered by (ADR 0013): a person's role, or a non-person account kind. */
export const ROLE_FILTERS = [...PERSON_ROLES, "organization", "moderator", "admin"] as const;
export type RoleFilter = PersonRole | Exclude<AccountKind, "person">;
export const USER_STATUSES = ["active", "suspended"] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const ADMIN_PAGE_SIZE = 25;
export const REASON_MAX = 500;

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const SLUG_RE = /^[a-z_]{1,40}$/;

function line(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  return !CONTROL_RE.test(v) && [...v].length <= max ? v : null;
}

export type CategoryInput = {
  name: Partial<Record<CategoryLocale, string>> & { ru: string };
  sortOrder: number;
  isActive: boolean;
};

/**
 * A category as an administrator edits it. The Russian name is required; other languages may be empty (the UI then
 * falls back to Russian) and are left out of the stored object. Unknown keys are ignored.
 */
export function parseCategoryInput(body: Record<string, unknown>): CategoryInput | null {
  const raw = body.name;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const name: Partial<Record<CategoryLocale, string>> = {};
  for (const l of CATEGORY_LOCALES) {
    const v = (raw as Record<string, unknown>)[l];
    if (v === undefined || v === null || v === "") continue;
    const clean = line(v, 80);
    if (clean === null) return null;
    if (clean) name[l] = clean;
  }
  if (!name.ru) return null;
  const sortOrder = body.sortOrder === undefined ? 0 : body.sortOrder;
  if (typeof sortOrder !== "number" || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return null;
  if (typeof body.isActive !== "boolean") return null;
  return { name: name as CategoryInput["name"], sortOrder, isActive: body.isActive };
}

export function isCategorySlug(value: unknown): value is string {
  return typeof value === "string" && SLUG_RE.test(value);
}

export type UserFilters = { q: string; role: RoleFilter | null; status: UserStatus | null; page: number };

type Raw = Record<string, string | string[] | undefined>;
const last = (v: string | string[] | undefined) => (Array.isArray(v) ? v[v.length - 1] : v);

/** The user list filters from the query string; anything unknown falls back to "all". */
export function parseUserFilters(raw: Raw): UserFilters {
  const q = (last(raw.q) ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const role = last(raw.role);
  const status = last(raw.status);
  const page = Number(last(raw.page));
  return {
    q,
    role: (ROLE_FILTERS as readonly string[]).includes(role ?? "") ? (role as RoleFilter) : null,
    status: (USER_STATUSES as readonly string[]).includes(status ?? "") ? (status as UserStatus) : null,
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

export type UserAction = "suspend" | "reactivate";

export function isUserAction(value: unknown): value is UserAction {
  return value === "suspend" || value === "reactivate";
}

/** Reason of an administrative action: one or more lines, no other control characters. Null when invalid. */
export function parseReason(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v)) return null;
  return [...v].length <= REASON_MAX ? v : null;
}

/**
 * Which account an administrator may suspend or reactivate: never their own, never another administrator
 * (administrators are managed only with the operator command), and only from the opposite status.
 */
export function userActionAllowed(action: UserAction, actorId: string, target: { id: string; accountKind: string; status: string }): "ok" | "forbidden" | "invalid_transition" {
  if (target.id === actorId || target.accountKind === "admin") return "forbidden";
  if (action === "suspend" && target.status !== "active") return "invalid_transition";
  if (action === "reactivate" && target.status !== "suspended") return "invalid_transition";
  return "ok";
}
