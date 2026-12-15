// Qualification documents and moderation: database work. Server-only.
// Every function decides access from the ids it is given by the route (taken from the session), never from input.
import { isStaff, type RoleHolder } from "@/lib/auth/roles";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import type { Notice } from "@/lib/notifications/kinds";
import { notify } from "@/lib/notifications/service";
import { blockingItems, parseReport, runAutoCheck, type CheckCode, type CheckReport } from "./auto-check";
import { MAX_DOCUMENTS, type DocumentKind, type DocumentMime } from "./files";
import {
  cleanReason, documentReviewTarget, ownerMayDelete, ownerMayUpload,
  type DocumentReviewAction, type DocumentReviewStatus,
} from "./document-review";
import { publicDocumentDownloads, verifyDownload } from "./download-token";
import { isEditable, moderationTarget, reasonRequired, type ModerationAction, type VerificationStatus } from "./state";
import { documentStorage } from "./storage";

export type ServiceError =
  | "not_found"
  | "not_configured"
  | "invalid_transition"
  | "too_many_documents"
  | "duplicate_document"
  | "verification_incomplete"
  | "reason_required";
export type Result<T> = { ok: true; value: T } | { ok: false; error: ServiceError; missing?: CheckCode[] };

export type DocumentRow = {
  id: string; kind: DocumentKind; fileName: string; mimeType: DocumentMime; sizeBytes: number; createdAt: Date;
  /** The document's own ticket (ADR 0015); the reason is set only for `rejected`. */
  reviewStatus: DocumentReviewStatus; reviewReason: string;
};

export type OwnProfile = {
  id: string;
  status: VerificationStatus;
  displayName: string;
  category: string;
  education: string;
  workplace: string;
  qualification: string;
};

type Tx<T> = (client: PoolClient) => Promise<T>;

