// Pure validation of the post-registration profile (unit-tested with node --test).
import { parseAudiences, type OrgAudience } from "./audiences.ts";
import type { Locale } from "../i18n";
import { DISTRICT_MAX, FAMILY_GOALS, FAMILY_OPPORTUNITIES, PARENT_LOCALES, PARENT_RELATIONS, type FamilyGoal, type FamilyOpportunity, type ParentRelation } from "./parent.ts";

export type Role = "parent" | "individual" | "specialist" | "organization" | "moderator" | "admin";

export type SpecialistInput = {
  /** "first last", what the catalog shows; written from the two names. */
  displayName: string;
  firstName: string;
  /** Empty only for an older client or profile; required to send the questionnaire for review. */
  lastName: string;
  /** null: not given. */
  birthYear: number | null;
  showBirthYear: boolean;
  /** null: not given (an older client or profile); the form requires it. Picks the figure shown in place of a photo. */
  gender: Gender | null;
  /** Public contacts, all optional: "+998901234567", a Telegram username without "@", an e-mail. */
  contactPhone: string;
  contactTelegram: string;
  contactEmail: string;
  /** Which contacts appear on the profile (each off unless asked for, and never an empty one). */
  showContactPhone: boolean;
  showContactTelegram: boolean;
  showContactEmail: boolean;
  skills: string;
  interests: string;
  category: string;
  city: string;
  formats: ("online" | "offline")[];
  priceFrom: number;
  priceTo: number;
  experienceYears: number;
  ageMin: number;
  ageMax: number;
  headline: string;
  bio: string;
  /** Questionnaire basis of the qualification check (TZ 6, stage 1). Optional in a draft, required to send it. */
  education: string;
  workplace: string;
  qualification: string;
};
/**
 * `questionnaire`: absent when only the city is sent (sign-up step, an individual, an older client).
 * `gender`: an individual's figure in place of a photo; undefined when not sent (keep the stored one).
 */
export type ParentInput = { city: string; questionnaire?: ParentQuestionnaire; gender?: Gender };
export type ParentQuestionnaire = {
  firstName: string;
  lastName: string;
  district: string;
  contactPhone: string;
  contactEmail: string;
  showContactPhone: boolean;
  showContactEmail: boolean;
  relation: ParentRelation;
  /** Picks the figure shown in place of a photo. */
  gender: Gender;
  goals: FamilyGoal[];
  opportunities: FamilyOpportunity[];
  /** Interface language; null: keep the stored one. */
  locale: Locale | null;
};
/** `audiences` null: not sent, the stored list stays as it is. */
export type OrganizationInput = { name: string; orgType: "school" | "center" | "ngo" | "other"; city: string; audiences: OrgAudience[] | null };

export type Parsed =
  | { ok: true; role: "specialist"; data: SpecialistInput }
  | { ok: true; role: "parent"; data: ParentInput }
  | { ok: true; role: "individual"; data: ParentInput }
  | { ok: true; role: "organization"; data: OrganizationInput }
  /** `field`: the first questionnaire field (its form name) found invalid, so the form can say which one. */
  | { ok: false; field?: string };

const SLUG_RE = /^[a-z_]{1,40}$/;
const ORG_TYPES = ["school", "center", "ngo", "other"] as const;

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  // Control characters (NUL makes PostgreSQL reject the query) are invalid input, not a server error.
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  return v.length >= min && v.length <= max ? v : null;
}

export const BIO_MAX = 2000;
export const EDUCATION_MAX = 500;
export const WORKPLACE_MAX = 200;
export const QUALIFICATION_MAX = 1000;
export const NAME_MAX = 60;
export const SKILLS_MAX = 1000;
export const INTERESTS_MAX = 500;
export const BIRTH_YEAR_MIN = 1920;
/** A specialist is at least 16 (by the birth year alone). */
export const GENDERS = ["male", "female"] as const;
export type Gender = (typeof GENDERS)[number];
export const isGender = (v: unknown): v is Gender => typeof v === "string" && (GENDERS as readonly string[]).includes(v);

export const birthYearMax = (now = new Date()) => now.getUTCFullYear() - 16;

/**
 * A phone number in international form: "+998 90 123-45-67" → "+998901234567". Also accepted without "+":
 * "998901234567" (country code first) and a 9-digit Uzbek number "90 123 45 67" (the first market) → "+998…".
 * "" stays empty; null when it is not a phone number.
 */
export function parsePhone(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 40) return null;
  let v = value.replace(/[\s()\-.]/g, "");
  if (v === "") return "";
  if (/^[0-9]{9}$/.test(v)) v = `+998${v}`;
  else if (/^00[0-9]{9,15}$/.test(v)) v = `+${v.slice(2)}`;
  else if (/^[1-79][0-9]{10,14}$/.test(v)) v = `+${v}`;
  return /^\+[0-9]{9,15}$/.test(v) ? v : null;
}

