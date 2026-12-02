// Pure rules of a child's weekly availability: on which weekdays and at what local time the child can have lessons.
// Shared by the settings form (instant, field-level errors) and the API (the authority). No imports, unit-tested.
//
// Times are the family's wall-clock time in one IANA time zone (no UTC conversion): "Monday 15:00–17:00 Tashkent".

export const SLOT_STEP_MINUTES = 30;
export const DAY_MINUTES = 24 * 60;
export const MAX_SLOTS_PER_DAY = 6;
export const MAX_SLOTS = 7 * MAX_SLOTS_PER_DAY;
/** Weekdays as ISO numbers: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** Time zones offered to the family (CIS launch markets). Their display names live in the dictionaries. */
export const TIMEZONES = ["Asia/Tashkent", "Asia/Almaty", "Asia/Bishkek", "Asia/Dushanbe", "Asia/Ashgabat", "Europe/Moscow"] as const;
export const DEFAULT_TIMEZONE: Timezone = "Asia/Tashkent";
/** Longest summary that fits the request's "convenient time" field. */
export const SUMMARY_MAX = 300;

export type Timezone = (typeof TIMEZONES)[number];
/** One interval; `start` and `end` are minutes since local midnight, `end` may be 1440 (24:00). */
export type Slot = { day: number; start: number; end: number };
export type Availability = { timezone: Timezone; slots: Slot[] };
export type AvailabilityIssue =
  | { code: "shape" | "timezone" }
  | { code: "day" | "time" | "order" | "overlap" | "too_many"; index: number };

export const isTimezone = (v: unknown): v is Timezone => typeof v === "string" && (TIMEZONES as readonly string[]).includes(v);

/** "HH:MM" on the 30-minute grid → minutes, or null. "24:00" is valid only as an end (`allowMidnightEnd`). */
export function parseTime(value: unknown, allowMidnightEnd = false): number | null {
  if (typeof value !== "string") return null;
  const m = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(value);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  if (minutes % SLOT_STEP_MINUTES !== 0) return null;
  if (minutes > DAY_MINUTES || (minutes === DAY_MINUTES && !allowMidnightEnd)) return null;
  return minutes;
}

export function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Every value a start select offers (00:00 … 23:30) and an end select offers (00:30 … 24:00). */
export const START_TIMES = Array.from({ length: DAY_MINUTES / SLOT_STEP_MINUTES }, (_, i) => i * SLOT_STEP_MINUTES);
export const END_TIMES = START_TIMES.map((t) => t + SLOT_STEP_MINUTES);

/**
 * Checks `{ timezone, slots: [{ day, start: "HH:MM", end: "HH:MM" }] }`. On success the slots are sorted by day and
 * time, and back-to-back intervals of a day (15:00–16:00 + 16:00–17:00) are joined. Overlapping intervals are an
 * error pointing at the later one (by its index in the input) so the form can mark that row.
 */
export function checkAvailability(body: unknown): { ok: true; value: Availability } | { ok: false; issue: AvailabilityIssue } {
  if (!body || typeof body !== "object") return { ok: false, issue: { code: "shape" } };
  const b = body as Record<string, unknown>;
  if (!isTimezone(b.timezone)) return { ok: false, issue: { code: "timezone" } };
  if (!Array.isArray(b.slots) || b.slots.length > MAX_SLOTS) return { ok: false, issue: { code: "shape" } };

  const parsed: (Slot & { index: number })[] = [];
  const perDay = new Map<number, number>();
  for (let index = 0; index < b.slots.length; index++) {
    const raw = b.slots[index];
    if (!raw || typeof raw !== "object") return { ok: false, issue: { code: "shape" } };
    const r = raw as Record<string, unknown>;
    const day = r.day;
    if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 7) return { ok: false, issue: { code: "day", index } };
    const start = parseTime(r.start);
    const end = parseTime(r.end, true);
    if (start === null || end === null) return { ok: false, issue: { code: "time", index } };
    if (start >= end) return { ok: false, issue: { code: "order", index } };
    const n = (perDay.get(day) ?? 0) + 1;
    if (n > MAX_SLOTS_PER_DAY) return { ok: false, issue: { code: "too_many", index } };
    perDay.set(day, n);
    parsed.push({ day, start, end, index });
  }

  parsed.sort((a, z) => a.day - z.day || a.start - z.start || a.end - z.end);
  const slots: Slot[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i];
    const prev = slots[slots.length - 1];
    if (prev && prev.day === cur.day && cur.start < prev.end) {
      // Report the row the parent entered later, which is the one to fix.
      return { ok: false, issue: { code: "overlap", index: Math.max(cur.index, parsed[i - 1].index) } };
    }
    if (prev && prev.day === cur.day && cur.start === prev.end) prev.end = cur.end;
    else slots.push({ day: cur.day, start: cur.start, end: cur.end });
  }
  return { ok: true, value: { timezone: b.timezone, slots } };
}

/** A stored value (jsonb) read back defensively: anything malformed counts as "no schedule". */
export function storedAvailability(slots: unknown, timezone: unknown): Availability {
  const tz = isTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const r = checkAvailability({
    timezone: tz,
    slots: Array.isArray(slots)
      ? slots.map((s) => (s && typeof s === "object" ? { day: (s as Slot).day, start: formatTime(Number((s as Slot).start)), end: formatTime(Number((s as Slot).end)) } : s))
      : [],
  });
  return r.ok ? r.value : { timezone: tz, slots: [] };
}

/**
 * One line for people: days with the same hours are grouped, e.g. "Mon, Wed 15:00–17:00; Sat 10:00–12:00 (Tashkent)".
 * `dayNames[0]` is Monday. Empty string when there are no slots. Never longer than `SUMMARY_MAX` characters.
 */
export function summarizeAvailability(av: Availability, dayNames: readonly string[], timezoneName: string): string {
  if (av.slots.length === 0) return "";
  const byDay = new Map<number, string>();
  for (const s of av.slots) {
    const t = `${formatTime(s.start)}–${formatTime(s.end)}`;
    byDay.set(s.day, byDay.has(s.day) ? `${byDay.get(s.day)}, ${t}` : t);
  }
  const groups: { days: number[]; times: string }[] = [];
  for (const day of WEEKDAYS) {
    const times = byDay.get(day);
    if (!times) continue;
    const g = groups.find((x) => x.times === times);
    if (g) g.days.push(day);
    else groups.push({ days: [day], times });
  }
  const text = `${groups.map((g) => `${g.days.map((d) => dayNames[d - 1]).join(", ")} ${g.times}`).join("; ")} (${timezoneName})`;
  return [...text].length <= SUMMARY_MAX ? text : `${[...text].slice(0, SUMMARY_MAX - 1).join("")}…`;
}
