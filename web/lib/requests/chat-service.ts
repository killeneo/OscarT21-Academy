// Request chat: database work. Server-only. Rules live in ./chat.ts, the HTTP layer in app/api/requests/[id]/*.
//
// Access is always derived from the request row: the parent who sent it or the owner of the addressed profile.
// Everyone else, including moderators on these functions, gets "not_found" (no existence leak). Moderators and
// administrators read a chat only through staffOpenChat / readAttachment, which write audit_events.
// Message texts and file names are never logged.
import { isStaff, type RoleHolder } from "@/lib/auth/roles";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { notify } from "@/lib/notifications/service";
import type { Notice } from "@/lib/notifications/kinds";
import { documentStorage } from "@/lib/verification/storage";
import type { DocumentMime } from "@/lib/verification/files";
import { allow } from "@/lib/auth/rate-limit";
import { dailyLimit, sameLanguage, targetFor } from "@/lib/translate/langs";
import { translationProvider } from "@/lib/translate/provider";
import {
  ATTACHMENTS_PER_MESSAGE,
  ATTACHMENTS_PER_REQUEST,
  ATTACHMENT_BYTES_PER_REQUEST,
  MESSAGES_PAGE,
  POLL_BATCH,
  canWrite,
  chatVisible,
  shouldNotify,
  snippet,
  type NewMessage,
} from "./chat";
import { transaction } from "./service";
import type { RequestStatus } from "./state";
import { isUuid } from "./validate";

export type ChatSide = "parent" | "specialist";
export type ChatError =
  | "not_found"
  | "chat_closed"
  | "unavailable"
  | "invalid_input"
  | "forbidden"
  | "limit_reached"
  | "not_configured"
  | "translation_failed"
  | "rate_limited";
export type ChatResult<T> = { ok: true; value: T } | { ok: false; error: ChatError };

export type ChatAttachment = { id: string; fileName: string; mimeType: DocumentMime; size: number };
export type ChatMessage = {
  id: string;
  /** Change counter (bigint as a string): grows on every insert, edit and deletion. */
  seq: string;
  /** Who wrote it; null when the author's account no longer exists. */
  side: ChatSide | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  replyTo: { id: string; side: ChatSide | null; snippet: string; deleted: boolean; files: number } | null;
  attachments: ChatAttachment[];
};
export type ChatState = { status: RequestStatus; canWrite: boolean; lastSeq: string };

type Access = {
  side: ChatSide;
  status: RequestStatus;
  wasAccepted: boolean;
  bothActive: boolean;
  parentUserId: string;
  specialistUserId: string;
};

const ACCESS_SQL = `
  SELECT r.status, r.parent_user_id, p.user_id AS specialist_user_id,
         EXISTS (SELECT 1 FROM service_request_events e WHERE e.request_id = r.id AND e.to_status = 'accepted') AS was_accepted,
         (SELECT count(*) FROM users u WHERE u.id IN (r.parent_user_id, p.user_id) AND u.status = 'active') = 2 AS both_active
    FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
   WHERE r.id = $1::uuid`;

type Querier = Pick<PoolClient, "query">;

/** The caller's side of the request, or null for anyone who is not one of its two sides. */
async function access(q: Querier, userId: string, requestId: string, lock = false): Promise<Access | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await q.query<{
    status: RequestStatus;
    parent_user_id: string;
    specialist_user_id: string;
    was_accepted: boolean;
    both_active: boolean;
  }>(ACCESS_SQL + (lock ? " FOR SHARE OF r" : ""), [requestId]);
  const r = rows[0];
  if (!r) return null;
  const side: ChatSide | null = r.parent_user_id === userId ? "parent" : r.specialist_user_id === userId ? "specialist" : null;
  if (!side) return null;
  return {
    side,
    status: r.status,
    wasAccepted: r.was_accepted,
    bothActive: r.both_active,
    parentUserId: r.parent_user_id,
    specialistUserId: r.specialist_user_id,
  };
}

/** Access for reading: one of the two sides, and the chat exists (the request was accepted at some point). */
async function readAccess(q: Querier, userId: string, requestId: string): Promise<Access | null> {
  const a = await access(q, userId, requestId);
  return a && chatVisible(a.status, a.wasAccepted) ? a : null;
}

