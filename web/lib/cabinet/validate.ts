// Pure input rules of the MVP cabinets: specialist services, children, organization profiles and their moderation
// (pure modules only, unit-tested with node --test).
import { parseAudiences, type OrgAudience } from "../profile/audiences.ts";

const CONTROL_LINE = /[\u0000-\u001f\u007f]/;
const CONTROL_MULTI = /[\u0000-\u0009\u000b-\u001f\u007f]/;

function line(value: unknown, min: number, max: number): string | null {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  if (CONTROL_LINE.test(v)) return null;
  const n = [...v].length;
  return n >= min && n <= max ? v : null;
}

function multi(value: unknown, max: number): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (CONTROL_MULTI.test(v)) return null;
  return [...v].length <= max ? v : null;
}

function int(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

// ---------- Specialist services (module 3) ----------

export const MAX_SERVICES = 20;
export type ServiceInput = { title: string; description: string; format: "online" | "offline" | "any"; price: number; durationMinutes: number | null };

export function parseService(body: unknown): ServiceInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const title = line(b.title, 1, 120);
  const description = multi(b.description, 1000);
  const format = b.format === "online" || b.format === "offline" || b.format === "any" ? b.format : null;
  const price = int(b.price, 0, 100_000_000);
  const duration = b.durationMinutes === undefined || b.durationMinutes === null || b.durationMinutes === "" ? null : int(b.durationMinutes, 10, 480);
  if (!title || description === null || !format || price === null) return null;
  if (duration === null && !(b.durationMinutes === undefined || b.durationMinutes === null || b.durationMinutes === "")) return null;
  return { title, description, format, price, durationMinutes: duration };
}

// ---------- Children (module 4) ----------

export const MAX_CHILDREN = 10;
/**
 * What is important to know about a child: a fixed list of practical, non-diagnostic notes the parent ticks. Free text
 * and diagnoses are deliberately not possible here. Shown to the parent only.
 */
export const CHILD_NEEDS = ["speech", "sensory", "pace", "visual", "adult", "hearing", "vision", "mobility", "attention", "routine", "other"] as const;
/** Longest "other" note. */
export const CHILD_NEEDS_OTHER_MAX = 200;
export type ChildNeed = (typeof CHILD_NEEDS)[number];
/** What a specialist can work with: the same list without "other" (free text cannot be matched). */
export const SPECIALIST_NEEDS = CHILD_NEEDS.filter((n) => n !== "other");

/**
 * What an individual (ADR 0011) may note about themself: the same fixed, non-diagnostic list as for a specialist (no
 * "other": no free text about health). Optional, private, and only with its own consent.
 */
export const SELF_NEEDS = SPECIALIST_NEEDS;

/**
 * `{ needs, consent }` of an individual. Ticked notes need `consent: true` (the separate consent to keep them); an
 * empty list needs none. Null for anything else. Deduplicated, in list order.
 */
export function parseSelfNeeds(body: unknown): { needs: string[]; consent: boolean } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const raw = b.needs;
  if (!Array.isArray(raw) || raw.length > SELF_NEEDS.length) return null;
  if (!raw.every((n) => typeof n === "string" && (SELF_NEEDS as readonly string[]).includes(n))) return null;
  const consent = b.consent === true;
  if (raw.length > 0 && !consent) return null;
  return { needs: SELF_NEEDS.filter((n) => raw.includes(n)), consent };
}

/** `needs` of a specialist: an array of slugs from `SPECIALIST_NEEDS` (absent or non-array = invalid). Deduplicated, in list order. */
export function parseSpecialistNeeds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > SPECIALIST_NEEDS.length) return null;
  if (!raw.every((n) => typeof n === "string" && (SPECIALIST_NEEDS as readonly string[]).includes(n))) return null;
  return SPECIALIST_NEEDS.filter((n) => raw.includes(n));
}

export type ChildInput = {
  label: string; birthYear: number; directions: string[]; needs: ChildNeed[]; needsOther: string;
  /** Added 2026-12-06 (migration 0036): the child's city (null: not given), interests and abilities, education and current occupation. */
  city: string | null; interests: string; education: string;
};
export const CHILD_TEXT_MAX = 500;

/**
 * A child as the parent describes them: an optional first name (no surname, no diagnosis), a birth year for an age of 0..18 and up
 * to 10 help directions (category slugs) and ticked notes from the fixed `CHILD_NEEDS` list (absent = none). "other" comes with a one-line
 * note (`needsOther`, kept only while "other" is ticked and not empty). Nothing else is accepted.
 */