/** "@user_name", "t.me/user_name" or "https://t.me/user_name" → "user_name"; "" stays empty; null otherwise. */
export function parseTelegram(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 80) return null;
  const v = value.trim().replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i, "").replace(/^@/, "");
  if (v === "") return "";
  return /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(v) ? v : null;
}

/** A plain e-mail address, kept as typed; "" stays empty; null otherwise. */
export function parseContactEmail(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (v === "") return "";
  return v.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) ? v : null;
}

/**
 * Multi-line free text ("about me"): line breaks are kept (at most one empty line in a row), every other control
 * character is refused, spaces inside a line are collapsed. Empty or missing is allowed.
 */
export function multilineText(value: unknown, max: number): string | null {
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
  return [...v].length <= max ? v : null;
}

function int(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\d{1,9}$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** A subset of a fixed list, de-duplicated and in list order; null when anything else is in it. */
function subset<T extends string>(value: unknown, list: readonly T[]): T[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > list.length * 2) return null;
  if (!value.every((v) => typeof v === "string" && (list as readonly string[]).includes(v))) return null;
  return list.filter((x) => value.includes(x));
}

/** The parent questionnaire: everything is required except the opportunities (none is a valid answer). */
export function parseParentQuestionnaire(body: Record<string, unknown>): { ok: true; data: ParentQuestionnaire } | { ok: false; field: string } {
  const firstName = text(body.firstName, 1, NAME_MAX);
  const lastName = text(body.lastName, 1, NAME_MAX);
  const district = text(body.district, 1, DISTRICT_MAX);
  const contactPhone = parsePhone(body.contactPhone);
  const contactEmail = parseContactEmail(body.contactEmail);
  const relation = PARENT_RELATIONS.find((r) => r === body.relation) ?? null;
  const gender = isGender(body.gender) ? body.gender : null;
  const goals = subset(body.goals, FAMILY_GOALS);
  const opportunities = subset(body.opportunities, FAMILY_OPPORTUNITIES);
  const locale = body.locale === undefined || body.locale === null || body.locale === "" ? null : (PARENT_LOCALES.find((l) => l === body.locale) ?? undefined);
  const showPhone = body.showContactPhone ?? false;
  const showEmail = body.showContactEmail ?? false;
  const checks: [string, boolean][] = [
    ["firstName", firstName === null],
    ["lastName", lastName === null],
    ["district", district === null],
    ["contactPhone", !contactPhone],
    ["contactEmail", !contactEmail],
    ["locale", locale === undefined],
    ["relation", relation === null],
    ["gender", gender === null],
    ["goals", goals === null || goals.length === 0],
    ["opportunities", opportunities === null],
    ["showContactPhone", typeof showPhone !== "boolean"],
    ["showContactEmail", typeof showEmail !== "boolean"],
  ];
  const bad = checks.find(([, invalid]) => invalid);
  if (bad || firstName === null || lastName === null || district === null || !contactPhone || !contactEmail || locale === undefined ||
      relation === null || gender === null || !goals || !opportunities || typeof showPhone !== "boolean" || typeof showEmail !== "boolean") {
    return { ok: false, field: bad?.[0] ?? "" };
  }
  return {
    ok: true,
    data: { firstName, lastName, district, contactPhone, contactEmail, showContactPhone: showPhone, showContactEmail: showEmail, relation, gender, goals, opportunities, locale },
  };
}