/** Access for writing: as for reading, plus an open chat and both accounts active. */
async function writeAccess(client: PoolClient, userId: string, requestId: string): Promise<ChatResult<Access>> {
  const a = await access(client, userId, requestId, true);
  if (!a || !chatVisible(a.status, a.wasAccepted)) return { ok: false, error: "not_found" };
  if (!canWrite(a.status)) return { ok: false, error: "chat_closed" };
  if (!a.bothActive) return { ok: false, error: "unavailable" };
  return { ok: true, value: a };
}

const MESSAGE_SQL = `
  SELECT m.id, m.seq::text AS seq, m.body, m.created_at, m.edited_at, m.deleted_at,
         CASE WHEN m.author_user_id = r.parent_user_id THEN 'parent' WHEN m.author_user_id = p.user_id THEN 'specialist' END AS side,
         rm.id AS reply_id, rm.body AS reply_body, rm.deleted_at IS NOT NULL AS reply_deleted,
         CASE WHEN rm.author_user_id = r.parent_user_id THEN 'parent' WHEN rm.author_user_id = p.user_id THEN 'specialist' END AS reply_side,
         (SELECT count(*) FROM request_message_attachments a2 WHERE a2.message_id = rm.id)::int AS reply_files,
         coalesce((SELECT json_agg(json_build_object('id', a.id, 'fileName', a.file_name, 'mimeType', a.mime_type, 'size', a.size_bytes)
                                   ORDER BY a.created_at, a.id)
                     FROM request_message_attachments a WHERE a.message_id = m.id), '[]'::json) AS attachments
    FROM request_messages m
    JOIN service_requests r ON r.id = m.request_id
    JOIN specialist_profiles p ON p.id = r.specialist_profile_id
    LEFT JOIN request_messages rm ON rm.id = m.reply_to_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toMessage(r: any): ChatMessage {
  return {
    id: r.id,
    seq: r.seq,
    side: r.side,
    body: r.deleted_at ? "" : r.body,
    createdAt: new Date(r.created_at).toISOString(),
    editedAt: r.edited_at ? new Date(r.edited_at).toISOString() : null,
    deleted: r.deleted_at !== null,
    replyTo: r.reply_id
      ? { id: r.reply_id, side: r.reply_side, snippet: r.reply_deleted ? "" : snippet(r.reply_body), deleted: r.reply_deleted, files: r.reply_files }
      : null,
    attachments: r.deleted_at ? [] : r.attachments,
  };
}

async function lastSeq(q: Querier, requestId: string): Promise<string> {
  const { rows } = await q.query<{ seq: string }>("SELECT coalesce(max(seq), 0)::text AS seq FROM request_messages WHERE request_id = $1", [requestId]);
  return rows[0].seq;
}

async function messageById(q: Querier, messageId: string): Promise<ChatMessage> {
  const { rows } = await q.query(`${MESSAGE_SQL} WHERE m.id = $1`, [messageId]);
  return toMessage(rows[0]);
}

/** The newest page of a chat plus the state the client polls from. Null = no chat for this user. */
export async function loadChat(userId: string, requestId: string): Promise<{ state: ChatState; side: ChatSide; messages: ChatMessage[]; hasOlder: boolean } | null> {
  const a = await readAccess(db(), userId, requestId);
  if (!a) return null;
  // The counter is read first: anything that lands after it is picked up by the next poll (the client ignores repeats).
  const seq = await lastSeq(db(), requestId);
  const { rows } = await db().query(`${MESSAGE_SQL} WHERE m.request_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT $2`, [requestId, MESSAGES_PAGE + 1]);
  const hasOlder = rows.length > MESSAGES_PAGE;
  const messages = rows.slice(0, MESSAGES_PAGE).reverse().map(toMessage);
  return { state: { status: a.status, canWrite: canWrite(a.status) && a.bothActive, lastSeq: seq }, side: a.side, messages, hasOlder };
}

/** Everything that changed after `after` (new, edited, deleted), oldest change first. */
export async function listChanges(userId: string, requestId: string, after: string): Promise<ChatResult<{ state: ChatState; messages: ChatMessage[] }>> {
  const a = await readAccess(db(), userId, requestId);
  if (!a) return { ok: false, error: "not_found" };
  const { rows } = await db().query(`${MESSAGE_SQL} WHERE m.request_id = $1 AND m.seq > $2::bigint ORDER BY m.seq LIMIT $3`, [requestId, after, POLL_BATCH]);
  const messages = rows.map(toMessage);
  // The cursor is what was actually returned. A separate "newest counter" query could already count a message that
  // committed after the list above was read, and the poller would then skip it for good.
  const seq = messages.length > 0 ? messages[messages.length - 1].seq : after;
  return { ok: true, value: { state: { status: a.status, canWrite: canWrite(a.status) && a.bothActive, lastSeq: seq }, messages } };
}

/** The page of messages written before `beforeId` (for "show earlier messages"), oldest first. */
export async function listOlder(userId: string, requestId: string, beforeId: string): Promise<ChatResult<{ messages: ChatMessage[]; hasOlder: boolean }>> {
  const a = await readAccess(db(), userId, requestId);
  if (!a || !isUuid(beforeId)) return { ok: false, error: "not_found" };
  const { rows } = await db().query(
    `${MESSAGE_SQL}
      WHERE m.request_id = $1
        AND (m.created_at, m.id) < (SELECT b.created_at, b.id FROM request_messages b WHERE b.id = $2::uuid AND b.request_id = $1)
      ORDER BY m.created_at DESC, m.id DESC LIMIT $3`,
    [requestId, beforeId, MESSAGES_PAGE + 1],
  );
  return { ok: true, value: { messages: rows.slice(0, MESSAGES_PAGE).reverse().map(toMessage), hasOlder: rows.length > MESSAGES_PAGE } };
}

/**
 * Sends a message. Attachments must be the sender's own unsent uploads to this request; an answer must point to a
 * message of this request. The other side is notified unless an unread chat notification is already waiting.
 */
export async function sendMessage(userId: string, requestId: string, input: NewMessage): Promise<ChatResult<{ message: ChatMessage; notices: Notice[] }>> {
  return transaction(async (client) => {
    await orderWrites(client, requestId);
    const w = await writeAccess(client, userId, requestId);
    if (!w.ok) return w;
    const a = w.value;
    if (input.replyToId) {
      const { rowCount } = await client.query("SELECT 1 FROM request_messages WHERE id = $1 AND request_id = $2", [input.replyToId, requestId]);
      if (!rowCount) return { ok: false as const, error: "invalid_input" as const };
    }
    if (input.attachmentIds.length > 0) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM request_message_attachments
          WHERE id = ANY($1::uuid[]) AND request_id = $2 AND uploader_user_id = $3 AND message_id IS NULL FOR UPDATE`,
        [input.attachmentIds, requestId, userId],
      );
      if (rowCount !== input.attachmentIds.length) return { ok: false as const, error: "invalid_input" as const };
    }
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO request_messages (request_id, author_user_id, body, reply_to_id) VALUES ($1, $2, $3, $4) RETURNING id",
      [requestId, userId, input.body, input.replyToId],
    );
    const id = rows[0].id;
    if (input.attachmentIds.length > 0) {
      await client.query("UPDATE request_message_attachments SET message_id = $1 WHERE id = ANY($2::uuid[])", [id, input.attachmentIds]);
    }
    // The sender has read everything up to their own message.
    await upsertRead(client, requestId, userId, id);

    const recipient = a.side === "parent" ? a.specialistUserId : a.parentUserId;
    const { rowCount: waiting } = await client.query(
      "SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'request_message' AND entity_id = $2 AND read_at IS NULL LIMIT 1",
      [recipient, requestId],
    );
    const notices = shouldNotify(Boolean(waiting)) ? [await notify(client, { userId: recipient, kind: "request_message", entityId: requestId, status: null })] : [];
    return { ok: true as const, value: { message: await messageById(client, id), notices } };
  });
}

