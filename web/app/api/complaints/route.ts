import { fail, hasSameOrigin, ok, readJson } from "@/lib/auth/http";
import { allow } from "@/lib/auth/rate-limit";
import { isClient } from "@/lib/auth/roles";
import { getSessionUser } from "@/lib/auth/session";
import { parseNewComplaint } from "@/lib/complaints/rules";
import { fileComplaint } from "@/lib/complaints/service";

/**
 * Files a complaint (ADR 0009): a parent about a specialist profile, or a side of a request chat about the other side
 * or one of their messages. Whether the user can see the target is decided on the server; an unknown target and one
 * the user cannot see both give 404. Parents and specialists only.
 */
export async function POST(req: Request) {
  try {
    if (!hasSameOrigin(req)) return fail("forbidden_origin", 403);
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    if (!isClient(user.role) && user.role !== "specialist") return fail("not_found", 404);
    if (!(await allow(`complaint:user:${user.id}`, 20, 3600))) return fail("rate_limited", 429);
    const input = parseNewComplaint(await readJson(req));
    if (!input) return fail("invalid_input", 400);
    const result = await fileComplaint(user.id, user.role, input);
    if (result.ok) return ok({ id: result.value.id }, 201);
    if (result.error === "already_exists") return fail("already_exists", 409);
    if (result.error === "limit_reached") return fail("limit_reached", 429);
    return fail("not_found", 404);
  } catch (err) {
    // Never the complaint text: the error message only.
    console.error("complaint failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