async function transaction<T>(fn: Tx<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

type ProfileDbRow = {
  id: string;
  user_id: string | null;
  verification_status: VerificationStatus;
  display_name: string;
  last_name: string;
  birth_year: number | null;
  gender: string | null;
  contact_phone: string;
  category: string;
  education: string;
  workplace: string;
  qualification: string;
};

const toOwn = (r: ProfileDbRow): OwnProfile => ({
  id: r.id, status: r.verification_status, displayName: r.display_name, category: r.category,
  education: r.education, workplace: r.workplace, qualification: r.qualification,
});

const PROFILE_COLS = "id, user_id, verification_status, display_name, last_name, birth_year, gender, contact_phone, category, education, workplace, qualification";

/** The specialist's own profile (by the session user), or null. */
export async function ownProfile(userId: string): Promise<OwnProfile | null> {
  const { rows } = await db().query<ProfileDbRow>(`SELECT ${PROFILE_COLS} FROM specialist_profiles WHERE user_id = $1`, [userId]);
  return rows[0] ? toOwn(rows[0]) : null;
}

const DOC_COLS = `id, kind, file_name AS "fileName", mime_type AS "mimeType", size_bytes AS "sizeBytes", created_at AS "createdAt",
  review_status AS "reviewStatus", review_reason AS "reviewReason"`;

export async function listDocuments(profileId: string): Promise<DocumentRow[]> {
  const { rows } = await db().query<DocumentRow>(
    `SELECT ${DOC_COLS} FROM verification_documents WHERE specialist_profile_id = $1 ORDER BY created_at, id`,
    [profileId],
  );
  return rows;
}

async function logAccess(client: PoolClient | ReturnType<typeof db>, documentId: string, profileId: string, actorId: string, action: "upload" | "view" | "delete" | "review_open") {
  await client.query(
    "INSERT INTO document_access_log (document_id, specialist_profile_id, actor_user_id, action) VALUES ($1, $2, $3, $4)",
    [documentId, profileId, actorId, action],
  );
}

/**
 * Stores a document of the session user's own profile. Only while the profile is a draft or waits for more
 * documents; at most MAX_DOCUMENTS; the same file only once per profile. The file is written inside the
 * transaction and removed again if the row cannot be committed.
 */
export async function addDocument(
  userId: string,
  doc: { kind: DocumentKind; fileName: string; mimeType: DocumentMime; bytes: Uint8Array },
): Promise<Result<{ id: string }>> {
  const storage = documentStorage();
  if (!storage) return { ok: false, error: "not_configured" };
  const sha256 = createHash("sha256").update(doc.bytes).digest();
  let written: string | null = null;
  try {
    return await transaction(async (client) => {
      const { rows } = await client.query<ProfileDbRow>(`SELECT ${PROFILE_COLS} FROM specialist_profiles WHERE user_id = $1 FOR UPDATE`, [userId]);
      const profile = rows[0];
      if (!profile) return { ok: false, error: "not_found" } as const;
      // Each upload is a new ticket; only a blocked profile cannot add documents. Rejected ones do not count to the limit.
      if (!ownerMayUpload(profile.verification_status)) return { ok: false, error: "invalid_transition" } as const;
      const existing = await client.query<{ count: number; same: boolean }>(
        `SELECT count(*) FILTER (WHERE review_status <> 'rejected')::int AS count, coalesce(bool_or(sha256 = $2), false) AS same
           FROM verification_documents WHERE specialist_profile_id = $1`,
        [profile.id, sha256],
      );
      if (existing.rows[0].same) return { ok: false, error: "duplicate_document" } as const;
      if (existing.rows[0].count >= MAX_DOCUMENTS) return { ok: false, error: "too_many_documents" } as const;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO verification_documents (specialist_profile_id, kind, file_name, mime_type, size_bytes, sha256)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [profile.id, doc.kind, doc.fileName, doc.mimeType, doc.bytes.byteLength, sha256],
      );
      const id = inserted.rows[0].id;
      await logAccess(client, id, profile.id, userId, "upload");
      await client.query(
        "INSERT INTO document_review_events (document_id, specialist_profile_id, actor_user_id, from_status, to_status) VALUES ($1, $2, $3, NULL, 'pending')",
        [id, profile.id, userId],
      );
      await storage.put(id, doc.bytes);
      written = id;
      return { ok: true, value: { id } } as const;
    });
  } catch (err) {
    if (written) await storage.remove(written).catch(() => {});
    throw err;
  }
}

/** Deletes a document of the session user's own profile, while it is still editable. */
export async function deleteDocument(userId: string, documentId: string): Promise<Result<null>> {
  if (!isUuid(documentId)) return { ok: false, error: "not_found" };
  const storage = documentStorage();
  if (!storage) return { ok: false, error: "not_configured" };
  const result = await transaction(async (client): Promise<Result<null>> => {
    const { rows } = await client.query<{ profile_id: string; status: VerificationStatus; review: DocumentReviewStatus }>(
      `SELECT p.id AS profile_id, p.verification_status AS status, d.review_status AS review
         FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
        WHERE d.id = $1 AND p.user_id = $2
          FOR UPDATE OF p, d`,
      [documentId, userId],
    );
    const row = rows[0];
    if (!row) return { ok: false, error: "not_found" };
    if (!ownerMayDelete(row.review, isEditable(row.status))) return { ok: false, error: "invalid_transition" };
    await client.query("DELETE FROM verification_documents WHERE id = $1", [documentId]);
    await logAccess(client, documentId, row.profile_id, userId, "delete");
    return { ok: true, value: null };
  });
  // After the commit: a failed removal leaves an orphan file, never a row without a file.
  if (result.ok) await storage.remove(documentId).catch((err) => console.error("document file removal failed:", err instanceof Error ? err.message : "unknown error"));
  return result;
}

