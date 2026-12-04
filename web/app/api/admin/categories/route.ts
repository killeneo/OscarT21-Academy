import { fail, ok, readJson } from "@/lib/auth/http";
import { adminRequest } from "@/lib/admin/route-guard";
import { createCategory } from "@/lib/admin/service";
import { isCategorySlug, parseCategoryInput } from "@/lib/admin/validate";

/** Creates a specialist category (administrators only). The slug is permanent: profiles and requests refer to it. */
export async function POST(req: Request) {
  try {
    const guard = await adminRequest(req);
    if (!guard.ok) return guard.response;
    const body = await readJson(req);
    if (!body || !isCategorySlug(body.slug)) return fail("invalid_input", 400);
    const input = parseCategoryInput(body);
    if (!input) return fail("invalid_input", 400);
    const result = await createCategory(guard.user.id, body.slug, input);
    if (!result.ok) return fail("already_exists", 409);
    return ok({}, 201);
  } catch (err) {
    console.error("admin category create failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
