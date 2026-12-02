// Notifications: database work and e-mail copies. Server-only.
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { sendNotificationEmail } from "@/lib/auth/mailer";
import { isEmailLocale, NOTIFICATIONS_PAGE_SIZE, type EmailLocale, type Notice, type NotificationKind } from "./kinds";

/**
 * Records a notification inside the caller's transaction, so it exists exactly when the event does. Returns the
 * notice for an e-mail copy that the route sends after the response (deliverEmails).
 */
export async function notify(client: PoolClient, notice: Notice): Promise<Notice> {
  await client.query(
    "INSERT INTO notifications (user_id, kind, entity_id, status) VALUES ($1, $2, $3, $4)",
    [notice.userId, notice.kind, notice.entityId, notice.status],
  );
  return notice;
}

/**
 * E-mail copies, after the response. Only to active accounts with a confirmed address that did not switch them off.
 * The letter says what happened and links to the site; no names, phones or comments are put into e-mail.
 */
export async function deliverEmails(notices: Notice[]): Promise<void> {
  for (const n of notices) {
    const { rows } = await db().query<{ email: string; locale: string | null }>(
      `SELECT email, locale FROM users
        WHERE id = $1 AND status = 'active' AND notify_email AND email IS NOT NULL AND email_verified_at IS NOT NULL`,
      [n.userId],
    );
    const u = rows[0];
    if (!u) continue;
    const lang: EmailLocale = isEmailLocale(u.locale) ? u.locale : "ru";
    await sendNotificationEmail(u.email, lang, n.kind, n.status);
  }
}

export type NotificationRow = { id: string; kind: NotificationKind; entityId: string | null; status: string | null; read: boolean; createdAt: Date };

export async function listNotifications(userId: string, page: number): Promise<{ rows: NotificationRow[]; total: number }> {
  const { rows } = await db().query<NotificationRow & { total: number }>(
    `SELECT id, kind, entity_id AS "entityId", status, read_at IS NOT NULL AS read, created_at AS "createdAt", count(*) OVER ()::int AS total
       FROM notifications WHERE user_id = $1
      ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
    [userId, NOTIFICATIONS_PAGE_SIZE, (page - 1) * NOTIFICATIONS_PAGE_SIZE],
  );
  return { rows: rows.map(({ total: _t, ...r }) => (void _t, r)), total: rows[0]?.total ?? 0 };
}

export async function unreadCount(userId: string): Promise<number> {
  const { rows } = await db().query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [userId]);
  return rows[0]?.n ?? 0;
}

/** Marks the user's own notifications as read: the given ids, or all of them. Other users' ids are ignored. */
export async function markRead(userId: string, ids: string[] | "all"): Promise<number> {
  const res =
    ids === "all"
      ? await db().query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [userId])
      : await db().query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::uuid[])", [userId, ids]);
  return res.rowCount ?? 0;
}

export async function notificationPreferences(userId: string): Promise<{ notifyEmail: boolean; locale: EmailLocale }> {
  const { rows } = await db().query<{ notify_email: boolean; locale: string | null }>("SELECT notify_email, locale FROM users WHERE id = $1", [userId]);
  return { notifyEmail: rows[0]?.notify_email ?? true, locale: isEmailLocale(rows[0]?.locale) ? (rows[0].locale as EmailLocale) : "ru" };
}

export async function setNotificationPreferences(userId: string, prefs: { notifyEmail: boolean; locale: EmailLocale }): Promise<void> {
  await db().query("UPDATE users SET notify_email = $2, locale = $3, updated_at = now() WHERE id = $1", [userId, prefs.notifyEmail, prefs.locale]);
}

/** Remembers the language a user signed up in (for e-mail), unless they already chose one. */
export async function rememberLocale(userId: string, lang: string): Promise<void> {
  if (!isEmailLocale(lang)) return;
  await db().query("UPDATE users SET locale = $2 WHERE id = $1 AND locale IS NULL", [userId, lang]);
}
