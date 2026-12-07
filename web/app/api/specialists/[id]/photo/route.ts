import { fail } from "@/lib/auth/http";
import { getSessionUser } from "@/lib/auth/session";
import { readPhoto } from "@/lib/profile/photo-service";

/**
 * A specialist's profile photo, as an image. Signed-in users only (profiles are not public yet). `?pending=1` asks for
 * a photo waiting for review: only its owner and staff get it. Unknown, hidden and not allowed all answer the same 404.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/specialists/[id]/photo">) {
  try {
    const user = await getSessionUser();
    if (!user) return fail("unauthorized", 401);
    const { id } = await ctx.params;
    const pending = new URL(req.url).searchParams.get("pending") === "1";
    const photo = await readPhoto(user, id, pending);
    if (!photo) return fail("not_found", 404);
    return new Response(new Uint8Array(photo.bytes), {
      status: 200,
      headers: {
        "Content-Type": photo.mime,
        "Content-Length": String(photo.bytes.byteLength),
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  } catch (err) {
    console.error("photo read failed:", err instanceof Error ? err.message : "unknown error");
    return fail("server_error", 500);
  }
}