/** Locks a message of this request written by the caller and not deleted. */
async function ownMessage(client: PoolClient, userId: string, requestId: string, messageId: string): Promise<ChatResult<{ files: number }>> {
  if (!isUuid(messageId)) return { ok: false, error: "not_found" };
  const { rows } = await client.query<{ author_user_id: string | null; deleted: boolean; files: number }>(
    `SELECT m.author_user_id, m.deleted_at IS NOT NULL AS deleted,
            (SELECT count(*) FROM request_message_attachments a WHERE a.message_id = m.id)::int AS files
       FROM request_messages m WHERE m.id = $1 AND m.request_id = $2 FOR UPDATE OF m`,
    [messageId, requestId],
  );
  const m = rows[0];
  if (!m || m.deleted) return { ok: false, error: "not_found" };
  // The other side's message exists, but it is not the caller's to change.
  if (m.author_user_id !== userId) return { ok: false, error: "forbidden" };
  return { ok: true, value: { files: m.files } };
}

/** Changes the text of the caller's own message while the chat is open. Text may be empty only if files remain. */
export async function editMessage(userId: string, requestId: string, messageId: string, body: string): Promise<ChatResult<{ message: ChatMessage }>> {
  return transaction(async (client) => {
    await orderWrites(client, requestId);
    const w = await writeAccess(client, userId, requestId);
    if (!w.ok) return w;
    const own = await ownMessage(client, userId, requestId, messageId);
    if (!own.ok) return own;
    if (body === ""&& own.value.files === 0) return { ok: false as const, error: "invalid_input" as const };
    const changed = await client.query(
      "UPDATE request_messages SET body = $2, edited_at = now(), seq = nextval('request_message_seq') WHERE id = $1 AND body IS DISTINCT FROM $2",
      [messageId, body],
    );
    // Cached translations are of the old text.
    if (changed.rowCount) await client.query("DELETE FROM request_message_translations WHERE message_id = $1", [messageId]);
    return { ok: true as const, value: { message: await messageById(client, messageId) } };
  });
}

