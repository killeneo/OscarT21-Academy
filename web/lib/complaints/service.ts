// Complaints: database work. Server-only. ADR 0009.
// Filing checks on the server that the reporter can see the target (a published profile; a request they are a side
// of, with a chat). Moderators and administrators list, read and decide complaints; every view of a complaint card and
// every decision is written to audit_events. Complaint texts and message snapshots are never logged.
import { isClient, type RoleHolder } from "@/lib/auth/roles";
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { notify } from "@/lib/notifications/service";
import type { Notice } from "@/lib/notifications/kinds";
import { chatVisible } from "@/lib/requests/chat";
import { transaction } from "@/lib/requests/service";
import { isUuid } from "@/lib/requests/validate";
import {
  COMPLAINTS_PAGE_SIZE,
  COMPLAINTS_PER_DAY,
  canTransition,
  isClosed,
  type ComplaintFilters,
  type ComplaintReason,
  type ComplaintStatus,
  type ComplaintTarget,
  type Decision,
  type NewComplaint,
} from "./rules";

export type ComplaintError = "not_found" | "forbidden" | "already_exists" | "limit_reached" | "invalid_transition";
export type ComplaintResult<T> = { ok: true; value: T } | { ok: false; error: ComplaintError };

const failure = <T>(error: ComplaintError): ComplaintResult<T> => ({ ok: false, error });

type Resolved = { reportedUserId: string | null; profileId: string | null; requestId: string | null; messageId: string | null; snapshot: string };

/** What the reporter may complain about, or null when the target does not exist or they cannot see it. */
async function resolveTarget(client: PoolClient, userId: string, who: RoleHolder, c: NewComplaint): Promise<Resolved | null> {
  if (c.target === "specialist_profile") {
    // Clients only (`client` or `parent`), about a profile they can open: published, owner (if any) not suspended.
    if (!isClient(who)) return null;
    const { rows } = await client.query<{ id: string; user_id: string | null }>(
      `SELECT p.id, p.user_id FROM specialist_profiles p LEFT JOIN users u ON u.id = p.user_id
        WHERE p.id = $1 AND p.is_published AND (p.user_id IS NULL OR u.status = 'active')`,
      [c.targetId],
    );
    const p = rows[0];
    if (!p || p.user_id === userId) return null;
    return { reportedUserId: p.user_id, profileId: p.id, requestId: null, messageId: null, snapshot: "" };
  }

  // A request: the reporter is one of its two sides and the chat exists (the request was accepted at some point).
  const { rows } = await client.query<{ status: string; parent_user_id: string; specialist_user_id: string | null; profile_id: string; was_accepted: boolean }>(
    `SELECT r.status, r.parent_user_id, p.user_id AS specialist_user_id, p.id AS profile_id,
            EXISTS (SELECT 1 FROM service_request_events e WHERE e.request_id = r.id AND e.to_status = 'accepted') AS was_accepted
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
      WHERE r.id = $1`,
    [c.targetId],
  );
  const r = rows[0];
  if (!r || !chatVisible(r.status, r.was_accepted)) return null;
  const other = r.parent_user_id === userId ? r.specialist_user_id : r.specialist_user_id === userId ? r.parent_user_id : undefined;
  if (other === undefined) return null;

  if (c.target === "request_user") return { reportedUserId: other, profileId: null, requestId: c.targetId, messageId: null, snapshot: "" };

  // A message of this request, written by the other side and not deleted.
  const m = await client.query<{ id: string; body: string; author_user_id: string | null; files: number }>(
    `SELECT m.id, m.body, m.author_user_id,
            (SELECT count(*) FROM request_message_attachments a WHERE a.message_id = m.id)::int AS files
       FROM request_messages m WHERE m.id = $1 AND m.request_id = $2 AND m.deleted_at IS NULL`,
    [c.messageId, c.targetId],
  );
  const msg = m.rows[0];
  if (!msg || msg.author_user_id === null || msg.author_user_id === userId || msg.author_user_id !== other) return null;
  const snapshot = msg.files > 0 ? `${msg.body}${msg.body ? "\n" : ""}[+${msg.files} file(s)]` : msg.body;
  return { reportedUserId: other, profileId: null, requestId: c.targetId, messageId: msg.id, snapshot: snapshot.slice(0, 2000) };
}