export function parseChild(body: unknown, isCategory: (slug: string) => boolean, currentYear: number, isCity: (v: unknown) => boolean = () => false): ChildInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const label = line(b.label, 0, 40);
  const birthYear = int(b.birthYear, currentYear - 18, currentYear);
  const raw = Array.isArray(b.directions) ? b.directions : null;
  if (label === null || birthYear === null || !raw || raw.length > 10) return null;
  const directions = [...new Set(raw)];
  if (!directions.every((d) => typeof d === "string" && /^[a-z_]{1,40}$/.test(d) && isCategory(d))) return null;
  const rawNeeds = b.needs === undefined ? [] : Array.isArray(b.needs) ? b.needs : null;
  if (!rawNeeds || rawNeeds.length > CHILD_NEEDS.length) return null;
  const needs = [...new Set(rawNeeds)];
  if (!needs.every((n): n is ChildNeed => typeof n === "string" && (CHILD_NEEDS as readonly string[]).includes(n))) return null;
  const other = line(b.needsOther, 0, CHILD_NEEDS_OTHER_MAX);
  if (other === null) return null;
  const city = b.city === undefined || b.city === null || b.city === "" ? null : isCity(b.city) ? (b.city as string) : undefined;
  const interests = multi(b.interests, CHILD_TEXT_MAX);
  const education = multi(b.education, CHILD_TEXT_MAX);
  if (city === undefined || interests === null || education === null) return null;
  // "Other" without a note means nothing; a note without "other" is dropped.
  const keepOther = needs.includes("other") && other !== "";
  return {
    label,
    birthYear,
    directions: directions as string[],
    needs: CHILD_NEEDS.filter((n) => (n === "other" ? keepOther : needs.includes(n))),
    needsOther: keepOther ? other : "",
    city,
    interests,
    education,
  };
}

export function childAge(birthYear: number, currentYear: number): number {
  return Math.max(0, currentYear - birthYear);
}

// ---------- Organizations (module 7) ----------

export type OrganizationInput = {
  name: string;
  orgType: "school" | "center" | "ngo" | "other";
  city: string;
  description: string;
  address: string;
  phone: string;
  website: string;
  publicEmail: string;
  services: string;
  programs: string;
  /** Who the organization works with (lib/profile/audiences.ts); not sent means none. */
  audiences: OrgAudience[];
};

const ORG_TYPES = ["school", "center", "ngo", "other"] as const;

export function normalizePhone(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || !/^[\d\s()+-]{1,30}$/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length >= 9 && digits.length <= 15 ? `+${digits}` : null;
}

/** Only https:// links to a host name; no credentials, no javascript: or data: links. */
export function normalizeWebsite(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 200 || /\s/.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeEmail(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  return v.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(v) ? v : null;
}

export function parseOrganization(body: unknown, isCity: (v: unknown) => boolean): OrganizationInput | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const name = line(b.name, 1, 160);
  const orgType = (ORG_TYPES as readonly unknown[]).includes(b.orgType) ? (b.orgType as OrganizationInput["orgType"]) : null;
  const city = isCity(b.city) ? (b.city as string) : null;
  const description = multi(b.description, 2000);
  const address = line(b.address, 0, 200);
  const phone = normalizePhone(b.phone);
  const website = normalizeWebsite(b.website);
  const publicEmail = normalizeEmail(b.publicEmail);
  const services = multi(b.services, 2000);
  const programs = multi(b.programs, 2000);
  const audiences = b.audiences === undefined ? [] : parseAudiences(b.audiences);
  if (!name || !orgType || !city || description === null || address === null || phone === null || website === null || publicEmail === null || services === null || programs === null || !audiences) {
    return null;
  }
  return { name, orgType, city, description, address, phone, website, publicEmail, services, programs, audiences };
}

export type OrgStatus = "draft" | "pending" | "approved" | "rejected" | "blocked";
export type OrgAction = "approve" | "reject" | "block";

/** The owner may send for review from draft or rejected; an approved, pending or blocked profile cannot be sent. */
export function canSubmitOrganization(status: OrgStatus): boolean {
  return status === "draft" || status === "rejected";
}

/** The owner may edit anything except a blocked profile. */
export function canEditOrganization(status: OrgStatus): boolean {
  return status !== "blocked";
}

/**
 * After an owner's edit: an approved profile whose name or type changed goes back to review (it is what people
 * trust); other changes to an approved profile go live. Other statuses stay.
 */
export function statusAfterEdit(status: OrgStatus, identityChanged: boolean): OrgStatus {
  return status === "approved" && identityChanged ? "pending" : status;
}

const ORG_MODERATION: Record<OrgAction, { from: OrgStatus[]; to: OrgStatus; reason: boolean }> = {
  approve: { from: ["pending"], to: "approved", reason: false },
  reject: { from: ["pending"], to: "rejected", reason: true },
  block: { from: ["pending", "approved", "rejected"], to: "blocked", reason: true },
};

export function isOrgAction(value: unknown): value is OrgAction {
  return typeof value === "string" && Object.hasOwn(ORG_MODERATION, value);
}

export function orgModerationTarget(action: OrgAction, current: string): OrgStatus | null {
  const t = ORG_MODERATION[action];
  return (t.from as string[]).includes(current) ? t.to : null;
}

export function orgReasonRequired(action: OrgAction): boolean {
  return ORG_MODERATION[action].reason;
}

export function orgModerationActions(current: string): OrgAction[] {
  return (Object.keys(ORG_MODERATION) as OrgAction[]).filter((a) => orgModerationTarget(a, current) !== null);
}