/**
 * Deletes the caller's own message while the chat is open: the text and the files go, a tombstone stays so answers
 * to it keep their place. Files are removed from storage after the commit.
 */
export async function deleteMessage(userId: string, requestId: string, messageId: string): Promise<ChatResult<{ message: ChatMessage }>> {
  const storage = documentStorage("chat");
  let fileIds: string[] = [];
  const result = await transaction(async (client) => {
    await orderWrites(client, requestId);
    const w = await writeAccess(client, userId, requestId);
    if (!w.ok) return w;
    const own = await ownMessage(client, userId, requestId, messageId);
    if (!own.ok) return own;
    const removed = await client.query<{ id: string }>("DELETE FROM request_message_attachments WHERE message_id = $1 RETURNING id", [messageId]);
    fileIds = removed.rows.map((r) => r.id);
    await client.query("UPDATE request_messages SET body = '', deleted_at = now(), seq = nextval('request_message_seq') WHERE id = $1", [messageId]);
    await client.query("DELETE FROM request_message_translations WHERE message_id = $1", [messageId]);
    return { ok: true as const, value: { message: await messageById(client, messageId) } };
  });
  if (result.ok && storage) for (const id of fileIds) await storage.remove(id).catch(() => {});
  return result;
}

/**
 * Message counters come from one shared sequence, but a row only becomes visible at commit. Two writers in the same
 * chat could otherwise commit out of order, and a poller that already passed the higher counter would never see the
 * lower one. Writers of one chat take turns (the lock lasts until commit), so counters become visible in order.
 */
async function orderWrites(client: PoolClient, requestId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`chat-seq:${requestId}`]);
}

async function upsertRead(q: Querier, requestId: string, userId: string, messageId: string): Promise<void> {
  await q.query(
    `INSERT INTO request_message_reads (request_id, user_id, last_read_at)
     SELECT $1, $2, m.created_at FROM request_messages m WHERE m.id = $3 AND m.request_id = $1
     ON CONFLICT (request_id, user_id) DO UPDATE SET last_read_at = GREATEST(request_message_reads.last_read_at, EXCLUDED.last_read_at)`,
    [requestId, userId, messageId],
  );
}

/**
 * Marks the chat read up to a message the client has shown (never "now": a message that arrived in between stays
 * unread). Also marks the caller's chat notifications for this request read, so the next message notifies again.
 */
export async function markChatRead(userId: string, requestId: string, lastMessageId: string): Promise<ChatResult<null>> {
  const a = await readAccess(db(), userId, requestId);
  if (!a || !isUuid(lastMessageId)) return { ok: false, error: "not_found" };
  await upsertRead(db(), requestId, userId, lastMessageId);
  await db().query(
    "UPDATE notifications SET read_at = now() WHERE user_id = $1 AND kind = 'request_message' AND entity_id = $2 AND read_at IS NULL",
    [userId, requestId],
  );
  return { ok: true, value: null };
}