/** Files a complaint. A second open complaint about the same target and more than 5 a day are refused. */
export async function fileComplaint(userId: string, who: RoleHolder, c: NewComplaint): Promise<ComplaintResult<{ id: string }>> {
  try {
    return await transaction(async (client) => {
      // Serialise one reporter's filings so the daily limit cannot be raced.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('complaints:' || $1::text))", [userId]);
      const t = await resolveTarget(client, userId, who, c);
      if (!t) return failure<{ id: string }>("not_found");
      const count = await client.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM complaints WHERE reporter_user_id = $1 AND created_at > now() - interval '24 hours'",
        [userId],
      );
      if ((count.rows[0]?.n ?? 0) >= COMPLAINTS_PER_DAY) return failure<{ id: string }>("limit_reached");
      const dup = await client.query(
        `SELECT 1 FROM complaints WHERE reporter_user_id = $1 AND target_type = $2 AND status IN ('new', 'in_review')
            AND coalesce(message_id, request_id, specialist_profile_id) = $3`,
        [userId, c.target, t.messageId ?? t.requestId ?? t.profileId],
      );
      if (dup.rowCount) return failure<{ id: string }>("already_exists");
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO complaints (reporter_user_id, target_type, specialist_profile_id, request_id, message_id, reported_user_id, reason, body, message_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [userId, c.target, t.profileId, t.requestId, t.messageId, t.reportedUserId, c.reason, c.body, t.snapshot],
      );
      const id = rows[0].id;
      await client.query("INSERT INTO complaint_events (complaint_id, actor_user_id, from_status, to_status) VALUES ($1, $2, NULL, 'new')", [id, userId]);
      return { ok: true as const, value: { id } };
    });
  } catch (err) {
    // The unique index is the last line against a race between two tabs.
    if ((err as { code?: string }).code === "23505") return failure("already_exists");
    throw err;
  }
}

export type MyComplaintRow = { id: string; target: ComplaintTarget; reason: ComplaintReason; status: ComplaintStatus; createdAt: Date; closedAt: Date | null };

