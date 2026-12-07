// Erasure of one account and the personal data tied to it. Server-only; callers check that the session user is an
// administrator (see route-guard.ts).
//
// What goes, in one transaction: the account, its sessions, devices, notifications and tokens, the specialist profile
// (with services, availability, qualification documents, requests received and their chats), requests sent, children,
// lessons and diary entries (all by database cascade), and the organization owned by the account. Stored files
// (qualification documents, chat attachments) are removed after the commit.
//
// What stays, without a link to a person: the audit log (ids and a reason, no names or contents), and complaints,
// where the account becomes "deleted" (the foreign keys are SET NULL) because moderation decisions must remain
// traceable. Retention periods and the exact scope are subject to the legal review noted in docs/adr/.
import { db } from "@/lib/auth/db";
import { documentStorage } from "@/lib/verification/storage";
import type { Result } from "./service";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ErasureSummary = { role: string; files: number; filesNotRemoved: number };

/**
 * Erases a suspended account. Two steps on purpose: an account must first be suspended (which also ends its
 * sessions and hides its profile), so one stray click cannot erase anyone. Not one's own account and never an
 * administrator's (administrators are managed with the operator command).
 */
export async function eraseAccount(actorId: string, targetId: string, reason: string): Promise<Result<ErasureSummary>> {
  if (!UUID_RE.test(targetId)) return { ok: false, error: "not_found" };
  const client = await db().connect();
  let documentIds: string[] = [];
  let attachmentIds: string[] = [];
  let photoIds: string[] = [];
  let role = "";
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: string; role: string; status: string }>(
      // users.role is kept in step with the account kind and roles (ADR 0013); the audit record keeps its older shape.
      "SELECT id, role::text AS role, status FROM users WHERE id = $1 FOR UPDATE",
      [targetId],
    );
    const target = rows[0];
    if (!target) {
      await client.query("ROLLBACK");
      return { ok: false, error: "not_found" };
    }
    if (target.id === actorId || target.role === "admin") {
      await client.query("ROLLBACK");
      return { ok: false, error: "forbidden" };
    }
    if (target.status !== "suspended") {
      await client.query("ROLLBACK");
      return { ok: false, error: "invalid_transition" };
    }
    role = target.role;

    // Files to remove after the commit: everything the cascade below is about to drop.
    const docs = await client.query<{ id: string }>(
      "SELECT d.id FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id WHERE p.user_id = $1",
      [target.id],
    );
    const atts = await client.query<{ id: string }>(
      `SELECT a.id FROM request_message_attachments a
         JOIN service_requests r ON r.id = a.request_id
         LEFT JOIN specialist_profiles p ON p.id = r.specialist_profile_id
        WHERE r.parent_user_id = $1 OR p.user_id = $1`,
      [target.id],
    );
    const photos = await client.query<{ id: string }>(
      `SELECT x.id FROM specialist_profiles p CROSS JOIN LATERAL unnest(ARRAY[p.photo_id, p.photo_pending_id]) AS x(id)
        WHERE p.user_id = $1 AND x.id IS NOT NULL`,
      [target.id],
    );
    documentIds = docs.rows.map((r) => r.id);
    attachmentIds = atts.rows.map((r) => r.id);
    photoIds = photos.rows.map((r) => r.id);

    // The profile is linked with SET NULL (it would stay public without an owner), so it is deleted explicitly.
    await client.query("DELETE FROM specialist_profiles WHERE user_id = $1", [target.id]);
    await client.query("DELETE FROM users WHERE id = $1", [target.id]);
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, 'user.erased', $2, $3)",
      [actorId, target.id, JSON.stringify({ reason, role, files: documentIds.length + attachmentIds.length + photoIds.length })],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // After the commit: a failed removal leaves an orphan file but never blocks or undoes the erasure.
  let filesNotRemoved = 0;
  const removeAll = async (storage: ReturnType<typeof documentStorage>, ids: string[]) => {
    for (const id of ids) {
      if (!storage) {
        filesNotRemoved++;
        continue;
      }
      try {
        await storage.remove(id);
      } catch {
        filesNotRemoved++;
      }
    }
  };
  await removeAll(documentStorage(), documentIds);
  await removeAll(documentStorage("chat"), attachmentIds);
  await removeAll(documentStorage("photos"), photoIds);
  return { ok: true, value: { role, files: documentIds.length + attachmentIds.length + photoIds.length, filesNotRemoved } };
}