/** Unread messages from the other side per request, for the request list. */
export async function unreadByRequest(userId: string, requestIds: string[]): Promise<Map<string, number>> {
  if (requestIds.length === 0) return new Map();
  const { rows } = await db().query<{ request_id: string; n: number }>(
    `SELECT m.request_id, count(*)::int AS n
       FROM request_messages m
       LEFT JOIN request_message_reads rd ON rd.request_id = m.request_id AND rd.user_id = $1
      WHERE m.request_id = ANY($2::uuid[]) AND m.author_user_id IS DISTINCT FROM $1 AND m.deleted_at IS NULL
        AND (rd.last_read_at IS NULL OR m.created_at > rd.last_read_at)
      GROUP BY m.request_id`,
    [userId, requestIds],
  );
  return new Map(rows.map((r) => [r.request_id, r.n]));
}

/** Which of these requests have a chat (accepted at some point), for links in the request list. */
export async function requestsWithChat(requestIds: string[]): Promise<Set<string>> {
  if (requestIds.length === 0) return new Set();
  const { rows } = await db().query<{ request_id: string }>(
    "SELECT DISTINCT request_id FROM service_request_events WHERE request_id = ANY($1::uuid[]) AND to_status = 'accepted'",
    [requestIds],
  );
  return new Set(rows.map((r) => r.request_id));
}

const PENDING_TTL = "1 day";

/**
 * Stores an uploaded file as an unsent attachment of this request (the client sends it with the next message).
 * The caller's own unsent uploads older than a day are cleaned up on the way.
 */
export async function uploadAttachment(
  userId: string,
  requestId: string,
  file: { fileName: string; mimeType: DocumentMime; bytes: Uint8Array },
): Promise<ChatResult<ChatAttachment>> {
  const storage = documentStorage("chat");
  if (!storage) return { ok: false, error: "not_configured" };
  let written: string | null = null;
  let stale: string[] = [];
  try {
    const result = await transaction(async (client) => {
      // The limits below are checked and then used (count, then insert). writeAccess takes only a shared lock on the
      // request, so parallel uploads would all see the same old count and exceed the caps. One upload per request at
      // a time: a transaction-level advisory lock, released at commit or rollback.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`chat-attachment:${requestId}`]);
      const w = await writeAccess(client, userId, requestId);
      if (!w.ok) return w;
      const old = await client.query<{ id: string }>(
        `DELETE FROM request_message_attachments WHERE uploader_user_id = $1 AND message_id IS NULL AND created_at < now() - interval '${PENDING_TTL}' RETURNING id`,
        [userId],
      );
      stale = old.rows.map((r) => r.id);
      const { rows: counts } = await client.query<{ total: number; pending: number; bytes: string }>(
        `SELECT count(*)::int AS total, (count(*) FILTER (WHERE uploader_user_id = $2 AND message_id IS NULL))::int AS pending,
                coalesce(sum(size_bytes), 0)::text AS bytes
           FROM request_message_attachments WHERE request_id = $1`,
        [requestId, userId],
      );
      if (
        counts[0].total >= ATTACHMENTS_PER_REQUEST || counts[0].pending >= ATTACHMENTS_PER_MESSAGE ||
        Number(counts[0].bytes) + file.bytes.byteLength > ATTACHMENT_BYTES_PER_REQUEST
      ) {
        return { ok: false as const, error: "limit_reached" as const };
      }
      const sha256 = createHash("sha256").update(file.bytes).digest();
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO request_message_attachments (request_id, uploader_user_id, file_name, mime_type, size_bytes, sha256)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [requestId, userId, file.fileName, file.mimeType, file.bytes.byteLength, sha256],
      );
      const id = rows[0].id;
      await storage.put(id, file.bytes);
      written = id;
      return { ok: true as const, value: { id, fileName: file.fileName, mimeType: file.mimeType, size: file.bytes.byteLength } };
    });
    for (const id of stale) await storage.remove(id).catch(() => {});
    return result;
  } catch (err) {
    if (written) await storage.remove(written).catch(() => {});
    throw err;
  }
}

