import { afterResponse } from "@/lib/auth/background";
import { deliverEmails } from "@/lib/notifications/service";
import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow, allowPerIp } from "@/lib/auth/rate-limit";
import { isClient } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { categorySlugs, createRequest } from "@/lib/requests/service";
import { parseRequestInput } from "@/lib/requests/validate";

/**
 * A parent sends a request to a specialist (not a purchase: nothing is paid or booked). The sender is the session
 * user, never taken from the body. Accounts with an unconfirmed e-mail cannot send, as anyone could register with
 * someone else's address.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isClient(user.role)) return fail("forbidden", 403);
    if (user.email !== null && !user.emailVerified) return fail("email_unverified", 403);
    if (
      !(await allow(`request:user:${user.id}:h`, 5, 3600)) ||
      !(await allow(`request:user:${user.id}:d`, 20, 86400)) ||
      !(await allowPerIp(req, "request", 30, 3600))
    ) {
      return fail("rate_limited", 429);
    }

    const categories = await categorySlugs();
    const input = parseRequestInput(await readJson(req), (slug) => categories.has(slug));
    if (!input) return fail("invalid_input", 400);

    const result = await createRequest(user.id, input);
    if (!result.ok) return fail(result.error === "duplicate_request" ? "duplicate_request" : "unavailable", result.error === "duplicate_request" ? 409 : 404);
    const { notices } = result.value;
    afterResponse("notification e-mail", () => deliverEmails(notices));
    return ok({ id: result.value.id }, 201);
  } catch (err) {
    console.error("create request failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
