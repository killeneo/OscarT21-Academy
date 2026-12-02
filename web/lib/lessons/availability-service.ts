// A specialist's weekly free time: database work. Server-only. Only the session user's own profile is read or changed.
import { db } from "@/lib/auth/db";
import { storedAvailability, type Availability } from "@/lib/cabinet/availability";

/** The free time of the session specialist's own profile, or null when they have no profile yet. */
export async function getSpecialistAvailability(userId: string): Promise<Availability | null> {
  const { rows } = await db().query<{ slots: unknown; tz: unknown }>(
    "SELECT availability AS slots, availability_tz AS tz FROM specialist_profiles WHERE user_id = $1",
    [userId],
  );
  return rows[0] ? storedAvailability(rows[0].slots, rows[0].tz) : null;
}

/**
 * Replaces the whole schedule (already checked by `checkAvailability`); `null` clears it and keeps the time zone.
 * Lessons already booked are not touched: they keep their own slots (lesson_series), so a schedule change never
 * cancels anything by itself. Returns false when the user has no specialist profile.
 */
export async function setSpecialistAvailability(userId: string, av: Availability | null): Promise<boolean> {
  const res = av
    ? await db().query(
        "UPDATE specialist_profiles SET availability = $2::jsonb, availability_tz = $3, updated_at = now() WHERE user_id = $1",
        [userId, JSON.stringify(av.slots), av.timezone],
      )
    : await db().query("UPDATE specialist_profiles SET availability = '[]'::jsonb, updated_at = now() WHERE user_id = $1", [userId]);
  return (res.rowCount ?? 0) === 1;
}
