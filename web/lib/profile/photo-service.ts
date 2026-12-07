// Specialist profile photos: database and file work. Server-only.
//
// A photo is a file in the private store (area "photos"), named by a random id; the profile row points at it. A new
// upload waits in photo_pending_id until a moderator approves it; only photo_id is ever shown to other people. Files
// are removed after the commit, so a failure leaves an orphan file, never a row pointing at nothing. Contents are
// never logged.
import { randomUUID } from "node:crypto";
import { db } from "@/lib/auth/db";
import { isStaff, type RoleHolder } from "@/lib/auth/roles";
import { documentStorage } from "@/lib/verification/storage";
import { sniffPhoto, type PhotoMime } from "./photo";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCKED = new Set(["rejected", "blocked"]);

export type PhotoError = "not_configured" | "not_found" | "locked" | "nothing_pending";
export type PhotoResult = { ok: true } | { ok: false; error: PhotoError };

async function removeFiles(ids: (string | null | undefined)[]) {
  const storage = documentStorage("photos");
  if (!storage) return;
  for (const id of ids) {
    if (id) await storage.remove(id).catch((err) => console.error("photo file removal failed:", err instanceof Error ? err.message : "unknown error"));
  }
}

/** Stores an already cleaned photo as the pending photo of the user's own specialist profile (replacing a pending one). */
export async function uploadOwnPhoto(userId: string, bytes: Uint8Array): Promise<PhotoResult> {
  const storage = documentStorage("photos");
  if (!storage) return { ok: false, error: "not_configured" };
  const id = randomUUID();
  const client = await db().connect();
  let previous: string | null = null;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ status: string; pending: string | null }>(
      "SELECT verification_status AS status, photo_pending_id AS pending FROM specialist_profiles WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
    const row = rows[0];
    if (!row || LOCKED.has(row.status)) {
      await client.query("ROLLBACK");
      return { ok: false, error: row ? "locked" : "not_found" };
    }
    await storage.put(id, bytes);
    await client.query("UPDATE specialist_profiles SET photo_pending_id = $2, updated_at = now() WHERE user_id = $1", [userId, id]);
    await client.query("COMMIT");
    previous = row.pending;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    await removeFiles([id]);
    throw err;
  } finally {
    client.release();
  }
  await removeFiles([previous]);
  return { ok: true };
}

/** Removes the own photo, the approved one and a pending one. */
export async function removeOwnPhoto(userId: string): Promise<PhotoResult> {
  const client = await db().connect();
  let files: (string | null)[] = [];
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ photo: string | null; pending: string | null }>(
      "SELECT photo_id AS photo, photo_pending_id AS pending FROM specialist_profiles WHERE user_id = $1 FOR UPDATE",
      [userId],
    );
    if (!rows[0]) {
      await client.query("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    await client.query("UPDATE specialist_profiles SET photo_id = NULL, photo_pending_id = NULL, updated_at = now() WHERE user_id = $1", [userId]);
    await client.query("COMMIT");
    files = [rows[0].photo, rows[0].pending];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await removeFiles(files);
  return { ok: true };
}

/**
 * A moderator's decision on the pending photo of someone else's profile: approve (it replaces the shown one) or reject
 * (it is deleted). Recorded in audit_events without any image data.
 */
export async function decidePhoto(actor: RoleHolder & { id: string }, profileId: string, approve: boolean): Promise<PhotoResult> {
  if (!isStaff(actor) || !UUID_RE.test(profileId)) return { ok: false, error: "not_found" };
  const client = await db().connect();
  let drop: string | null = null;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ user_id: string | null; photo: string | null; pending: string | null }>(
      "SELECT user_id, photo_id AS photo, photo_pending_id AS pending FROM specialist_profiles WHERE id = $1 FOR UPDATE",
      [profileId],
    );
    const row = rows[0];
    if (!row || row.user_id === actor.id) {
      await client.query("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    if (!row.pending) {
      await client.query("ROLLBACK");
      return { ok: false, error: "nothing_pending" };
    }
    if (approve) {
      await client.query("UPDATE specialist_profiles SET photo_id = photo_pending_id, photo_pending_id = NULL, updated_at = now() WHERE id = $1", [profileId]);
      drop = row.photo;
    } else {
      await client.query("UPDATE specialist_profiles SET photo_pending_id = NULL, updated_at = now() WHERE id = $1", [profileId]);
      drop = row.pending;
    }
    await client.query("INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)", [
      actor.id,
      approve ? "profile.photo_approved" : "profile.photo_rejected",
      row.user_id,
      JSON.stringify({ profileId }),
    ]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  await removeFiles([drop]);
  return { ok: true };
}

/**
 * The bytes of a profile photo for `viewer`, or null (same answer for unknown, hidden and not allowed).
 *   - shown photo: any signed-in user while the profile is published and its owner active; the owner; staff.
 *   - pending photo: the owner and staff only.
 */
export async function readPhoto(viewer: RoleHolder & { id: string }, profileId: string, pending: boolean): Promise<{ mime: PhotoMime; bytes: Buffer } | null> {
  if (!UUID_RE.test(profileId)) return null;
  const { rows } = await db().query<{ file: string | null; visible: boolean; own: boolean }>(
    `SELECT ${pending ? "p.photo_pending_id" : "p.photo_id"} AS file,
            (p.is_published AND NOT EXISTS (SELECT 1 FROM users ou WHERE ou.id = p.user_id AND ou.status <> 'active')) AS visible,
            (p.user_id IS NOT NULL AND p.user_id = $2::uuid) AS own
       FROM specialist_profiles p WHERE p.id = $1::uuid`,
    [profileId, viewer.id],
  );
  const row = rows[0];
  if (!row?.file) return null;
  const allowed = row.own || isStaff(viewer) || (!pending && row.visible);
  if (!allowed) return null;
  const bytes = await documentStorage("photos")?.get(row.file);
  if (!bytes) return null;
  const mime = sniffPhoto(bytes);
  return mime ? { mime, bytes } : null;
}

/** File ids of a user's profile photos, for erasing an account. */
export async function photoFileIds(userId: string): Promise<string[]> {
  const { rows } = await db().query<{ photo: string | null; pending: string | null }>(
    "SELECT photo_id AS photo, photo_pending_id AS pending FROM specialist_profiles WHERE user_id = $1",
    [userId],
  );
  return rows.flatMap((r) => [r.photo, r.pending].filter((x): x is string => Boolean(x)));
}