export function parseOnboarding(role: Role, body: Record<string, unknown>, isCity: (v: unknown) => boolean): Parsed {
  if (!isCity(body.city)) return { ok: false };
  const city = body.city as string;

  // A parent fills in the questionnaire (sent with its first name); otherwise a parent and an individual give only a
  // city here (an individual's optional notes are a separate, consented step).
  if (role === "parent" && body.firstName !== undefined) {
    const q = parseParentQuestionnaire(body);
    return q.ok ? { ok: true, role, data: { city, questionnaire: q.data } } : q;
  }
  if (role === "parent") return { ok: true, role, data: { city } };
  if (role === "individual") {
    if (body.gender === undefined) return { ok: true, role, data: { city } };
    return isGender(body.gender) ? { ok: true, role, data: { city, gender: body.gender } } : { ok: false, field: "gender" };
  }

  if (role === "organization") {
    const name = text(body.name, 1, 160);
    const orgType = (ORG_TYPES as readonly unknown[]).includes(body.orgType) ? (body.orgType as OrganizationInput["orgType"]) : null;
    const audiences = body.audiences === undefined ? null : parseAudiences(body.audiences);
    if (!name || !orgType || (body.audiences !== undefined && !audiences)) return { ok: false };
    return { ok: true, role, data: { name, orgType, city, audiences } };
  }

  if (role === "specialist") {
    // firstName / lastName; an older client sends one displayName, kept as the first name.
    const legacy = body.firstName === undefined && body.lastName === undefined;
    const firstName = text(legacy ? body.displayName : body.firstName, 1, NAME_MAX);
    const lastName = legacy || body.lastName === undefined || body.lastName === "" ? "" : text(body.lastName, 1, NAME_MAX);
    const category = typeof body.category === "string" && SLUG_RE.test(body.category) ? body.category : null;
    const formats = Array.isArray(body.formats) ? [...new Set(body.formats)] : [];
    const priceFrom = int(body.priceFrom, 0, 100_000_000);
    const priceTo = int(body.priceTo, 0, 100_000_000);
    const experienceYears = int(body.experienceYears, 0, 70);
    const ageMin = int(body.ageMin, 0, 18);
    const ageMax = int(body.ageMax, 0, 18);
    const headline = body.headline === undefined || body.headline === "" ? "" : text(body.headline, 1, 200);
    const bio = multilineText(body.bio, BIO_MAX);
    const education = multilineText(body.education, EDUCATION_MAX);
    const workplace = body.workplace === undefined || body.workplace === "" ? "" : text(body.workplace, 0, WORKPLACE_MAX);
    const qualification = multilineText(body.qualification, QUALIFICATION_MAX);
    const birthYear = body.birthYear === undefined || body.birthYear === null || body.birthYear === "" ? null : int(body.birthYear, BIRTH_YEAR_MIN, birthYearMax());
    const showBirthYear = body.showBirthYear === undefined ? false : body.showBirthYear;
    const genderGiven = body.gender !== undefined && body.gender !== null && body.gender !== "";
    const gender = genderGiven && isGender(body.gender) ? body.gender : null;
    const contactPhone = parsePhone(body.contactPhone);
    const contactTelegram = parseTelegram(body.contactTelegram);
    const contactEmail = parseContactEmail(body.contactEmail);
    const shows = [body.showContactPhone, body.showContactTelegram, body.showContactEmail].map((v) => (v === undefined ? false : v));
    const skills = multilineText(body.skills, SKILLS_MAX);
    const interests = multilineText(body.interests, INTERESTS_MAX);
    // In form order: the first invalid field is reported.
    const checks: [string, boolean][] = [
      ["firstName", !firstName],
      ["lastName", lastName === null],
      ["birthYear", birthYear === null && body.birthYear !== undefined && body.birthYear !== null && body.birthYear !== ""],
      ["gender", genderGiven && gender === null],
      ["contactPhone", contactPhone === null],
      ["contactTelegram", contactTelegram === null],
      ["contactEmail", contactEmail === null],
      ["category", !category],
      ["education", education === null],
      ["qualification", qualification === null],
      ["skills", skills === null],
      ["experienceYears", experienceYears === null],
      ["workplace", workplace === null],
      ["interests", interests === null],
      ["formats", formats.length === 0 || !formats.every((f) => f === "online" || f === "offline")],
      ["priceFrom", priceFrom === null],
      ["priceTo", priceTo === null || (priceFrom !== null && priceTo < priceFrom)],
      ["ageMin", ageMin === null],
      ["ageMax", ageMax === null || (ageMin !== null && ageMax < ageMin)],
      ["headline", headline === null],
      ["bio", bio === null],
      ["", typeof showBirthYear !== "boolean" || !shows.every((v) => typeof v === "boolean")],
    ];
    const bad = checks.find(([, invalid]) => invalid);
    if (
      bad || !firstName || lastName === null || !category || headline === null || bio === null || education === null ||
      workplace === null || qualification === null || priceFrom === null || priceTo === null || experienceYears === null ||
      ageMin === null || ageMax === null || typeof showBirthYear !== "boolean" || contactPhone === null ||
      contactTelegram === null || contactEmail === null || skills === null || interests === null
    ) {
      return bad?.[0] ? { ok: false, field: bad[0] } : { ok: false };
    }
    return {
      ok: true,
      role,
      data: {
        displayName: lastName ? `${firstName} ${lastName}` : firstName, firstName, lastName,
        birthYear, showBirthYear: birthYear !== null && showBirthYear, gender,
        contactPhone, contactTelegram, contactEmail, skills, interests,
        showContactPhone: shows[0] === true && contactPhone !== "",
        showContactTelegram: shows[1] === true && contactTelegram !== "",
        showContactEmail: shows[2] === true && contactEmail !== "",
        category, city, formats: formats as SpecialistInput["formats"],
        priceFrom, priceTo, experienceYears, ageMin, ageMax, headline, bio, education, workplace, qualification,
      },
    };
  }

  return { ok: false }; // moderators / administrators have no self-service profile
}
