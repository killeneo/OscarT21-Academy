import { professionalRolesSql } from "@/lib/auth/role-sql";
import { isPersonRole, type PersonRole } from "@/lib/auth/roles";
import { db } from "@/lib/auth/db";
import { storedAvailability } from "@/lib/cabinet/availability";
import { MAX_COMPARE } from "@/lib/compare/store";
import { CELL, TZ_OFFSETS, WEEK, cells, cellsToRanges, subtract, toUtc } from "@/lib/lessons/schedule";
import { PAGE_SIZE, type SearchFilters } from "./params";
import { everyWordMatches, relevance } from "./sql";

export type SpecialistCard = {
  id: string;
  displayName: string;
  category: string;
  categoryName: Record<string, string>;
  headline: string;
  city: string;
  formats: string[];
  priceFrom: number;
  priceTo: number;
  experienceYears: number;
  ageMin: number;
  ageMax: number;
  ratingAvg: number;
  reviewsCount: number;
  verified: boolean;
  isDemo: boolean;
  /** The owner's professional roles (ADR 0013), in list order; empty for demo profiles. Never disability data. */
  roles: PersonRole[];
  /** Picks the illustrated figure shown in place of a photo; null when not given. */
  gender: "male" | "female" | null;
};

export type Category = { slug: string; name: Record<string, string> };

export type SearchResult = { items: SpecialistCard[]; total: number; page: number; pageCount: number };

/**
 * Specialist categories in display order. By default only the active ones (what new profiles, requests and filters
 * may use); `includeHidden` also returns hidden ones, for showing the names of existing profiles and requests.
 */
export async function listCategories({ includeHidden = false }: { includeHidden?: boolean } = {}): Promise<Category[]> {
  const { rows } = await db().query<Category>(
    `SELECT slug, name FROM specialist_categories ${includeHidden ? "" : "WHERE is_active"} ORDER BY sort_order, slug`,
  );
  return rows;
}

/** Profiles of suspended accounts are never shown; demo rows have no owner. */
const OWNER_ACTIVE = "NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = p.user_id AND ou.status <> 'active')";

// Whitelisted ORDER BY fragments: user input never reaches the SQL text.
// Verified profiles are never ranked above others by anything except the explicit sort (no paid placement).
const ORDER: Record<SearchFilters["sort"], string> = {
  popular: "p.popularity DESC, p.rating_avg DESC, p.id",
  rating: "p.rating_avg DESC, p.reviews_count DESC, p.id",
  priceAsc: "p.price_from ASC, p.rating_avg DESC, p.id",
  priceDesc: "p.price_to DESC, p.rating_avg DESC, p.id",
};

// Searched fields. `?` is the word's LIKE patterns (see sql.ts). NAME ranks highest, WEAK next; MORE only matches.
const NAME = ["p.display_name ILIKE ANY(?)"];
const WEAK = [
  "p.headline ILIKE ANY(?)",
  "c.name->>'ru' ILIKE ANY(?)", "c.name->>'uz' ILIKE ANY(?)", "c.name->>'en' ILIKE ANY(?)",
  "c.name->>'uz-cyrl' ILIKE ANY(?)", "c.name->>'kaa' ILIKE ANY(?)",
  "c.name->>'ky' ILIKE ANY(?)", "c.name->>'kk' ILIKE ANY(?)",
];
const MORE = [
  "p.bio ILIKE ANY(?)",
  "p.education ILIKE ANY(?)",
  "EXISTS (SELECT 1 FROM specialist_services sv WHERE sv.specialist_profile_id = p.id AND sv.title ILIKE ANY(?))",
];

/** A parent's own child as an option of the "fits the child's schedule" filter. */
export type ScheduleChild = { id: string; label: string; hasSchedule: boolean; hasNeeds: boolean };

/**
 * The session parent's own children for the schedule filter, with each child's free time as UTC week cells
 * (lib/lessons/schedule.ts): the weekly schedule minus cells already booked for that child. Only rows with
 * `parent_user_id = userId` are read, so another family's child id is never resolved. The cells stay on the server.
 */
