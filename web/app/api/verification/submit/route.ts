import { isProfessional } from "@/lib/auth/roles";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { getSessionUser } from "@/lib/auth/session";
import { submitForReview } from "@/lib/verification/service";

/**
 * Sends the session user's questionnaire and documents for review. The automated pre-check runs here; it can only
 * refuse (with the codes of what is missing) or pass the profile on to a moderator. Needs a confirmed e-mail:
 * anyone can sign up with someone else's address, and this puts the profile in front of moderators.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isProfessional(user)) return fail("forbidden", 403);
    if (user.email !== null && !user.emailVerified) return fail("email_unverified", 403);
    if (!(await readJson(req))) return fail("invalid_input", 400);
    if (!(await allow(`verification-submit:user:${user.id}`, 20, 3600))) return fail("rate_limited", 429);

    const result = await submitForReview(user.id);
    if (!result.ok) {
      if (result.error === "verification_incomplete") return fail("verification_incomplete", 422, { missing: result.missing ?? [] });
      if (result.error === "invalid_transition") return fail("invalid_transition", 409);
      return fail("not_found", 404);
    }
    return ok({ status: result.value.status });
  } catch (err) {
    console.error("verification submit failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