/** Removes one of the caller's own unsent uploads (the "remove" button next to a chosen file). */
export async function deletePendingAttachment(userId: string, requestId: string, attachmentId: string): Promise<ChatResult<null>> {
  if (!isUuid(requestId) || !isUuid(attachmentId)) return { ok: false, error: "not_found" };
  const { rowCount } = await db().query(
    "DELETE FROM request_message_attachments WHERE id = $1 AND request_id = $2 AND uploader_user_id = $3 AND message_id IS NULL",
    [attachmentId, requestId, userId],
  );
  if (!rowCount) return { ok: false, error: "not_found" };
  await documentStorage("chat")?.remove(attachmentId).catch(() => {});
  return { ok: true, value: null };
}

/**
 * Reads an attachment for download. The two sides see the files of sent messages (and the uploader their unsent
 * one); moderators and administrators see files of sent messages, and every such view is written to audit_events.
 * Everyone else gets null (404).
 */
export async function readAttachment(
  user: { id: string } & RoleHolder,
  requestId: string,
  attachmentId: string,
): Promise<{ meta: ChatAttachment; bytes: Buffer } | null> {
  if (!isUuid(requestId) || !isUuid(attachmentId)) return null;
  const storage = documentStorage("chat");
  if (!storage) return null;
  const { rows } = await db().query<{
    file_name: string;
    mime_type: DocumentMime;
    size_bytes: number;
    message_id: string | null;
    uploader_user_id: string | null;
    parent_user_id: string;
  }>(
    `SELECT a.file_name, a.mime_type, a.size_bytes, a.message_id, a.uploader_user_id, r.parent_user_id
       FROM request_message_attachments a JOIN service_requests r ON r.id = a.request_id
      WHERE a.id = $1 AND a.request_id = $2`,
    [attachmentId, requestId],
  );
  const row = rows[0];
  if (!row) return null;
  const staff = isStaff(user);
  let allowed = false;
  if (row.message_id === null) {
    allowed = row.uploader_user_id === user.id;
  } else if (await readAccess(db(), user.id, requestId)) {
    allowed = true;
  } else if (staff) {
    await db().query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, 'request_attachment.view', $2, $3)",
      [user.id, row.parent_user_id, { requestId, attachmentId }],
    );
    allowed = true;
  }
  if (!allowed) return null;
  const bytes = await storage.get(attachmentId);
  if (!bytes) return null;
  return { meta: { id: attachmentId, fileName: row.file_name, mimeType: row.mime_type, size: row.size_bytes }, bytes };
}

// ——— Machine translation (ADR 0007) ———

export type Translation = { text: string; sameLanguage: boolean; fallback: boolean; lang: string };

/**
 * Translates a message for one of the two sides into the language of their interface (Karakalpak readers get
 * Uzbek). Works in read-only chats too. Cached per message and language, so each text is paid for once; the cache
 * is written only if the message did not change while the provider answered. Paid calls are capped per day for the
 * whole server. Only the text and the target language go to the provider.
 */
export async function translateMessage(userId: string, requestId: string, messageId: string, locale: string): Promise<ChatResult<Translation>> {
  const target = targetFor(locale);
  if (!target || !isUuid(messageId)) return { ok: false, error: "invalid_input" };
  const a = await readAccess(db(), userId, requestId);
  if (!a) return { ok: false, error: "not_found" };
  const { rows } = await db().query<{ body: string; seq: string; cached: string | null; source: string | null }>(
    `SELECT m.body, m.seq::text AS seq, t.body AS cached, t.source_lang AS source
       FROM request_messages m
       LEFT JOIN request_message_translations t ON t.message_id = m.id AND t.target_lang = $3
      WHERE m.id = $1 AND m.request_id = $2 AND m.deleted_at IS NULL`,
    [messageId, requestId, target.provider],
  );
  const m = rows[0];
  if (!m) return { ok: false, error: "not_found" };
  if (m.body === "") return { ok: false, error: "invalid_input" };
  const base = { fallback: target.fallback, lang: target.html };
  if (m.cached !== null) return { ok: true, value: { text: m.cached, sameLanguage: sameLanguage(m.source, target.provider), ...base } };

  const provider = translationProvider();
  if (!provider) return { ok: false, error: "not_configured" };
  if (!(await allow("translate:global", dailyLimit(process.env.TRANSLATION_DAILY_LIMIT), 86400))) return { ok: false, error: "rate_limited" };
  const result = await provider(m.body, target.provider);
  if (!result.ok) return { ok: false, error: result.error === "not_configured" ? "not_configured" : "translation_failed" };
  const text = [...result.text].slice(0, 6000).join("");
  const source = result.detected && /^[a-z]{2,8}$/i.test(result.detected) ? result.detected.toLowerCase() : null;
  await db().query(
    `INSERT INTO request_message_translations (message_id, target_lang, body, source_lang)
     SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM request_messages WHERE id = $1 AND seq = $5::bigint AND deleted_at IS NULL)
     ON CONFLICT (message_id, target_lang) DO NOTHING`,
    [messageId, target.provider, text, source, m.seq],
  );
  return { ok: true, value: { text, sameLanguage: sameLanguage(source, target.provider), ...base } };
}