async function checkReport(client: PoolClient, profile: ProfileDbRow): Promise<CheckReport> {
  const docs = await client.query<{ kind: string; mime_type: string; shared: boolean }>(
    `SELECT d.kind, d.mime_type,
            EXISTS (SELECT 1 FROM verification_documents o WHERE o.sha256 = d.sha256 AND o.specialist_profile_id <> d.specialist_profile_id) AS shared
       FROM verification_documents d WHERE d.specialist_profile_id = $1 AND d.review_status <> 'rejected'`,
    [profile.id],
  );
  const sameName = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM specialist_profiles
      WHERE id <> $1 AND lower(regexp_replace(display_name, '\\s+', ' ', 'g')) = lower(regexp_replace($2, '\\s+', ' ', 'g'))`,
    [profile.id, profile.display_name.trim()],
  );
  return runAutoCheck({
    displayName: profile.display_name,
    lastName: profile.last_name,
    birthYear: profile.birth_year,
    gender: profile.gender,
    contactPhone: profile.contact_phone,
    category: profile.category,
    education: profile.education,
    qualification: profile.qualification,
    documents: docs.rows.map((d) => ({ kind: d.kind, mimeType: d.mime_type })),
    filesSharedWithOthers: docs.rows.filter((d) => d.shared).length,
    sameNameProfiles: sameName.rows[0].count,
  });
}

/** What the automated check would say now, without saving anything (the checklist on the documents page). */
export async function previewCheck(profileId: string): Promise<CheckReport> {
  const client = await db().connect();
  try {
    const { rows } = await client.query<ProfileDbRow>(`SELECT ${PROFILE_COLS} FROM specialist_profiles WHERE id = $1`, [profileId]);
    return checkReport(client, rows[0]);
  } finally {
    client.release();
  }
}

/**
 * Sends the session user's questionnaire and documents for review: draft / needs_documents → submitted →
 * auto_check → awaiting_moderation, each step recorded. Refused (nothing changes) while the check finds blocking
 * problems; the codes are returned so the page can say what is missing.
 */
export async function submitForReview(userId: string): Promise<Result<{ status: VerificationStatus }>> {
  return transaction(async (client) => {
    const { rows } = await client.query<ProfileDbRow>(`SELECT ${PROFILE_COLS} FROM specialist_profiles WHERE user_id = $1 FOR UPDATE`, [userId]);
    const profile = rows[0];
    if (!profile) return { ok: false, error: "not_found" };
    if (!isEditable(profile.verification_status)) return { ok: false, error: "invalid_transition" };
    const report = await checkReport(client, profile);
    const missing = blockingItems(report);
    if (missing.length > 0) return { ok: false, error: "verification_incomplete", missing };

    const event = "INSERT INTO verification_events (specialist_profile_id, actor_user_id, from_status, to_status, details) VALUES ($1, $2, $3, $4, $5)";
    await client.query(event, [profile.id, userId, profile.verification_status, "submitted", null]);
    await client.query(event, [profile.id, null, "submitted", "auto_check", null]);
    await client.query(event, [profile.id, null, "auto_check", "awaiting_moderation", JSON.stringify(report)]);
    await client.query(
      "UPDATE specialist_profiles SET verification_status = 'awaiting_moderation', is_published = false, updated_at = now() WHERE id = $1",
      [profile.id],
    );
    return { ok: true, value: { status: "awaiting_moderation" } };
  });
}

/** The latest moderator decision with a reason, for the specialist to read (only for the status it led to). */
export async function latestReason(profileId: string, status: VerificationStatus): Promise<string | null> {
  const { rows } = await db().query<{ reason: string; to_status: string }>(
    `SELECT reason, to_status FROM verification_events
      WHERE specialist_profile_id = $1 AND actor_user_id IS NOT NULL ORDER BY id DESC LIMIT 1`,
    [profileId],
  );
  return rows[0] && rows[0].to_status === status && rows[0].reason ? rows[0].reason : null;
}

export const REASON_MAX = 1000;

export type Viewer = { id: string } & RoleHolder;

/** A signed download token from the link's query (`exp`, `sig`); see download-token.ts. */
export type DownloadToken = { exp: string | null; sig: string | null };

/**
 * A document's file, or null for everyone without access, exactly as for an unknown id. Every successful read is
 * logged. Access (ADR 0015):
 *   - the owner of the profile: by session;
 *   - a moderator / administrator: by session plus a short-lived link signed for them;
 *   - any other signed-in user: only when PUBLIC_DOCUMENT_DOWNLOADS is on, the document is approved, the profile is
 *     published, and the link was signed for them.
 */
export async function readDocument(viewer: Viewer, documentId: string, token: DownloadToken = { exp: null, sig: null }): Promise<{ meta: DocumentRow; bytes: Buffer } | null> {
  if (!isUuid(documentId)) return null;
  const storage = documentStorage();
  if (!storage) return null;
  const { rows } = await db().query<DocumentRow & { profileId: string; ownerId: string | null; published: boolean }>(
    `SELECT d.id, d.kind, d.file_name AS "fileName", d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes",
            d.created_at AS "createdAt", d.review_status AS "reviewStatus", d.review_reason AS "reviewReason",
            p.id AS "profileId", p.user_id AS "ownerId", p.is_published AS published
       FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
      WHERE d.id = $1`,
    [documentId],
  );
  const row = rows[0];
  if (!row) return null;
  const signed = () => verifyDownload(row.id, viewer.id, token.exp, token.sig);
  const allowed =
    row.ownerId === viewer.id ||
    (isStaff(viewer) && signed()) ||
    (publicDocumentDownloads() && row.reviewStatus === "approved" && row.published && signed());
  if (!allowed) return null;
  const bytes = await storage.get(row.id);
  if (!bytes) return null;
  await logAccess(db(), row.id, row.profileId, viewer.id, "view");
  const { profileId: _p, ownerId: _o, published: _pub, ...meta } = row;
  void _p;
  void _o;
  void _pub;
  return { meta, bytes };
}

// ---------- Moderation ----------

export const QUEUE_STATUSES = ["awaiting_moderation", "needs_documents", "confirmed", "rejected", "blocked"] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];
export const QUEUE_PAGE_SIZE = 20;

export type QueueRow = {
  id: string;
  displayName: string;
  category: string;
  city: string;
  status: VerificationStatus;
  /** When it entered this status. */
  since: Date;
  documents: number;
  warnings: number;
};

/** Profiles in one status, oldest first (first come, first served). Staff only: the route checks the role. */
export async function moderationQueue(status: QueueStatus, page: number): Promise<{ rows: QueueRow[]; total: number }> {
  const offset = (page - 1) * QUEUE_PAGE_SIZE;
  const { rows } = await db().query<QueueRow & { total: number }>(
    `SELECT p.id, p.display_name AS "displayName", p.category, p.city, p.verification_status AS status,
            coalesce(e.created_at, p.updated_at) AS since,
            (SELECT count(*)::int FROM verification_documents d WHERE d.specialist_profile_id = p.id) AS documents,
            coalesce((SELECT count(*)::int FROM jsonb_array_elements(r.details -> 'items') i WHERE i ->> 'result' = 'warn'), 0) AS warnings,
            count(*) OVER ()::int AS total
       FROM specialist_profiles p
       LEFT JOIN LATERAL (SELECT created_at FROM verification_events v WHERE v.specialist_profile_id = p.id AND v.to_status = p.verification_status ORDER BY v.id DESC LIMIT 1) e ON true
       LEFT JOIN LATERAL (SELECT details FROM verification_events v WHERE v.specialist_profile_id = p.id AND v.details IS NOT NULL ORDER BY v.id DESC LIMIT 1) r ON true
      WHERE p.verification_status = $1 AND NOT p.is_demo
      ORDER BY since, p.id
      LIMIT $2 OFFSET $3`,
    [status, QUEUE_PAGE_SIZE, offset],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

export type HistoryRow = { id: string; actor: "system" | "specialist" | "staff"; fromStatus: VerificationStatus | null; toStatus: VerificationStatus; reason: string; createdAt: Date };

export type ModerationCase = {
  profile: OwnProfile & {
    city: string; experienceYears: number; headline: string; bio: string; ownerId: string | null; isDemo: boolean;
    skills: string; interests: string; birthYear: number | null; gender: string | null; hasPhoto: boolean; hasPendingPhoto: boolean;
  };
  documents: DocumentRow[];
  report: CheckReport | null;
  history: HistoryRow[];
};

/** Everything a moderator needs to decide on one profile. No e-mail, phone or other contact data. */
export async function moderationCase(profileId: string): Promise<ModerationCase | null> {
  if (!isUuid(profileId)) return null;
  const { rows } = await db().query<ProfileDbRow & {
    city: string; experience_years: number; headline: string; bio: string; is_demo: boolean; skills: string; interests: string;
    birth_year: number | null; has_photo: boolean; has_pending_photo: boolean;
  }>(
    `SELECT ${PROFILE_COLS}, city, experience_years, headline, bio, is_demo, skills, interests, birth_year,
            photo_id IS NOT NULL AS has_photo, photo_pending_id IS NOT NULL AS has_pending_photo
       FROM specialist_profiles WHERE id = $1`,
    [profileId],
  );
  const r = rows[0];
  if (!r) return null;
  const [documents, events] = await Promise.all([
    listDocuments(r.id),
    db().query<{ id: string; actor_user_id: string | null; from_status: VerificationStatus | null; to_status: VerificationStatus; reason: string; details: unknown; created_at: Date }>(
      "SELECT id::text, actor_user_id, from_status, to_status, reason, details, created_at FROM verification_events WHERE specialist_profile_id = $1 ORDER BY id",
      [r.id],
    ),
  ]);
  const withReport = [...events.rows].reverse().find((e) => e.details);
  return {
    profile: {
      ...toOwn(r), city: r.city, experienceYears: r.experience_years, headline: r.headline, bio: r.bio, ownerId: r.user_id, isDemo: r.is_demo,
      skills: r.skills, interests: r.interests, birthYear: r.birth_year, gender: r.gender, hasPhoto: r.has_photo, hasPendingPhoto: r.has_pending_photo,
    },
    documents,
    report: withReport ? parseReport(withReport.details) : null,
    history: events.rows.map((e) => ({
      id: e.id,
      actor: e.actor_user_id === null ? "system" : e.actor_user_id === r.user_id ? "specialist" : "staff",
      fromStatus: e.from_status,
      toStatus: e.to_status,
      reason: e.reason,
      createdAt: e.created_at,
    })),
  };
}

/**
 * A moderator's decision. Staff only (the route checks the role); nobody decides on their own profile. The
 * transition and the reason rule come from state.ts; publication follows the status (only `confirmed` is public).
 */
export async function decide(actor: Viewer, profileId: string, action: ModerationAction, reason: string): Promise<Result<{ status: VerificationStatus; notices: Notice[] }>> {
  if (!isStaff(actor)) return { ok: false, error: "not_found" };
  if (!isUuid(profileId)) return { ok: false, error: "not_found" };
  if (reasonRequired(action) && reason.trim() === "") return { ok: false, error: "reason_required" };
  return transaction(async (client) => {
    const { rows } = await client.query<ProfileDbRow>(`SELECT ${PROFILE_COLS} FROM specialist_profiles WHERE id = $1 FOR UPDATE`, [profileId]);
    const profile = rows[0];
    if (!profile || profile.user_id === actor.id) return { ok: false, error: "not_found" };
    const to = moderationTarget(action, profile.verification_status);
    if (!to) return { ok: false, error: "invalid_transition" };
    await client.query(
      "UPDATE specialist_profiles SET verification_status = $2, is_published = $3, updated_at = now() WHERE id = $1",
      [profile.id, to, to === "confirmed"],
    );
    await client.query(
      "INSERT INTO verification_events (specialist_profile_id, actor_user_id, from_status, to_status, reason) VALUES ($1, $2, $3, $4, $5)",
      [profile.id, actor.id, profile.verification_status, to, reason],
    );
    // The specialist learns about the decision; the reason itself stays on the documents page.
    const notices = profile.user_id ? [await notify(client, { userId: profile.user_id, kind: "verification_decision", entityId: profile.id, status: to })] : [];
    return { ok: true, value: { status: to, notices } };
  });
}

// ---------- Document tickets (ADR 0015) ----------

export const TICKET_PAGE_SIZE = 20;

export type TicketRow = {
  id: string;
  kind: DocumentKind;
  reviewStatus: DocumentReviewStatus;
  uploadedAt: Date;
  reviewedAt: Date | null;
  profileId: string;
  displayName: string;
  category: string;
};

/**
 * Document tickets in one status: pending ones oldest first (first come, first served), decided ones latest decision
 * first. Staff only (the page checks the role); the viewer's own documents are never listed.
 */
export async function documentQueue(viewer: Viewer, status: DocumentReviewStatus, page: number): Promise<{ rows: TicketRow[]; total: number }> {
  if (!isStaff(viewer)) return { rows: [], total: 0 };
  const order = status === "pending" ? "d.created_at, d.id" : "d.reviewed_at DESC NULLS LAST, d.id";
  const { rows } = await db().query<TicketRow & { total: number }>(
    `SELECT d.id, d.kind, d.review_status AS "reviewStatus", d.created_at AS "uploadedAt", d.reviewed_at AS "reviewedAt",
            p.id AS "profileId", p.display_name AS "displayName", p.category, count(*) OVER ()::int AS total
       FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
      WHERE d.review_status = $1 AND NOT p.is_demo AND p.user_id IS DISTINCT FROM $2
      ORDER BY ${order}
      LIMIT $3 OFFSET $4`,
    [status, viewer.id, TICKET_PAGE_SIZE, (page - 1) * TICKET_PAGE_SIZE],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

/** Number of documents waiting for a decision (the moderation tab's counter). */
export async function pendingDocumentCount(viewer: Viewer): Promise<number> {
  if (!isStaff(viewer)) return 0;
  const { rows } = await db().query<{ n: number }>(
    `SELECT count(*)::int AS n FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
      WHERE d.review_status = 'pending' AND NOT p.is_demo AND p.user_id IS DISTINCT FROM $1`,
    [viewer.id],
  );
  return rows[0].n;
}

export type TicketHistoryRow = { id: string; actor: "specialist" | "staff" | "system"; fromStatus: DocumentReviewStatus | null; toStatus: DocumentReviewStatus; reason: string; createdAt: Date };

export type DocumentTicket = {
  document: DocumentRow & { reviewedAt: Date | null };
  /** The same file is attached to another profile (a warning for the moderator, not a verdict). */
  sharedWithOthers: boolean;
  case: ModerationCase;
  history: TicketHistoryRow[];
};

/**
 * One ticket for a moderator: the document, the owner's profile and questionnaire, the decision history. Staff only;
 * a moderator's own document looks like an unknown one. Opening it is logged as `review_open`.
 */
export async function documentTicket(viewer: Viewer, documentId: string): Promise<DocumentTicket | null> {
  if (!isStaff(viewer) || !isUuid(documentId)) return null;
  const { rows } = await db().query<DocumentRow & { reviewedAt: Date | null; profileId: string; ownerId: string | null; shared: boolean }>(
    `SELECT d.id, d.kind, d.file_name AS "fileName", d.mime_type AS "mimeType", d.size_bytes AS "sizeBytes", d.created_at AS "createdAt",
            d.review_status AS "reviewStatus", d.review_reason AS "reviewReason", d.reviewed_at AS "reviewedAt", p.id AS "profileId", p.user_id AS "ownerId",
            EXISTS (SELECT 1 FROM verification_documents o WHERE o.sha256 = d.sha256 AND o.specialist_profile_id <> d.specialist_profile_id) AS shared
       FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
      WHERE d.id = $1`,
    [documentId],
  );
  const row = rows[0];
  if (!row || row.ownerId === viewer.id) return null;
  const c = await moderationCase(row.profileId);
  if (!c) return null;
  const events = await db().query<{ id: string; actor_user_id: string | null; from_status: DocumentReviewStatus | null; to_status: DocumentReviewStatus; reason: string; created_at: Date }>(
    "SELECT id::text, actor_user_id, from_status, to_status, reason, created_at FROM document_review_events WHERE document_id = $1 ORDER BY id",
    [row.id],
  );
  await logAccess(db(), row.id, row.profileId, viewer.id, "review_open");
  const { profileId: _p, ownerId: _o, shared, ...document } = row;
  void _p;
  void _o;
  return {
    document,
    sharedWithOthers: shared,
    case: c,
    history: events.rows.map((e) => ({
      id: e.id,
      actor: e.actor_user_id === null ? "system" : e.actor_user_id === row.ownerId ? "specialist" : "staff",
      fromStatus: e.from_status,
      toStatus: e.to_status,
      reason: e.reason,
      createdAt: e.created_at,
    })),
  };
}

/**
 * A moderator's decision on one document ticket. Staff only; nobody decides on their own document. Recorded in
 * document_review_events and audit_events (ids and status codes only); the owner gets a notification and reads the
 * reason on the documents page.
 */
export async function decideDocument(
  actor: Viewer, documentId: string, action: DocumentReviewAction, rawReason: unknown,
): Promise<Result<{ status: DocumentReviewStatus; notices: Notice[] }>> {
  if (!isStaff(actor) || !isUuid(documentId)) return { ok: false, error: "not_found" };
  const reason = cleanReason(action, rawReason);
  if (reason === null) return { ok: false, error: "reason_required" };
  return transaction(async (client) => {
    const { rows } = await client.query<{ id: string; status: DocumentReviewStatus; profile_id: string; owner_id: string | null }>(
      `SELECT d.id, d.review_status AS status, p.id AS profile_id, p.user_id AS owner_id
         FROM verification_documents d JOIN specialist_profiles p ON p.id = d.specialist_profile_id
        WHERE d.id = $1
          FOR UPDATE OF d`,
      [documentId],
    );
    const doc = rows[0];
    if (!doc || doc.owner_id === actor.id) return { ok: false, error: "not_found" };
    const to = documentReviewTarget(action, doc.status);
    if (!to) return { ok: false, error: "invalid_transition" };
    await client.query(
      "UPDATE verification_documents SET review_status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1",
      [doc.id, to, reason, actor.id],
    );
    await client.query(
      "INSERT INTO document_review_events (document_id, specialist_profile_id, actor_user_id, from_status, to_status, reason) VALUES ($1, $2, $3, $4, $5, $6)",
      [doc.id, doc.profile_id, actor.id, doc.status, to, reason],
    );
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, $2, $3, $4)",
      [actor.id, `document.${action}`, doc.owner_id, JSON.stringify({ documentId: doc.id, profileId: doc.profile_id, from: doc.status, to })],
    );
    const notices = doc.owner_id ? [await notify(client, { userId: doc.owner_id, kind: "document_decision", entityId: doc.id, status: to })] : [];
    return { ok: true, value: { status: to, notices } };
  });
}

export type PublicDocument = { id: string; kind: DocumentKind; fileName: string; reviewedAt: Date | null };

/** Approved documents of a profile, for its public card. Pending and rejected ones are never returned. */
export async function approvedDocuments(profileId: string): Promise<PublicDocument[]> {
  if (!isUuid(profileId)) return [];
  const { rows } = await db().query<PublicDocument>(
    `SELECT id, kind, file_name AS "fileName", reviewed_at AS "reviewedAt" FROM verification_documents
      WHERE specialist_profile_id = $1 AND review_status = 'approved' ORDER BY reviewed_at, id`,
    [profileId],
  );
  return rows;
}
