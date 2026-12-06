import { db } from "@/lib/auth/db";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { profileKind } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { isCity } from "@/lib/geo";
import { parseOnboarding } from "@/lib/profile/validate";
import { canEditOrganization, statusAfterEdit, type OrgStatus } from "@/lib/cabinet/validate";

/**
 * Saves the profile questionnaire after registration. Which one (organization, professional, client) always comes
 * from the server-side session,
 * never from the request body. Verification status is never taken from the client: this route only saves the
 * specialist questionnaire (a new one as a draft, an existing one keeps its status). Sending it for review, with the
 * documents, is POST /api/verification/submit; confirming it is the moderator's job. Creating an organization
 * requires a confirmed e-mail. Also used by the settings page: once a specialist profile is in review or confirmed,
 * only its service details (headline, about, city, formats, prices, ages) can change; a rejected or blocked profile
 * cannot be edited here.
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
    if (!parsed.ok) return fail("invalid_input", 400);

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

      if (parsed.role === "parent" || parsed.role === "individual") {
        await client.query("UPDATE users SET city = $2, updated_at = now() WHERE id = $1", [user.id, parsed.data.city]);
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
                    price_to = $7, age_min = $8, age_max = $9, updated_at = now()
              WHERE user_id = $1`,
            [user.id, d.headline, d.bio, d.city, d.formats, d.priceFrom, d.priceTo, d.ageMin, d.ageMax],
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
                experience_years, age_min, age_max, education, workplace, qualification, verification_status, is_published)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'draft', false)
             ON CONFLICT (user_id) DO UPDATE SET
               display_name = $2, category = $3, headline = $4, bio = $5, city = $6, formats = $7, price_from = $8,
               price_to = $9, experience_years = $10, age_min = $11, age_max = $12, education = $13, workplace = $14,
               qualification = $15, is_published = false, updated_at = now()`,
            [user.id, d.displayName, d.category, d.headline, d.bio, d.city, d.formats, d.priceFrom, d.priceTo,
             d.experienceYears, d.ageMin, d.ageMax, d.education, d.workplace, d.qualification],
          );
        }
        await client.query("UPDATE users SET city = $2, updated_at = now() WHERE id = $1", [user.id, d.city]);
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