// ——— Moderators and administrators ———

export const STAFF_PAGE_SIZE = 20;
export type StaffChatRow = { id: string; status: RequestStatus; createdAt: Date; specialistName: string; messages: number; lastAt: Date | null };

/**
 * Requests that have a chat, newest activity first. Only what is needed to pick one: no parent names, phones or
 * message texts. Reading a chat needs a reason (staffOpenChat).
 */
export async function staffChatList(page: number): Promise<{ rows: StaffChatRow[]; total: number }> {
  const { rows } = await db().query<StaffChatRow & { total: number }>(
    `SELECT r.id, r.status, r.created_at AS "createdAt", p.display_name AS "specialistName",
            s.messages, s.last_at AS "lastAt", count(*) OVER ()::int AS total
       FROM service_requests r
       JOIN specialist_profiles p ON p.id = r.specialist_profile_id
       JOIN LATERAL (SELECT count(*) FILTER (WHERE m.deleted_at IS NULL)::int AS messages, max(m.created_at) AS last_at
                       FROM request_messages m WHERE m.request_id = r.id) s ON true
      WHERE EXISTS (SELECT 1 FROM request_messages m WHERE m.request_id = r.id)
      ORDER BY s.last_at DESC NULLS LAST, r.id
      LIMIT $1 OFFSET $2`,
    [STAFF_PAGE_SIZE, (page - 1) * STAFF_PAGE_SIZE],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

const STAFF_MAX_MESSAGES = 1000;

/**
 * A moderator or administrator reads a chat (read-only) with a stated reason, recorded in audit_events together
 * with the actor and the request. The parent is the audit target; the reason is the only free text stored.
 */
export async function staffOpenChat(
  staffUserId: string,
  requestId: string,
  reason: string,
): Promise<ChatResult<{ status: RequestStatus; specialistName: string; messages: ChatMessage[]; truncated: boolean }>> {
  if (!isUuid(requestId)) return { ok: false, error: "not_found" };
  return transaction(async (client) => {
    const { rows } = await client.query<{ status: RequestStatus; parent_user_id: string; specialist_user_id: string; display_name: string }>(
      `SELECT r.status, r.parent_user_id, p.user_id AS specialist_user_id, p.display_name
         FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
        WHERE r.id = $1 AND EXISTS (SELECT 1 FROM request_messages m WHERE m.request_id = r.id)`,
      [requestId],
    );
    const r = rows[0];
    if (!r) return { ok: false as const, error: "not_found" as const };
    // Nobody reviews a conversation they take part in.
    if (r.parent_user_id === staffUserId || r.specialist_user_id === staffUserId) return { ok: false as const, error: "forbidden" as const };
    await client.query(
      "INSERT INTO audit_events (actor_user_id, action, target_user_id, details) VALUES ($1, 'request_chat.view', $2, $3)",
      [staffUserId, r.parent_user_id, { requestId, reason }],
    );
    const msgs = await client.query(`${MESSAGE_SQL} WHERE m.request_id = $1 ORDER BY m.created_at, m.id LIMIT $2`, [requestId, STAFF_MAX_MESSAGES + 1]);
    return {
      ok: true as const,
      value: {
        status: r.status,
        specialistName: r.display_name,
        messages: msgs.rows.slice(0, STAFF_MAX_MESSAGES).map(toMessage),
        truncated: msgs.rows.length > STAFF_MAX_MESSAGES,
      },
    };
  });
}
