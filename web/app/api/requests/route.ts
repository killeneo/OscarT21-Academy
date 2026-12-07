import { afterResponse } from "@/lib/auth/background";
import { deliverEmails } from "@/lib/notifications/service";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow, allowPerIp } from "@/lib/auth/rate-limit";
import { isClient, requestForSelf } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { categorySlugs, createRequest } from "@/lib/requests/service";
import { parseRequestInput } from "@/lib/requests/validate";

/**
 * A client (`client` or `parent`, ADR 0013) sends a request to a specialist (not a purchase: nothing is paid or booked). The sender is the session
 * user, never taken from the body. Accounts with an unconfirmed e-mail cannot send, as anyone could register with
 * someone else's address.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isClient(user)) return fail("forbidden", 403);
    if (user.email !== null && !user.emailVerified) return fail("email_unverified", 403);
    if (
      !(await allow(`request:user:${user.id}:h`, 5, 3600)) ||
      !(await allow(`request:user:${user.id}:d`, 20, 86400)) ||
      !(await allowPerIp(req, "request", 30, 3600))
    ) {
      return fail("rate_limited", 429);
    }

    const categories = await categorySlugs();
    const body = await readJson(req);
    const input = parseRequestInput(body, (slug) => categories.has(slug));
    // Whom it is for: from the roles, or the form's `forWhom` when the person is both a client and a parent.
    const forSelf = requestForSelf(user, body?.forWhom);
    if (!input || forSelf === null) return fail("invalid_input", 400);
    // Passing a child's card needs the parent's consent ticked in the same form.
    if (input.childId && body?.shareChild !== true) return fail("consent_required", 400);

    const result = await createRequest(user.id, input, forSelf);
    if (!result.ok) {
      if (result.error === "invalid_child") return fail("invalid_input", 400);
      return fail(result.error === "duplicate_request" ? "duplicate_request" : "unavailable", result.error === "duplicate_request" ? 409 : 404);
    }
    const { notices } = result.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ id: result.value.id }, 201);
  } catch (err) {
    console.error("create request failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
