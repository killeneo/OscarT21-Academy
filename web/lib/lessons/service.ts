// Regular lessons (lesson series): database work. Server-only.
//
// Who may do what (checked here, from the session user's id, never from the request body):
//   - book:   the client who owns an accepted request, once per request: a parent for one of their own children, an
//             individual (ADR 0011) for themself (`childId: "self"`, no child record);
//   - read:   the parent of the series and the owner of the specialist profile; anyone else gets "not found";
//   - cancel: either of those two sides, while the series is active.
import type { PoolClient } from "pg";
import { db } from "@/lib/auth/db";
import { storedAvailability, type Availability } from "@/lib/cabinet/availability";
import type { Notice } from "@/lib/notifications/kinds";
import { notify } from "@/lib/notifications/service";
import { cells, checkPicks, freeWindows, parseSubject, toUtc, type PickIssue, type Slot } from "./schedule";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export type LessonError = "not_found" | "invalid_transition" | "already_exists" | "slot_taken" | "invalid_input";
export type Result<T> = { ok: true; value: T } | { ok: false; error: LessonError; issue?: PickIssue };
export type Side = "parent" | "specialist";

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const v = await fn(client);
    await client.query("COMMIT");
    return v;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Only fields a specialist may see about a child: the label the parent chose, birth year and help directions. */
export type ChildCard = { label: string; birthYear: number; directions: string[] };

export type SeriesRow = {
  id: string;
  requestId: string;
  status: "active" | "cancelled";
  subject: string;
  slots: Slot[];
  timezone: string;
  createdAt: Date;
  cancelledAt: Date | null;
  helpDirection: string;
  specialistProfileId: string;
  specialistName: string;
  /** The contact name the parent entered in the request (for the specialist); the parent's own view does not need it. */
  parentName: string;
  child: ChildCard | null;
  /** Booked by a person for themself (ADR 0011, 0013: the request says so): there is no child record, by design. */
  forSelf: boolean;
  side: Side;
};

const SERIES_SELECT = `
  SELECT s.id, s.request_id, s.status, s.subject, s.slots, s.timezone, s.created_at, s.cancelled_at,
         r.help_direction, p.id AS specialist_profile_id, p.display_name AS specialist_name, r.contact_name,
         c.label AS child_label, c.birth_year AS child_birth_year, c.directions AS child_directions,
         CASE WHEN p.user_id = $1 THEN 'specialist' ELSE 'parent' END AS side,
         (s.child_id IS NULL AND r.for_self) AS for_self
    FROM lesson_series s
    JOIN service_requests r ON r.id = s.request_id
    JOIN specialist_profiles p ON p.id = s.specialist_profile_id
    LEFT JOIN child_profiles c ON c.id = s.child_id`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toSeries(r: any): SeriesRow {
  const slots = Array.isArray(r.slots) ? (r.slots as Slot[]).filter((s) => s && Number.isInteger(s.day) && Number.isInteger(s.start) && Number.isInteger(s.end)) : [];
  return {
    id: r.id,
    requestId: r.request_id,
    status: r.status,
    subject: r.subject,
    slots,
    timezone: r.timezone,
    createdAt: r.created_at,
    cancelledAt: r.cancelled_at,
    helpDirection: r.help_direction,
    specialistProfileId: r.specialist_profile_id,
    specialistName: r.specialist_name,
    parentName: r.side === "specialist" ? r.contact_name : "",
    child: r.child_birth_year === null || r.child_birth_year === undefined ? null : { label: r.child_label, birthYear: r.child_birth_year, directions: r.child_directions ?? [] },
    forSelf: r.for_self === true,
    side: r.side,
  };
}

/** One series, for its two sides only. */
export async function getSeriesForUser(userId: string, seriesId: string): Promise<SeriesRow | null> {
  if (!isUuid(seriesId)) return null;
  const { rows } = await db().query(`${SERIES_SELECT} WHERE s.id = $2::uuid AND (s.parent_user_id = $1 OR p.user_id = $1)`, [userId, seriesId]);
  return rows[0] ? toSeries(rows[0]) : null;
}

/** The active series of the user (as a parent or as the specialist), oldest first. */
export async function listActiveSeries(userId: string): Promise<SeriesRow[]> {
  const { rows } = await db().query(
    `${SERIES_SELECT} WHERE s.status = 'active' AND (s.parent_user_id = $1 OR p.user_id = $1) ORDER BY s.created_at, s.id LIMIT 200`,
    [userId],
  );
  return rows.map(toSeries);
}

/** Every series of the user, newest first (the diary lists cancelled ones too, read-only). */
export async function listAllSeries(userId: string): Promise<SeriesRow[]> {
  const { rows } = await db().query(
    `${SERIES_SELECT} WHERE (s.parent_user_id = $1 OR p.user_id = $1) ORDER BY s.status, s.created_at DESC, s.id LIMIT 200`,
    [userId],
  );
  return rows.map(toSeries);
}

