// Lesson diary (test version, ADR 0008): database work. Server-only. Kept apart from the rest of the app so the diary
// can later move to its own subdomain; it depends only on lesson series.
//
// Who may do what (from the session user's id): the specialist of a series writes, edits and deletes its entries while
// the series is active; the parent of the series reads them; anyone else gets "not found".
import { db } from "@/lib/auth/db";
import { getSeriesForUser, isUuid, tx, type SeriesRow } from "@/lib/lessons/service";
import type { Notice } from "@/lib/notifications/kinds";
import { notify } from "@/lib/notifications/service";
import type { EntryInput } from "./validate";

export type DiaryError = "not_found" | "forbidden" | "invalid_transition";
export type DiaryResult<T> = { ok: true; value: T } | { ok: false; error: DiaryError };
export type DiaryEntry = EntryInput & { id: string; createdAt: Date; updatedAt: Date };

const COLS = `id, to_char(lesson_date, 'YYYY-MM-DD') AS "lessonDate", topic, homework, grade, comment, created_at AS "createdAt", updated_at AS "updatedAt"`;

/** A series with its entries (newest lesson first), for its two sides only. */
export async function loadDiary(userId: string, seriesId: string): Promise<{ series: SeriesRow; entries: DiaryEntry[] } | null> {
  const series = await getSeriesForUser(userId, seriesId);
  if (!series) return null;
  const { rows } = await db().query<DiaryEntry>(`SELECT ${COLS} FROM diary_entries WHERE series_id = $1 ORDER BY lesson_date DESC LIMIT 200`, [series.id]);
  return { series, entries: rows };
}

/** The latest entries of all the user's series (for the diary start page). */
export async function latestEntries(userId: string, limit = 10): Promise<(DiaryEntry & { seriesId: string })[]> {
  const { rows } = await db().query<DiaryEntry & { seriesId: string }>(
    `SELECT e.id, to_char(e.lesson_date, 'YYYY-MM-DD') AS "lessonDate", e.topic, e.homework, e.grade, e.comment,
            e.created_at AS "createdAt", e.updated_at AS "updatedAt", e.series_id AS "seriesId"
       FROM diary_entries e JOIN lesson_series s ON s.id = e.series_id JOIN specialist_profiles p ON p.id = s.specialist_profile_id
      WHERE s.parent_user_id = $1 OR p.user_id = $1
      ORDER BY e.lesson_date DESC, e.created_at DESC LIMIT $2`,
    [userId, limit],
  );
  return rows;
}

/** The booking date of a series as "YYYY-MM-DD" (the earliest lesson date an entry may have). */
export async function seriesStartDate(seriesId: string): Promise<string | null> {
  const { rows } = await db().query<{ d: string }>("SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM lesson_series WHERE id = $1", [seriesId]);
  return rows[0]?.d ?? null;
}

type Owner = { status: string; side: "parent" | "specialist"; parent_user_id: string };


/**
 * Creates the entry of a lesson date, or replaces it when one exists. Only the specialist of an active series; the
 * parent may read but not write (403), anyone else gets 404. The parent is notified of a new entry (not of edits).
 */
export async function saveEntry(userId: string, seriesId: string, input: EntryInput): Promise<DiaryResult<{ id: string; created: boolean; notices: Notice[] }>> {
  if (!isUuid(seriesId)) return { ok: false, error: "not_found" };
  return tx(async (c) => {
    const { rows } = await c.query<Owner>(
      `SELECT s.status, s.parent_user_id, CASE WHEN p.user_id = $2 THEN 'specialist' ELSE 'parent' END AS side
         FROM lesson_series s JOIN specialist_profiles p ON p.id = s.specialist_profile_id
        WHERE s.id = $1::uuid AND (s.parent_user_id = $2 OR p.user_id = $2) FOR UPDATE OF s`,
      [seriesId, userId],
    );
    const s = rows[0];
    if (!s) return { ok: false as const, error: "not_found" as const };
    if (s.side !== "specialist") return { ok: false as const, error: "forbidden" as const };
    if (s.status !== "active") return { ok: false as const, error: "invalid_transition" as const };
    const r = await c.query<{ id: string; created: boolean }>(
      `INSERT INTO diary_entries (series_id, lesson_date, topic, homework, grade, comment, author_user_id)
       VALUES ($1, $2::date, $3, $4, $5, $6, $7)
       ON CONFLICT (series_id, lesson_date) DO UPDATE
         SET topic = EXCLUDED.topic, homework = EXCLUDED.homework, grade = EXCLUDED.grade, comment = EXCLUDED.comment,
             author_user_id = EXCLUDED.author_user_id, updated_at = now()
       RETURNING id, (xmax = 0) AS created`,
      [seriesId, input.lessonDate, input.topic, input.homework, input.grade, input.comment, userId],
    );
    const { id, created } = r.rows[0];
    const notices = created ? [await notify(c, { userId: s.parent_user_id, kind: "diary_entry", entityId: seriesId, status: null })] : [];
    return { ok: true as const, value: { id, created, notices } };
  });
}

/** Deletes one entry of an active series; the specialist of the series only (the parent gets 403, others 404). */
export async function deleteEntry(userId: string, seriesId: string, entryId: string): Promise<DiaryResult<null>> {
  if (!isUuid(seriesId) || !isUuid(entryId)) return { ok: false, error: "not_found" };
  return tx(async (c) => {
    const { rows } = await c.query<Owner>(
      `SELECT s.status, s.parent_user_id, CASE WHEN p.user_id = $2 THEN 'specialist' ELSE 'parent' END AS side
         FROM lesson_series s JOIN specialist_profiles p ON p.id = s.specialist_profile_id
        WHERE s.id = $1::uuid AND (s.parent_user_id = $2 OR p.user_id = $2) FOR UPDATE OF s`,
      [seriesId, userId],
    );
    const s = rows[0];
    if (!s) return { ok: false as const, error: "not_found" as const };
    if (s.side !== "specialist") return { ok: false as const, error: "forbidden" as const };
    if (s.status !== "active") return { ok: false as const, error: "invalid_transition" as const };
    const del = await c.query("DELETE FROM diary_entries WHERE id = $1 AND series_id = $2", [entryId, seriesId]);
    return del.rowCount ? { ok: true as const, value: null } : { ok: false as const, error: "not_found" as const };
  });
}
