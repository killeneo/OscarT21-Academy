// The administrator's card of one user (ADR 0009). Server-only. Data minimisation: no verification documents, no
// children's details (only how many child records exist), no request texts or contacts. Every view is recorded in
// audit_events (`user.profile_view`) with the acting administrator.
import { db } from "@/lib/auth/db";
import { isUuid } from "@/lib/requests/validate";
import { isPersonRole, PROFESSIONAL_ROLES, type AccountKind, type PersonRole } from "@/lib/auth/roles";
import type { UserStatus } from "./validate";

export type UserCard = {
  id: string;
  email: string | null;
  displayName: string;
  accountKind: AccountKind;
  roles: PersonRole[];
  status: UserStatus;
  emailVerified: boolean;
  createdAt: Date;
  locale: string | null;
  /** Clients (`client` or `parent`): how many child records and requests (no contents). */
  parent: { children: number; requestsSent: number } | null;
  /** Professionals: the public profile fields and counters. */
  specialist: {
    profileId: string;
    displayName: string;
    category: string;
    categoryName: Record<string, string>;
    city: string;
    headline: string;
    formats: string[];
    priceFrom: number;
    priceTo: number;
    experienceYears: number;
    ageMin: number;
    ageMax: number;
    verificationStatus: string;
    isPublished: boolean;
    services: number;
    requestsReceived: number;
  } | null;
  /** Organization accounts: the organization's name and moderation status. */
  organization: { id: string; name: string; status: string } | null;
};

/** Reads a user's card and records the view. Null for an unknown or malformed id (nothing is recorded then). */
export async function getUserCard(adminId: string, userId: string): Promise<UserCard | null> {
  if (!isUuid(userId)) return null;
  const id = userId.toLowerCase();
  const { rows } = await db().query(
    `SELECT id, email, display_name, account_kind, status, email_verified_at IS NOT NULL AS email_verified, created_at, locale,
            ARRAY(SELECT r.role::text FROM user_roles r WHERE r.user_id = users.id ORDER BY r.role) AS roles
       FROM users WHERE id = $1`,
    [id],
  );
  const u = rows[0];
  if (!u) return null;

  let parent: UserCard["parent"] = null;
  let specialist: UserCard["specialist"] = null;
  let organization: UserCard["organization"] = null;

  const roles: PersonRole[] = (u.roles ?? []).filter(isPersonRole);
  if (roles.includes("parent") || roles.includes("client")) {
    const r = await db().query<{ children: number; requests: number }>(
      `SELECT (SELECT count(*)::int FROM child_profiles WHERE parent_user_id = $1) AS children,
              (SELECT count(*)::int FROM service_requests WHERE parent_user_id = $1) AS requests`,
      [id],
    );
    parent = { children: r.rows[0]?.children ?? 0, requestsSent: r.rows[0]?.requests ?? 0 };
  }
  if (roles.some((r) => (PROFESSIONAL_ROLES as readonly string[]).includes(r))) {
    const r = await db().query(
      `SELECT p.id, p.display_name, p.category, c.name AS category_name, p.city, p.headline, p.formats, p.price_from, p.price_to,
              p.experience_years, p.age_min, p.age_max, p.verification_status, p.is_published,
              (SELECT count(*)::int FROM specialist_services s WHERE s.specialist_profile_id = p.id) AS services,
              (SELECT count(*)::int FROM service_requests q WHERE q.specialist_profile_id = p.id) AS requests
         FROM specialist_profiles p JOIN specialist_categories c ON c.slug = p.category
        WHERE p.user_id = $1`,
      [id],
    );
    const p = r.rows[0];
    if (p)
      specialist = {
        profileId: p.id,
        displayName: p.display_name,
        category: p.category,
        categoryName: p.category_name ?? {},
        city: p.city,
        headline: p.headline,
        formats: p.formats ?? [],
        priceFrom: p.price_from,
        priceTo: p.price_to,
        experienceYears: p.experience_years,
        ageMin: p.age_min,
        ageMax: p.age_max,
        verificationStatus: p.verification_status,
        isPublished: p.is_published,
        services: p.services,
        requestsReceived: p.requests,
      };
  }
  if (u.account_kind === "organization") {
    const r = await db().query<{ id: string; name: string; status: string }>(
      "SELECT id, name, status::text AS status FROM organizations WHERE owner_user_id = $1 ORDER BY created_at LIMIT 1",
      [id],
    );
    organization = r.rows[0] ?? null;
  }

  await db().query("INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, 'user.profile_view', $2, $3)", [
    adminId,
    id,
    { accountKind: u.account_kind },
  ]);

  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    accountKind: u.account_kind,
    roles,
    status: u.status,
    emailVerified: u.email_verified,
    createdAt: u.created_at,
    locale: u.locale,
    parent,
    specialist,
    organization,
  };
}
