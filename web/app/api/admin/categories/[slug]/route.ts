import { fail, ok, readJson } from "@/lib/auth/http";
import { adminRequest } from "@/lib/admin/route-guard";
import { updateCategory } from "@/lib/admin/service";
import { isCategorySlug, parseCategoryInput } from "@/lib/admin/validate";

/**
 * Renames, reorders, hides or shows a specialist category (administrators only). Hiding never deletes: existing
 * profiles keep the category, it is only no longer offered for new profiles, requests and filters.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/admin/categories/[slug]">) {
  try {
    const guard = await adminRequest(req);
    if (!guard.ok) return guard.response;
    const { slug } = await ctx.params;
    if (!isCategorySlug(slug)) return fail("not_found", 404);
    const body = await readJson(req);
    const input = body ? parseCategoryInput(body) : null;
    if (!input) return fail("invalid_input", 400);
    const result = await updateCategory(guard.user.id, slug, input);
    if (!result.ok) return fail("not_found", 404);
    return ok();
  } catch (err) {
    console.error("admin category update failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
