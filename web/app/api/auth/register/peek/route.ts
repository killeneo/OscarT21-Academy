import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allowPerIp } from "@/lib/auth/rate-limit";
import { peekSignup } from "@/lib/auth/signup";

/**
 * Sign-up, step 2: tells the page which address an open sign-up link belongs to, so it can show it before the
 * password is chosen. The token is read in the browser (the mailed link keeps it in the fragment, out of access
 * logs) and sent here in a POST body. The link is not used up. A token is 256 random bits, so guessing is hopeless;
 * the per-IP limit only caps load.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    if (!(await allowPerIp(req, "register-peek", 60, 3600))) return fail("rate_limited", 429);
    const body = await readJson(req);
    const token = typeof body?.token === "string" ? body.token : "";
    if (!token || token.length > 200) return fail("invalid_token", 400);
    const found = await peekSignup(token);
    if (!found) return fail("invalid_token", 400);
    return ok({ email: found.email });
  } catch (err) {
    console.error("register peek failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
