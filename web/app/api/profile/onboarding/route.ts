import { db } from "@/lib/auth/db";
import type { PoolClient } from "pg";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { BADGES_CONSENT_VERSION } from "@/lib/auth/config";
import { parsePersonRoles, profileKind } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { isCity } from "@/lib/geo";
import { parseBadges } from "@/lib/profile/badges";
import { setOwnBadges } from "@/lib/profile/badges-service";
import { changeRolesIn } from "@/lib/profile/roles-service";
import { parseOnboarding } from "@/lib/profile/validate";
import { canEditOrganization, statusAfterEdit, type OrgStatus } from "@/lib/cabinet/validate";

/**
 * Saves the profile questionnaire after registration. Which one (organization, professional, client) always comes
 * from the server-side session,
 * never from the request body. Verification status is never taken from the client: this route only saves the
 * specialist questionnaire (a new one as a draft, an existing one keeps its status). Sending it for review, with the
 * documents, is POST /api/verification/submit; confirming it is the moderator's job. Creating an organization
 * requires a confirmed e-mail. Also used by the settings page: once a specialist profile is in review or confirmed,
 * only its service details (headline, about, city, formats, prices, ages, contacts, skills, interests, birth year) can
 * change; a rejected or blocked profile cannot be edited here.
 *
 * The specialist questionnaire may also carry `roles` (the person's roles, as POST /api/profile/roles) and `badges`
 * (features, ways of communicating and conditions, with their consent, as POST /api/profile/badges). Both are saved in
 * the same transaction as the profile: if a role cannot be removed (open requests), nothing is saved.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!(await allow(`onboarding:user:${user.id}`, 120, 3600))) return fail("rate_limited", 429);

    const body = await readJson(req);
    if (!body) return fail("invalid_input", 400);
    // Which questionnaire comes from the session's kind and roles (ADR 0013), never from the body.
    const kind = profileKind(user);
    if (!kind) return fail("forbidden", 403);
    const parsed = parseOnboarding(kind, body, isCity);
    if (!parsed.ok) return fail("invalid_input", 400, "field" in parsed && parsed.field ? { field: parsed.field } : undefined);
    // Roles and badges ride along with the specialist questionnaire only; absent means "leave as they are".
    const roles = parsed.role === "specialist" && body.roles !== undefined ? parsePersonRoles(body.roles) : undefined;
    if (roles === null) return fail(Array.isArray(body.roles) && body.roles.length === 0 ? "roles_required" : "invalid_input", 400);
    const badges = parsed.role === "specialist" && body.badges !== undefined ? parseBadges(body.badges, { forChild: false }) : undefined;
    if (badges === null) return fail("invalid_input", 400);

    // Anyone can sign up with someone else's address, so steps that put a profile in front of moderators or other
    // people need a confirmed e-mail: creating an organization here, sending a specialist profile for review in
    // /api/verification/submit. Accounts without an e-mail (Telegram) have no address to impersonate.
    const unverified = user.email !== null && !user.emailVerified;
    if (unverified && parsed.role === "organization") {
      return fail("email_unverified", 403);
    }

    const client = await db().connect();
    try {
      await client.query("BEGIN");

      if (parsed.role === "parent" && parsed.data.questionnaire) {
        // The parent questionnaire: own rows only. At least one child (added in the same page) is asked for.
        const q = parsed.data.questionnaire;
        const kids = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM child_profiles WHERE parent_user_id = $1", [user.id]);
        if ((kids.rows[0]?.n ?? 0) === 0) {
          await client.query("ROLLBACK");
          return fail("children_required", 400);
        }
        await client.query(
          `INSERT INTO parent_profiles (user_id, first_name, last_name, district, contact_phone, contact_email, show_contact_phone,
                                        show_contact_email, relation, goals, opportunities)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (user_id) DO UPDATE SET first_name = $2, last_name = $3, district = $4, contact_phone = $5, contact_email = $6,
             show_contact_phone = $7, show_contact_email = $8, relation = $9, goals = $10, opportunities = $11, updated_at = now()`,
          [user.id, q.firstName, q.lastName, q.district, q.contactPhone, q.contactEmail, q.showContactPhone, q.showContactEmail,
           q.relation, q.goals, q.opportunities],
        );
        await client.query(
          "UPDATE users SET city = $2, display_name = $3, locale = coalesce($4, locale), gender = $5, updated_at = now() WHERE id = $1",
          [user.id, parsed.data.city, `${q.firstName} ${q.lastName}`.slice(0, 80), q.locale, q.gender],
        );
        await syncSpecialistGender(client, user.id, q.gender);
      } else if (parsed.role === "parent" || parsed.role === "individual") {
        const gender = parsed.data.gender ?? null;
        await client.query("UPDATE users SET city = $2, gender = coalesce($3, gender), updated_at = now() WHERE id = $1", [user.id, parsed.data.city, gender]);
        if (gender) await syncSpecialistGender(client, user.id, gender);
      } else if (parsed.role === "organization") {
        const d = parsed.data;
        // Same rules as the organization cabinet: a blocked profile is locked, and an approved one whose name or type
        // changes goes back to review.
        const cur = await client.query<{ status: OrgStatus; name: string; org_type: string }>(
          "SELECT status, name, org_type FROM organizations WHERE owner_user_id = $1 FOR UPDATE",
          [user.id],
        );
        const row = cur.rows[0];
        if (row && !canEditOrganization(row.status)) {
          await client.query("ROLLBACK");
          return fail("profile_locked", 409);
        }
        const status = row ? statusAfterEdit(row.status, row.name !== d.name || row.org_type !== d.orgType) : "draft";
        await client.query(
          `INSERT INTO organizations (owner_user_id, name, org_type, city, audiences) VALUES ($1, $2, $3, $4, coalesce($6::text[], '{}'))
           ON CONFLICT (owner_user_id) DO UPDATE SET name = $2, org_type = $3, city = $4, status = $5::organization_status,
             audiences = coalesce($6::text[], organizations.audiences),
             submitted_at = CASE WHEN $5::organization_status = 'pending' AND organizations.status <> 'pending' THEN now() ELSE organizations.submitted_at END,
             updated_at = now()`,
          [user.id, d.name, d.orgType, d.city, status, d.audiences],
        );
        await client.query("UPDATE users SET city = $2, updated_at = now() WHERE id = $1", [user.id, d.city]);
      } else {
        const d = parsed.data;
        const existing = await client.query<{ verification_status: string }>(
          "SELECT verification_status FROM specialist_profiles WHERE user_id = $1 FOR UPDATE",
          [user.id],
        );
        const status = existing.rows[0]?.verification_status;
        if (status === "rejected" || status === "blocked") {
          await client.query("ROLLBACK");
          return fail("profile_locked", 409);
        }
        if (status && status !== "draft" && status !== "needs_documents") {
          // In review or confirmed: what verification is based on (name, specialization, experience, education,
          // workplace, qualification) stays as
          // reviewed, and the status and publication are untouched. Service details can still be kept up to date.
          await client.query(
            `UPDATE specialist_profiles SET headline = $2, bio = $3, city = $4, formats = $5, price_from = $6,
                    price_to = $7, age_min = $8, age_max = $9, birth_year = $10, show_birth_year = $11,
                    contact_phone = $12, contact_telegram = $13, contact_email = $14, skills = $15, interests = $16,
                    show_contact_phone = $17, show_contact_telegram = $18, show_contact_email = $19,
                    gender = COALESCE($20, gender), updated_at = now()
              WHERE user_id = $1`,
            [user.id, d.headline, d.bio, d.city, d.formats, d.priceFrom, d.priceTo, d.ageMin, d.ageMax, d.birthYear,
             d.showBirthYear, d.contactPhone, d.contactTelegram, d.contactEmail, d.skills, d.interests,
             d.showContactPhone, d.showContactTelegram, d.showContactEmail, d.gender],
          );
        } else {
          // A hidden category cannot be chosen anew; a profile that already has it may keep it.
          const cat = await client.query<{ is_active: boolean }>("SELECT is_active FROM specialist_categories WHERE slug = $1", [d.category]);
          const current = await client.query<{ category: string }>("SELECT category FROM specialist_profiles WHERE user_id = $1", [user.id]);
          if (!cat.rows[0] || (!cat.rows[0].is_active && current.rows[0]?.category !== d.category)) {
            await client.query("ROLLBACK");
            return fail("invalid_input", 400);
          }
          // Draft or "more documents needed": everything can change, the status stays as it is.
          await client.query(
            `INSERT INTO specialist_profiles
               (user_id, display_name, category, headline, bio, city, formats, price_from, price_to,
                experience_years, age_min, age_max, education, workplace, qualification, first_name, last_name,
                birth_year, show_birth_year, contact_phone, contact_telegram, contact_email, skills, interests,
                show_contact_phone, show_contact_telegram, show_contact_email, gender, verification_status, is_published)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22,
                     $23, $24, $25, $26, $27, $28, 'draft', false)
             ON CONFLICT (user_id) DO UPDATE SET
               display_name = $2, category = $3, headline = $4, bio = $5, city = $6, formats = $7, price_from = $8,
               price_to = $9, experience_years = $10, age_min = $11, age_max = $12, education = $13, workplace = $14,
               qualification = $15, first_name = $16, last_name = $17, birth_year = $18, show_birth_year = $19,
               contact_phone = $20, contact_telegram = $21, contact_email = $22, skills = $23, interests = $24,
               show_contact_phone = $25, show_contact_telegram = $26, show_contact_email = $27,
               gender = COALESCE($28, specialist_profiles.gender), is_published = false, updated_at = now()`,
            [user.id, d.displayName, d.category, d.headline, d.bio, d.city, d.formats, d.priceFrom, d.priceTo,
             d.experienceYears, d.ageMin, d.ageMax, d.education, d.workplace, d.qualification, d.firstName, d.lastName,
             d.birthYear, d.showBirthYear, d.contactPhone, d.contactTelegram, d.contactEmail, d.skills, d.interests,
             d.showContactPhone, d.showContactTelegram, d.showContactEmail, d.gender],
          );
        }
        // One gender per person: the account keeps the same value as the specialist profile.
        await client.query("UPDATE users SET city = $2, gender = coalesce($3, gender), updated_at = now() WHERE id = $1", [user.id, d.city, d.gender]);
        if (badges) await setOwnBadges(user.id, badges, BADGES_CONSENT_VERSION, client);
        // Last: removing the last professional role also takes the profile just saved out of the catalog.
        if (roles) {
          const r = await changeRolesIn(client, { id: user.id, admin: false }, user.id, roles);
          if (!r.ok) {
            await client.query("ROLLBACK");
            return r.error === "not_found" || r.error === "forbidden" ? fail("forbidden", 403) : fail(r.error, 409);
          }
        }
      }

      await client.query("UPDATE users SET onboarding_completed_at = coalesce(onboarding_completed_at, now()) WHERE id = $1", [user.id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      // Unknown specialization slug (foreign key) is bad input, not a server error.
      if ((err as { code?: string }).code === "23503") return fail("invalid_input", 400);
      throw err;
    } finally {
      client.release();
    }
    return ok();
  } catch (err) {
    console.error("onboarding failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}

/**
 * One gender per person (migration 0038): a gender given in the parent or individual profile is copied to the same
 * person's specialist profile, if there is one, so the catalog shows the same figure.
 */
async function syncSpecialistGender(client: PoolClient, userId: string, gender: string) {
  await client.query("UPDATE specialist_profiles SET gender = $2, updated_at = now() WHERE user_id = $1 AND gender IS DISTINCT FROM $2", [userId, gender]);
}
