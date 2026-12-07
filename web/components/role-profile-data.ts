// Server-only module (database access); imported from server components only.
import { isProfessional, isOrganization, profileKind } from "@/lib/auth/roles";
import { db } from "@/lib/auth/db";
import type { SessionUser } from "@/lib/auth/session";
import type { Locale } from "@/lib/i18n";
import { listCategories } from "@/lib/search/specialists";
import type { OnboardingInitial, ProfileLock } from "./onboarding-form";
import type { ParentInitial } from "./parent-questionnaire";

const EMPTY: OnboardingInitial = {
  city: "", displayName: "", orgName: "", orgType: "", audiences: [], category: "", formats: [],
  priceFrom: "", priceTo: "", experienceYears: "", ageMin: "", ageMax: "", headline: "", bio: "",
  education: "", workplace: "", qualification: "", firstName: "", lastName: "", birthYear: "", showBirthYear: false, gender: "",
  contactPhone: "", contactTelegram: "", contactEmail: "", showContactPhone: false, showContactTelegram: false, showContactEmail: false, skills: "", interests: "", photo: "none",
};

export type RoleProfileData = {
  initial: OnboardingInitial;
  lock: ProfileLock;
  categories: { slug: string; name: string }[];
  /** Id of the own specialist profile, for the "view as others see it" link. */
  specialistProfileId: string | null;
  /** The parent questionnaire, for an account whose questionnaire is the parent one. */
  parent: ParentInitial | null;
};

/** The own parent questionnaire; before it is saved, the name, e-mail and city of the account are offered. */
async function loadParent(user: SessionUser, city: string): Promise<ParentInitial> {
  const { rows } = await db().query(
    `SELECT p.first_name, p.last_name, p.district, p.contact_phone, p.contact_email, p.show_contact_phone, p.show_contact_email,
            p.relation, p.goals, p.opportunities, u.locale, u.gender
       FROM users u LEFT JOIN parent_profiles p ON p.user_id = u.id WHERE u.id = $1`,
    [user.id],
  );
  const r = rows[0] ?? {};
  const [first, ...rest] = user.displayName.trim().split(/\s+/);
  return {
    firstName: r.first_name ?? (first ?? "").slice(0, 60),
    lastName: r.last_name ?? rest.join(" ").slice(0, 60),
    city,
    district: r.district ?? "",
    contactPhone: r.contact_phone ?? "",
    contactEmail: r.contact_email ?? user.email ?? "",
    showContactPhone: r.show_contact_phone ?? false,
    showContactEmail: r.show_contact_email ?? false,
    relation: r.relation ?? "",
    gender: r.gender ?? "",
    goals: r.goals ?? [],
    opportunities: r.opportunities ?? [],
    locale: r.locale ?? "",
  };
}

/** The signed-in user's own role profile, as the onboarding and settings forms edit it. Only the own rows are read. */
export async function loadRoleProfile(user: SessionUser, lang: Locale): Promise<RoleProfileData> {
  // Before a profile exists, the account name is offered split at its first space ("Aziz Testov" → first, last).
  const [first, ...rest] = user.displayName.trim().split(/\s+/);
  const initial: OnboardingInitial = { ...EMPTY, displayName: user.displayName, firstName: (first ?? "").slice(0, 60), lastName: rest.join(" ").slice(0, 60) };
  let lock: ProfileLock = "none";
  let specialistProfileId: string | null = null;
  const u = await db().query<{ city: string | null; gender: string | null }>("SELECT city, gender FROM users WHERE id = $1", [user.id]);
  initial.city = u.rows[0]?.city ?? "";
  initial.gender = u.rows[0]?.gender ?? "";

  if (isOrganization(user)) {
    const o = await db().query<{ name: string; org_type: string; city: string; audiences: OnboardingInitial["audiences"] }>(
      "SELECT name, org_type, city, audiences FROM organizations WHERE owner_user_id = $1",
      [user.id],
    );
    if (o.rows[0]) Object.assign(initial, { orgName: o.rows[0].name, orgType: o.rows[0].org_type, city: o.rows[0].city, audiences: o.rows[0].audiences });
  }

  let categories: { slug: string; name: string }[] = [];
  if (isProfessional(user)) {
    categories = (await listCategories()).map((c) => ({ slug: c.slug, name: c.name[lang] ?? c.name.ru }));
    const s = await db().query(
      `SELECT id, display_name, category, city, formats, price_from, price_to, experience_years, age_min, age_max,
              headline, bio, education, workplace, qualification, verification_status, first_name, last_name,
              birth_year, show_birth_year, gender, contact_phone, contact_telegram, contact_email, skills, interests,
              show_contact_phone, show_contact_telegram, show_contact_email,
              photo_id IS NOT NULL AS has_photo, photo_pending_id IS NOT NULL AS has_pending_photo
         FROM specialist_profiles WHERE user_id = $1`,
      [user.id],
    );
    const row = s.rows[0];
    if (row) {
      specialistProfileId = row.id;
      Object.assign(initial, {
        displayName: row.display_name, category: row.category, city: row.city, formats: row.formats,
        priceFrom: String(row.price_from), priceTo: String(row.price_to), experienceYears: String(row.experience_years),
        ageMin: String(row.age_min), ageMax: String(row.age_max), headline: row.headline, bio: row.bio,
        education: row.education, workplace: row.workplace, qualification: row.qualification,
        firstName: row.first_name, lastName: row.last_name, birthYear: row.birth_year === null ? "" : String(row.birth_year),
        showBirthYear: row.show_birth_year, gender: row.gender ?? initial.gender, contactPhone: row.contact_phone, contactTelegram: row.contact_telegram,
        contactEmail: row.contact_email, skills: row.skills, interests: row.interests,
        showContactPhone: row.show_contact_phone, showContactTelegram: row.show_contact_telegram, showContactEmail: row.show_contact_email,
        photo: row.has_pending_photo ? "pending" : row.has_photo ? "approved" : "none",
        profileId: row.id,
      });
      // A category hidden later stays selectable for the profile that already uses it.
      if (!categories.some((c) => c.slug === row.category)) {
        const own = (await listCategories({ includeHidden: true })).find((c) => c.slug === row.category);
        if (own) categories.push({ slug: own.slug, name: own.name[lang] ?? own.name.ru });
      }
      const status: string = row.verification_status;
      lock = status === "rejected" || status === "blocked" ? "full" : status === "draft" || status === "needs_documents" ? "none" : "partial";
    }
  }
  const parent = profileKind(user) === "parent" ? await loadParent(user, initial.city) : null;
  return { initial, lock, categories, specialistProfileId, parent };
}