export async function scheduleChildren(userId: string): Promise<(ScheduleChild & { freeCells: number[]; needs: string[] })[]> {
  const [kids, holds] = await Promise.all([
    db().query<{ id: string; label: string; slots: unknown; tz: unknown; needs: string[] }>(
      "SELECT id, label, needs, availability AS slots, availability_tz AS tz FROM child_profiles WHERE parent_user_id = $1 ORDER BY created_at, id",
      [userId],
    ),
    db().query<{ child_id: string; cell: number }>(
      "SELECT h.child_id, h.cell FROM lesson_slot_holds h JOIN child_profiles k ON k.id = h.child_id WHERE k.parent_user_id = $1",
      [userId],
    ),
  ]);
  return kids.rows.map((k) => {
    const av = storedAvailability(k.slots, k.tz);
    const busy = holds.rows.filter((h) => h.child_id === k.id).map((h) => h.cell);
    const freeCells = cells(subtract(toUtc(av.slots, av.timezone), cellsToRanges(busy)));
    // "Other" is free text and cannot be matched against a specialist's list, so it is left out.
    const needs = k.needs.filter((n) => n !== "other");
    return { id: k.id, label: k.label, hasSchedule: av.slots.length > 0, hasNeeds: needs.length > 0, freeCells, needs };
  });
}

/**
 * The specialist's weekly free time meets one of the wanted cells (30 minutes, UTC week cells like lesson_slot_holds)
 * and that cell is not booked for the specialist yet. Stored slots are on the 30-minute grid and the zone offsets are
 * multiples of 30, so every cell is whole. `offsets` is TZ_OFFSETS as JSON; unknown zones count as Tashkent, like
 * `offsetOf`.
 */
const fitsSchedule = (offsets: string, wanted: string) => `EXISTS (
  SELECT 1
    FROM jsonb_array_elements(p.availability) s
   CROSS JOIN LATERAL generate_series(((s->>'day')::int - 1) * 1440 + (s->>'start')::int,
                                      ((s->>'day')::int - 1) * 1440 + (s->>'end')::int - ${CELL}, ${CELL}) t
   CROSS JOIN LATERAL (SELECT ((((t - COALESCE((${offsets}::jsonb ->> p.availability_tz)::int, 300)) % ${WEEK}) + ${WEEK}) % ${WEEK}) / ${CELL} AS cell) u
   WHERE u.cell = ANY(${wanted}::int[])
     AND NOT EXISTS (SELECT 1 FROM lesson_slot_holds h WHERE h.specialist_profile_id = p.id AND h.cell = u.cell))`;

/**
 * Only published profiles are ever returned. All user input is bound as parameters. `childCells` (free cells of a
 * child the caller has already checked belongs to the viewer) keeps only specialists whose free time meets them.
 * `needSets` (each a child's listed needs, same check) keeps only specialists who ticked every need of at least one set.
 */