/** The active series of a request, if the user is one of its sides. */
export async function activeSeriesOfRequest(userId: string, requestId: string): Promise<SeriesRow | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await db().query(
    `${SERIES_SELECT} WHERE s.request_id = $2::uuid AND s.status = 'active' AND (s.parent_user_id = $1 OR p.user_id = $1)`,
    [userId, requestId],
  );
  return rows[0] ? toSeries(rows[0]) : null;
}

export type BookingChild = { id: string; label: string; availability: Availability; windows: Slot[] };
/** The id an individual books under: lessons for themself, not for a child record. */
export const SELF_LEARNER = "self";
type Learner = { kind: "child"; id: string } | { kind: "self"; userId: string };

/** The whole week in `timezone`: an individual has no separate free-time record, the specialist's time decides. */
function wholeWeek(timezone: Availability["timezone"]): Availability {
  return { timezone, slots: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, start: 0, end: 1440 })) };
}
export type BookingContext = { specialist: Availability; children: BookingChild[] };

async function busyCells(q: PoolClient | ReturnType<typeof db>, specialistProfileId: string, learner: Learner): Promise<number[]> {
  const { rows } = await q.query<{ cell: number }>(
    learner.kind === "child"
      ? "SELECT DISTINCT cell FROM lesson_slot_holds WHERE specialist_profile_id = $1 OR child_id = $2::uuid"
      : "SELECT DISTINCT cell FROM lesson_slot_holds WHERE specialist_profile_id = $1 OR learner_user_id = $2::uuid",
    [specialistProfileId, learner.kind === "child" ? learner.id : learner.userId],
  );
  return rows.map((r) => r.cell);
}

/**
 * What the parent of an accepted request may book: the specialist's free time and, per own child, the free windows
 * (the specialist's free time ∩ the child's time, minus everything already booked for either of them). Null when the
 * request is not the parent's, not accepted, or already has an active series.
 */
export async function bookingContext(parentUserId: string, requestId: string): Promise<BookingContext | null> {
  if (!isUuid(requestId)) return null;
  const { rows } = await db().query<{ profile_id: string; slots: unknown; tz: unknown; for_self: boolean }>(
    `SELECT p.id AS profile_id, p.availability AS slots, p.availability_tz AS tz, r.for_self
       FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
      WHERE r.id = $1::uuid AND r.parent_user_id = $2 AND r.status = 'accepted'
        AND NOT EXISTS (SELECT 1 FROM lesson_series s WHERE s.request_id = r.id AND s.status = 'active')`,
    [requestId, parentUserId],
  );
  const r = rows[0];
  if (!r) return null;
  const specialist = storedAvailability(r.slots, r.tz);
  if (r.for_self) {
    // A request for themself: one entry for themself, inside the specialist's free time minus everything booked for either.
    const availability = wholeWeek(specialist.timezone);
    const busy = await busyCells(db(), r.profile_id, { kind: "self", userId: parentUserId });
    const windows = freeWindows({ specialist: specialist.slots, specialistTz: specialist.timezone, child: availability.slots, childTz: availability.timezone, busyCells: busy });
    return { specialist, children: [{ id: SELF_LEARNER, label: "", availability, windows }] };
  }
  const kids = await db().query<{ id: string; label: string; slots: unknown; tz: unknown }>(
    "SELECT id, label, availability AS slots, availability_tz AS tz FROM child_profiles WHERE parent_user_id = $1 ORDER BY created_at, id",
    [parentUserId],
  );
  const children: BookingChild[] = [];
  for (const k of kids.rows) {
    const availability = storedAvailability(k.slots, k.tz);
    const busy = await busyCells(db(), r.profile_id, { kind: "child", id: k.id });
    const windows = freeWindows({ specialist: specialist.slots, specialistTz: specialist.timezone, child: availability.slots, childTz: availability.timezone, busyCells: busy });
    children.push({ id: k.id, label: k.label, availability, windows });
  }
  return { specialist, children };
}

/**
 * Books weekly slots for a child. One transaction: the request row and the specialist profile row are locked (so two
 * bookings for the same specialist run one after another), the picks are checked against the free windows as they are
 * now, then the series and its 30-minute holds are written. A unique violation on the holds (the child booked
 * elsewhere at that moment) means the slot was just taken.
 */