/** The reporter's own complaints: what, when and the status. The staff's decision reason is not shown. */
export async function myComplaints(userId: string, page: number): Promise<{ rows: MyComplaintRow[]; total: number }> {
  const { rows } = await db().query<MyComplaintRow & { total: number }>(
    `SELECT id, target_type AS target, reason, status, created_at AS "createdAt", closed_at AS "closedAt", count(*) OVER ()::int AS total
       FROM complaints WHERE reporter_user_id = $1
      ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
    [userId, COMPLAINTS_PAGE_SIZE, (page - 1) * COMPLAINTS_PAGE_SIZE],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

export type StaffComplaintRow = {
  id: string;
  target: ComplaintTarget;
  reason: ComplaintReason;
  status: ComplaintStatus;
  createdAt: Date;
  reporterName: string | null;
  reportedName: string | null;
};

/** The staff queue. Without a status filter: open complaints (new and in review), oldest first, so none is forgotten. */
export async function listComplaints(f: ComplaintFilters & { open: boolean }): Promise<{ rows: StaffComplaintRow[]; total: number }> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.status) {
    args.push(f.status);
    where.push(`c.status = $${args.length}`);
  } else if (f.open) where.push("c.status IN ('new', 'in_review')");
  if (f.target) {
    args.push(f.target);
    where.push(`c.target_type = $${args.length}`);
  }
  const order = f.open && !f.status ? "c.created_at ASC, c.id" : "c.created_at DESC, c.id";
  args.push(COMPLAINTS_PAGE_SIZE, (f.page - 1) * COMPLAINTS_PAGE_SIZE);
  const { rows } = await db().query<StaffComplaintRow & { total: number }>(
    `SELECT c.id, c.target_type AS target, c.reason, c.status, c.created_at AS "createdAt",
            ru.display_name AS "reporterName", tu.display_name AS "reportedName", count(*) OVER ()::int AS total
       FROM complaints c
       LEFT JOIN users ru ON ru.id = c.reporter_user_id
       LEFT JOIN users tu ON tu.id = c.reported_user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY ${order}
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

export type Party = ({ id: string; name: string; status: string } & RoleHolder) | null;
export type ComplaintEvent = { from: ComplaintStatus | null; to: ComplaintStatus; actorName: string | null; reason: string; createdAt: Date };
export type ComplaintCard = {
  id: string;
  target: ComplaintTarget;
  reason: ComplaintReason;
  body: string;
  messageSnapshot: string;
  status: ComplaintStatus;
  resolution: string;
  createdAt: Date;
  closedAt: Date | null;
  profileId: string | null;
  /** The reported specialist's profile (for a complaint from a chat, the specialist side of the request). */
  reportedProfileId: string | null;
  requestId: string | null;
  messageId: string | null;
  messageDeleted: boolean | null;
  reporter: Party;
  reported: Party;
  events: ComplaintEvent[];
};

/**
 * One complaint for a moderator or administrator. The view is recorded in audit_events (the card can quote a chat
 * message). Staff do not open complaints they are a party to.
 */
export async function getComplaintForStaff(staffId: string, id: string): Promise<ComplaintResult<ComplaintCard>> {
  if (!isUuid(id)) return failure("not_found");
  return transaction(async (client) => {
    const { rows } = await client.query(
      `SELECT c.id, c.target_type, c.reason, c.body, c.message_snapshot, c.status, c.resolution, c.created_at, c.closed_at,
              c.specialist_profile_id, c.request_id, c.message_id, c.reporter_user_id, c.reported_user_id,
              (SELECT m.deleted_at IS NOT NULL FROM request_messages m WHERE m.id = c.message_id) AS message_deleted,
              (SELECT sp.id FROM specialist_profiles sp WHERE sp.user_id = c.reported_user_id) AS reported_profile_id,
              ru.display_name AS reporter_name, ru.account_kind AS reporter_kind, ru.status AS reporter_status,
              ARRAY(SELECT x.role::text FROM user_roles x WHERE x.user_id = ru.id ORDER BY x.role) AS reporter_roles,
              tu.display_name AS reported_name, tu.account_kind AS reported_kind, tu.status AS reported_status,
              ARRAY(SELECT x.role::text FROM user_roles x WHERE x.user_id = tu.id ORDER BY x.role) AS reported_roles
         FROM complaints c
         LEFT JOIN users ru ON ru.id = c.reporter_user_id
         LEFT JOIN users tu ON tu.id = c.reported_user_id
        WHERE c.id = $1`,
      [id.toLowerCase()],
    );
    const c = rows[0];
    if (!c) return failure<ComplaintCard>("not_found");
    if (c.reporter_user_id === staffId || c.reported_user_id === staffId) return failure<ComplaintCard>("forbidden");
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, 'complaint.view', $2, $3)",
      [staffId, c.reported_user_id, { complaintId: c.id }],
    );
    const ev = await client.query(
      `SELECT e.from_status, e.to_status, e.reason, e.created_at, u.display_name AS actor_name
         FROM complaint_events e LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.complaint_id = $1 ORDER BY e.id`,
      [c.id],
    );
    const party = (uid: string | null, name: string | null, kind: RoleHolder["accountKind"] | null, roles: RoleHolder["roles"] | null, status: string | null): Party =>
      uid ? { id: uid, name: name ?? "", accountKind: kind ?? "person", roles: roles ?? [], status: status ?? "" } : null;
    return {
      ok: true as const,
      value: {
        id: c.id,
        target: c.target_type,
        reason: c.reason,
        body: c.body,
        messageSnapshot: c.message_snapshot,
        status: c.status,
        resolution: c.resolution,
        createdAt: c.created_at,
        closedAt: c.closed_at,
        profileId: c.specialist_profile_id,
        reportedProfileId: c.reported_profile_id,
        requestId: c.request_id,
        messageId: c.message_id,
        messageDeleted: c.message_deleted,
        reporter: party(c.reporter_user_id, c.reporter_name, c.reporter_kind, c.reporter_roles, c.reporter_status),
        reported: party(c.reported_user_id, c.reported_name, c.reported_kind, c.reported_roles, c.reported_status),
        events: ev.rows.map((e) => ({ from: e.from_status, to: e.to_status, actorName: e.actor_name, reason: e.reason, createdAt: e.created_at })),
      },
    };
  });
}

