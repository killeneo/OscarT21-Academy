import { isProfessional } from "@/lib/auth/roles";
import { fail, ok, readLimitedBytes } from "@/lib/auth/http";
import { cabinetRequest, logFailure } from "@/lib/cabinet/route";
import { cleanPhoto, MAX_PHOTO_BYTES } from "@/lib/profile/photo";
import { removeOwnPhoto, uploadOwnPhoto, type PhotoError } from "@/lib/profile/photo-service";

// The session specialist's own profile photo. The body of POST is the raw image (no multipart parsing); its type is
// taken from the content and metadata blocks are removed before it is stored. It waits for a moderator before it is
// shown to anyone else.

const failure = (e: PhotoError) =>
  e === "not_configured" ? fail("not_configured", 503) : e === "locked" ? fail("profile_locked", 409) : fail("not_found", 404);

export async function POST(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "photo", 20);
    if (!g.ok) return g.response;
    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_PHOTO_BYTES) return fail("file_too_large", 413);
    const bytes = await readLimitedBytes(req, MAX_PHOTO_BYTES);
    if (bytes === null) return fail("file_too_large", 413);
    if (bytes.byteLength === 0) return fail("invalid_input", 400);
    const photo = cleanPhoto(bytes);
    if (!photo) return fail("unsupported_file", 415);
    const r = await uploadOwnPhoto(g.user.id, photo.bytes);
    return r.ok ? ok({}, 201) : failure(r.error);
  } catch (err) {
    return logFailure("photo upload", err);
  }
}

export async function DELETE(req: Request) {
  try {
    const g = await cabinetRequest(req, isProfessional, "photo", 20);
    if (!g.ok) return g.response;
    const r = await removeOwnPhoto(g.user.id);
    return r.ok ? ok() : failure(r.error);
  } catch (err) {
    return logFailure("photo delete", err);
  }
}