export async function searchSpecialists(f: SearchFilters, childCells: number[] | null = null, needSets: string[][] | null = null): Promise<SearchResult> {
  const where: string[] = ["p.is_published", OWNER_ACTIVE];
  const args: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    args.push(value);
    where.push(sql.replace("?", `$${args.length}`));
  };

  // Every word of the query must be found somewhere (name, headline, about, education, category in any language, or the
  // title of one of the specialist's services), also in the other script: "логопед Алия", "logoped Aliya".
  const match = everyWordMatches(f.q, [...NAME, ...WEAK, ...MORE], args);
  if (match) where.push(`(${match})`);
  if (f.category) add("p.category = ?", f.category);
  if (f.city) add("p.city = ?", f.city);
  if (f.format) add("? = ANY(p.formats)", f.format);
  if (f.age !== null) {
    args.push(f.age);
    where.push(`p.age_min <= $${args.length} AND p.age_max >= $${args.length}`);
  }
  // Price ranges overlap: the specialist's [price_from, price_to] intersects the requested [min, max].
  if (f.priceMin !== null) add("p.price_to >= ?", f.priceMin);
  if (f.priceMax !== null) add("p.price_from <= ?", f.priceMax);
  if (f.minRating !== null) add("p.rating_avg >= ?", f.minRating);
  if (f.verifiedOnly) where.push("p.verification_status = 'confirmed'");
  if (childCells !== null) {
    args.push(JSON.stringify(TZ_OFFSETS), childCells);
    where.push(fitsSchedule(`$${args.length - 1}`, `$${args.length}`));
  }

  if (needSets !== null && needSets.length > 0) {
    const any = needSets.map((set) => {
      args.push(set);
      return `p.child_needs @> $${args.length}::text[]`;
    });
    where.push(`(${any.join(" OR ")})`);
  }

  // With a query and the default sort, the best matches come first (name over headline and category), then popularity.
  const score = f.q && f.sort === "popular" ? relevance(f.q, NAME, WEAK, args) : null;
  const orderBy = score ? `(${score}) DESC, ${ORDER.popular}` : ORDER[f.sort];

  const offset = (f.page - 1) * PAGE_SIZE;
  args.push(PAGE_SIZE, offset);
  const limitArg = `$${args.length - 1}`;
  const offsetArg = `$${args.length}`;

  const { rows } = await db().query(
    `SELECT p.id, p.display_name, p.category, c.name AS category_name, p.headline, p.city, p.formats,
            p.price_from, p.price_to, p.experience_years, p.age_min, p.age_max,
            p.rating_avg::float8 AS rating_avg, p.reviews_count, p.verification_status, p.is_demo, p.gender,
            ${professionalRolesSql("p.user_id")} AS roles,
            count(*) OVER() AS total
       FROM specialist_profiles p
       JOIN specialist_categories c ON c.slug = p.category
      WHERE ${where.join(" AND ")}
      ORDER BY ${orderBy}
      LIMIT ${limitArg} OFFSET ${offsetArg}`,
    args,
  );

  const total = rows[0] ? Number(rows[0].total) : 0;
  return {
    total,
    page: f.page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    items: rows.map(toCard),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a pg row with the columns selected above
function toCard(r: any): SpecialistCard {
  return {
    id: r.id,
    displayName: r.display_name,
    category: r.category,
    categoryName: r.category_name,
    headline: r.headline,
    city: r.city,
    formats: r.formats,
    priceFrom: r.price_from,
    priceTo: r.price_to,
    experienceYears: r.experience_years,
    ageMin: r.age_min,
    ageMax: r.age_max,
    ratingAvg: r.rating_avg,
    reviewsCount: r.reviews_count,
    verified: r.verification_status === "confirmed",
    isDemo: r.is_demo,
    roles: (r.roles ?? []).filter(isPersonRole),
    gender: r.gender === "male" || r.gender === "female" ? r.gender : null,
  };
}

export type SpecialistProfile = SpecialistCard & {
  bio: string;
  /** Education as the specialist stated it (checked by the moderator against the documents, which stay private). */
  education: string;
  /** Child needs the specialist works with (fixed list), shown on the profile. */
  childNeeds: string[];
  skills: string;
  interests: string;
  /** Only when the specialist chose to show it. */
  birthYear: number | null;
  /** Contacts the specialist chose to show (each has its own switch); every signed-in user sees those. */
  contacts: { phone: string; telegram: string; email: string };
  /** An approved photo exists (served by /api/specialists/[id]/photo). */
  hasPhoto: boolean;
  /** Visible in the catalog. An owner may look at their own profile before that (preview). */
  isPublished: boolean;
  isOwn: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One specialist profile for the profile page. Only published profiles are returned, except the viewer's own
 * (preview). Never selects the owner's user id or anything from the users table; the only contacts are the public
 * ones the specialist typed into the questionnaire.
 */
export async function getSpecialistProfile(id: string, viewerId: string): Promise<SpecialistProfile | null> {
  if (!UUID_RE.test(id)) return null;
  const { rows } = await db().query(
    `SELECT p.id, p.display_name, p.category, c.name AS category_name, p.headline, p.bio, p.education, p.city, p.formats,
            p.price_from, p.price_to, p.experience_years, p.age_min, p.age_max,
            p.rating_avg::float8 AS rating_avg, p.reviews_count, p.verification_status, p.is_demo, p.gender,
            ${professionalRolesSql("p.user_id")} AS roles, p.is_published, p.child_needs, p.skills, p.interests,
            CASE WHEN p.show_birth_year THEN p.birth_year END AS birth_year,
            CASE WHEN p.show_contact_phone THEN p.contact_phone ELSE '' END AS contact_phone,
            CASE WHEN p.show_contact_telegram THEN p.contact_telegram ELSE '' END AS contact_telegram,
            CASE WHEN p.show_contact_email THEN p.contact_email ELSE '' END AS contact_email,
            p.photo_id IS NOT NULL AS has_photo,
            (p.user_id IS NOT NULL AND p.user_id = $2::uuid) AS is_own
       FROM specialist_profiles p
       JOIN specialist_categories c ON c.slug = p.category
      WHERE p.id = $1::uuid AND ((p.is_published AND ${OWNER_ACTIVE}) OR p.user_id = $2::uuid)`,
    [id, viewerId],
  );
  const r = rows[0];
  return r
    ? {
        ...toCard(r), bio: r.bio, education: r.education, childNeeds: r.child_needs, isPublished: r.is_published, isOwn: r.is_own,
        skills: r.skills, interests: r.interests, birthYear: r.birth_year ?? null,
        contacts: { phone: r.contact_phone, telegram: r.contact_telegram, email: r.contact_email }, hasPhoto: r.has_photo,
      }
    : null;
}

/** Id of the viewer's own specialist profile (for "view my profile" links), or null. */
export async function ownSpecialistProfileId(userId: string): Promise<string | null> {
  const { rows } = await db().query<{ id: string }>("SELECT id FROM specialist_profiles WHERE user_id = $1", [userId]);
  return rows[0]?.id ?? null;
}

export type CompareSpecialist = SpecialistCard & {
  servicesCount: number;
  /** Cheapest listed service, or null when the profile has no services. */
  minServicePrice: number | null;
};

/**
 * Specialists for the comparison page, in the order of `ids`. Same visibility rule as the catalog: only published
 * profiles of active owners; unknown, hidden and malformed ids are silently dropped. Never selects contact data.
 */
export async function getSpecialistsForCompare(ids: string[]): Promise<CompareSpecialist[]> {
  const wanted = [...new Set(ids.filter((id) => UUID_RE.test(id)).map((id) => id.toLowerCase()))].slice(0, MAX_COMPARE);
  if (wanted.length === 0) return [];
  const { rows } = await db().query(
    `SELECT p.id, p.display_name, p.category, c.name AS category_name, p.headline, p.city, p.formats,
            p.price_from, p.price_to, p.experience_years, p.age_min, p.age_max,
            p.rating_avg::float8 AS rating_avg, p.reviews_count, p.verification_status, p.is_demo, p.gender,
            ${professionalRolesSql("p.user_id")} AS roles,
            (SELECT count(*)::int FROM specialist_services s WHERE s.specialist_profile_id = p.id) AS services_count,
            (SELECT min(s.price) FROM specialist_services s WHERE s.specialist_profile_id = p.id) AS min_service_price
       FROM specialist_profiles p
       JOIN specialist_categories c ON c.slug = p.category
      WHERE p.id = ANY($1::uuid[]) AND p.is_published AND ${OWNER_ACTIVE}`,
    [wanted],
  );
  const byId = new Map(
    rows.map((r) => [String(r.id).toLowerCase(), { ...toCard(r), servicesCount: r.services_count, minServicePrice: r.min_service_price ?? null }]),
  );
  return wanted.flatMap((id) => byId.get(id) ?? []);
}

export type ScheduleState = "free" | "busy" | "off";
/** A specialist's week for the profile: `days[d]` has 48 half-hour states of ISO weekday d + 1, in `timezone`. */
export type PublicSchedule = { timezone: string; days: ScheduleState[][] };

const HALF_HOURS = 48;

/**
 * When a published specialist can take lessons: their weekly free time, with the half-hours already booked marked
 * "busy". Only the bare state of each half-hour is returned: who booked it, the child and the lesson are never read.
 * Same visibility rule as the profile page (the caller has checked the profile is visible to the viewer).
 */
export async function getPublicSchedule(profileId: string): Promise<PublicSchedule | null> {
  if (!UUID_RE.test(profileId)) return null;
  const [prof, holds] = await Promise.all([
    db().query<{ slots: unknown; tz: unknown }>("SELECT availability AS slots, availability_tz AS tz FROM specialist_profiles WHERE id = $1::uuid", [profileId]),
    db().query<{ cell: number }>("SELECT DISTINCT cell FROM lesson_slot_holds WHERE specialist_profile_id = $1::uuid", [profileId]),
  ]);
  if (!prof.rows[0]) return null;
  const av = storedAvailability(prof.rows[0].slots, prof.rows[0].tz);
  const days: ScheduleState[][] = Array.from({ length: 7 }, () => Array<ScheduleState>(HALF_HOURS).fill("off"));
  for (const s of av.slots) {
    for (let t = s.start; t < s.end; t += CELL) days[s.day - 1][t / CELL] = "free";
  }
  const off = TZ_OFFSETS[av.timezone] ?? 300;
  for (const { cell } of holds.rows) {
    const local = (((cell * CELL + off) % WEEK) + WEEK) % WEEK;
    const day = Math.floor(local / 1440);
    days[day][Math.floor((local % 1440) / CELL)] = "busy";
  }
  return { timezone: av.timezone, days };
}