/**
 * A moderator's or administrator's decision. Follows the state machine (rules.ts), is recorded in complaint_events
 * and audit_events, and a final decision notifies the reporter (status only; the reason stays with the staff).
 */
export async function decideComplaint(staffId: string, id: string, d: Decision): Promise<ComplaintResult<{ status: ComplaintStatus; notices: Notice[] }>> {
  if (!isUuid(id)) return failure("not_found");
  return transaction(async (client) => {
    const { rows } = await client.query<{ id: string; status: ComplaintStatus; reporter_user_id: string | null; reported_user_id: string | null }>(
      "SELECT id, status, reporter_user_id, reported_user_id FROM complaints WHERE id = $1 FOR UPDATE",
      [id.toLowerCase()],
    );
    const c = rows[0];
    if (!c) return failure<{ status: ComplaintStatus; notices: Notice[] }>("not_found");
    if (c.reporter_user_id === staffId || c.reported_user_id === staffId) return failure<{ status: ComplaintStatus; notices: Notice[] }>("forbidden");
    if (!canTransition(c.status, d.to)) return failure<{ status: ComplaintStatus; notices: Notice[] }>("invalid_transition");
    const closed = isClosed(d.to);
    await client.query(
      `UPDATE complaints SET status = $2, handled_by = $3, updated_at = now(),
              resolution = CASE WHEN $4 THEN $5 ELSE resolution END,
              closed_at = CASE WHEN $4 THEN now() ELSE closed_at END
        WHERE id = $1`,
      [c.id, d.to, staffId, closed, d.reason],
    );
    await client.query("INSERT INTO complaint_events (complaint_id, actor_user_id, from_status, to_status, reason) VALUES ($1, $2, $3, $4, $5)", [
      c.id,
      staffId,
      c.status,
      d.to,
      d.reason,
    ]);
    await client.query("INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)", [
      staffId,
      `complaint.${d.to}`,
      c.reported_user_id,
      { complaintId: c.id, from: c.status, reason: d.reason },
    ]);
    const notices: Notice[] = [];
    if (closed && c.reporter_user_id) notices.push(await notify(client, { userId: c.reporter_user_id, kind: "complaint_decision", entityId: c.id, status: d.to }));
    return { ok: true as const, value: { status: d.to, notices } };
  });
}

/** Counts for the administrator's user card: complaints filed by and about the user. */
export async function complaintsAboutUser(userId: string): Promise<{ filed: StaffComplaintRow[]; against: StaffComplaintRow[] }> {
  const q = (col: "reporter_user_id" | "reported_user_id") =>
    db().query<StaffComplaintRow>(
      `SELECT c.id, c.target_type AS target, c.reason, c.status, c.created_at AS "createdAt",
              ru.display_name AS "reporterName", tu.display_name AS "reportedName"
         FROM complaints c
         LEFT JOIN users ru ON ru.id = c.reporter_user_id
         LEFT JOIN users tu ON tu.id = c.reported_user_id
        WHERE c.${col} = $1 ORDER BY c.created_at DESC, c.id LIMIT 20`,
      [userId],
    );
  const [filed, against] = await Promise.all([q("reporter_user_id"), q("reported_user_id")]);
  return { filed: filed.rows, against: against.rows };
}