export async function bookSeries(
  parentUserId: string,
  requestId: string,
  body: { childId: unknown; slots: unknown; subject: unknown },
): Promise<Result<{ id: string; notices: Notice[] }>> {
  if (!isUuid(requestId)) return { ok: false, error: "not_found" };
  const subject = parseSubject(body.subject);
  if (subject === null) return { ok: false, error: "invalid_input", issue: "shape" };
  try {
    return await tx(async (c): Promise<Result<{ id: string; notices: Notice[] }>> => {
      const req = await c.query<{ status: string; profile_id: string; specialist_user_id: string; for_self: boolean }>(
        `SELECT r.status, r.specialist_profile_id AS profile_id, p.user_id AS specialist_user_id, r.for_self
           FROM service_requests r JOIN specialist_profiles p ON p.id = r.specialist_profile_id
          WHERE r.id = $1::uuid AND r.parent_user_id = $2 FOR UPDATE OF r`,
        [requestId, parentUserId],
      );
      const r = req.rows[0];
      if (!r) return { ok: false, error: "not_found" };
      // A request for a child books for a child id; one for themself only for themself (the request decides, ADR 0013).
      const shapeOk = r.for_self ? body.childId === SELF_LEARNER || body.childId === undefined || body.childId === null : isUuid(body.childId);
      if (!shapeOk) return { ok: false, error: "invalid_input", issue: "shape" };
      const learner: Learner = r.for_self ? { kind: "self", userId: parentUserId } : { kind: "child", id: body.childId as string };
      const childId = learner.kind === "child" ? learner.id : null;
      if (r.status !== "accepted") return { ok: false, error: "invalid_transition" };
      const prof = await c.query<{ slots: unknown; tz: unknown }>(
        "SELECT availability AS slots, availability_tz AS tz FROM specialist_profiles WHERE id = $1 FOR UPDATE",
        [r.profile_id],
      );
      const existing = await c.query("SELECT 1 FROM lesson_series WHERE request_id = $1 AND status = 'active'", [requestId]);
      if (existing.rows.length > 0) return { ok: false, error: "already_exists" };
      const specialist = storedAvailability(prof.rows[0].slots, prof.rows[0].tz);
      let child: Availability;
      if (learner.kind === "child") {
        const kid = await c.query<{ slots: unknown; tz: unknown }>(
          "SELECT availability AS slots, availability_tz AS tz FROM child_profiles WHERE id = $1 AND parent_user_id = $2",
          [learner.id, parentUserId],
        );
        if (!kid.rows[0]) return { ok: false, error: "not_found" };
        child = storedAvailability(kid.rows[0].slots, kid.rows[0].tz);
      } else {
        child = wholeWeek(specialist.timezone);
      }
      const windows = freeWindows({
        specialist: specialist.slots, specialistTz: specialist.timezone, child: child.slots, childTz: child.timezone,
        busyCells: await busyCells(c, r.profile_id, learner),
      });
      const picked = checkPicks(body.slots, windows, specialist.timezone);
      if (!picked.ok) return picked.issue === "outside" ? { ok: false, error: "slot_taken", issue: "outside" } : { ok: false, error: "invalid_input", issue: picked.issue };

      const ins = await c.query<{ id: string }>(
        `INSERT INTO lesson_series (request_id, specialist_profile_id, parent_user_id, child_id, subject, slots, timezone)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) RETURNING id`,
        [requestId, r.profile_id, parentUserId, childId, subject, JSON.stringify(picked.slots), specialist.timezone],
      );
      const id = ins.rows[0].id;
      await c.query(
        `INSERT INTO lesson_slot_holds (series_id, specialist_profile_id, child_id, learner_user_id, cell)
         SELECT $1, $2, $3, $4, unnest($5::smallint[])`,
        [id, r.profile_id, childId, learner.kind === "self" ? parentUserId : null, cells(toUtc(picked.slots, specialist.timezone))],
      );
      const notice = await notify(c, { userId: r.specialist_user_id, kind: "lesson_booked", entityId: id, status: null });
      return { ok: true, value: { id, notices: [notice] } };
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") return { ok: false, error: "slot_taken" };
    throw err;
  }
}

/** Cancels an active series; either side may. The other side is notified. */
export async function cancelSeries(userId: string, seriesId: string): Promise<Result<{ notices: Notice[] }>> {
  if (!isUuid(seriesId)) return { ok: false, error: "not_found" };
  return tx(async (c) => {
    const { rows } = await c.query<{ status: string; parent_user_id: string; specialist_user_id: string }>(
      `SELECT s.status, s.parent_user_id, p.user_id AS specialist_user_id
         FROM lesson_series s JOIN specialist_profiles p ON p.id = s.specialist_profile_id
        WHERE s.id = $1::uuid AND (s.parent_user_id = $2 OR p.user_id = $2) FOR UPDATE OF s`,
      [seriesId, userId],
    );
    const s = rows[0];
    if (!s) return { ok: false as const, error: "not_found" as const };
    if (s.status !== "active") return { ok: false as const, error: "invalid_transition" as const };
    await c.query("UPDATE lesson_series SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE id = $1", [seriesId, userId]);
    await c.query("DELETE FROM lesson_slot_holds WHERE series_id = $1", [seriesId]);
    const other = s.parent_user_id === userId ? s.specialist_user_id : s.parent_user_id;
    const notice = await notify(c, { userId: other, kind: "lesson_cancelled", entityId: seriesId, status: null });
    return { ok: true as const, value: { notices: [notice] } };
  });
}

/**
 * Ends the active series of a request inside the caller's transaction, when the request itself is cancelled or
 * completed (the request status notification already tells the other side).
 */
export async function endSeriesOfRequest(c: PoolClient, requestId: string, actorUserId: string): Promise<void> {
  const { rows } = await c.query<{ id: string }>(
    "UPDATE lesson_series SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2 WHERE request_id = $1 AND status = 'active' RETURNING id",
    [requestId, actorUserId],
  );
  if (rows.length > 0) await c.query("DELETE FROM lesson_slot_holds WHERE series_id = ANY($1::uuid[])", [rows.map((r) => r.id)]);
}
