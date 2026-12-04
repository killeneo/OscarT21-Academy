// Pure rules of regular lessons (no imports from the app, unit-tested with node --test).
//
// A weekly schedule is a list of slots `{ day: 1..7 (ISO), start, end }` in minutes of local wall-clock time in one
// time zone. To compare a specialist's and a child's schedules that may be in different zones, everything is moved to
// "UTC week minutes": 0 = Monday 00:00 UTC, 10080 = the next Monday. The launch zones have no daylight saving time, so
// a fixed offset per zone is exact (checked against Intl in the tests).

export const WEEK = 7 * 24 * 60;
export const CELL = 30;
export const MIN_LESSON = 30;
export const MAX_LESSON = 180;
export const MAX_PICKS = 7;
export const SUBJECT_MAX = 80;

/** UTC offsets in minutes of the supported zones (lib/cabinet/availability.ts TIMEZONES). */
export const TZ_OFFSETS: Record<string, number> = {
  "Asia/Tashkent": 300,
  "Asia/Almaty": 300,
  "Asia/Bishkek": 360,
  "Asia/Dushanbe": 300,
  "Asia/Ashgabat": 300,
  "Europe/Moscow": 180,
};
export const offsetOf = (tz: string) => TZ_OFFSETS[tz] ?? 300;

export type Slot = { day: number; start: number; end: number };
/** Half-open range of UTC week minutes inside [0, WEEK). */
export type Range = [number, number];

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Sorts, drops empty and joins touching or overlapping ranges. */
export function normalize(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Range[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Adds `shift` minutes to a range and folds it into [0, WEEK), splitting at the week's end. */
function shiftRange([a, b]: Range, shift: number): Range[] {
  const len = b - a;
  if (len >= WEEK) return [[0, WEEK]];
  const s = mod(a + shift, WEEK);
  const e = s + len;
  return e <= WEEK ? [[s, e]] : [[s, WEEK], [0, e - WEEK]];
}

/** Local slots of zone `tz` → UTC week ranges. */
export function toUtc(slots: readonly Slot[], tz: string): Range[] {
  const off = offsetOf(tz);
  return normalize(slots.flatMap((s) => shiftRange([(s.day - 1) * 1440 + s.start, (s.day - 1) * 1440 + s.end], -off)));
}

/** UTC week ranges → local slots of zone `tz`, split at local midnight. */
export function fromUtc(ranges: readonly Range[], tz: string): Slot[] {
  const off = offsetOf(tz);
  const local = normalize(ranges.flatMap((r) => shiftRange(r, off)));
  const slots: Slot[] = [];
  for (const [a, b] of local) {
    let cur = a;
    while (cur < b) {
      const dayStart = Math.floor(cur / 1440) * 1440;
      const end = Math.min(b, dayStart + 1440);
      slots.push({ day: dayStart / 1440 + 1, start: cur - dayStart, end: end - dayStart });
      cur = end;
    }
  }
  return slots;
}

export function intersect(a: readonly Range[], b: readonly Range[]): Range[] {
  const out: Range[] = [];
  for (const [a0, a1] of a) for (const [b0, b1] of b) if (Math.max(a0, b0) < Math.min(a1, b1)) out.push([Math.max(a0, b0), Math.min(a1, b1)]);
  return normalize(out);
}

export function subtract(from: readonly Range[], minus: readonly Range[]): Range[] {
  let cur: Range[] = normalize([...from]);
  for (const [m0, m1] of minus) {
    cur = cur.flatMap(([a, b]): Range[] => {
      if (m1 <= a || m0 >= b) return [[a, b]];
      const parts: Range[] = [];
      if (m0 > a) parts.push([a, m0]);
      if (m1 < b) parts.push([m1, b]);
      return parts;
    });
  }
  return cur;
}

/** 30-minute cells (0 … WEEK/30 − 1) covered by UTC ranges: the unit of double-booking protection in the database. */
export function cells(ranges: readonly Range[]): number[] {
  const out = new Set<number>();
  for (const [a, b] of ranges) for (let t = Math.floor(a / CELL) * CELL; t < b; t += CELL) out.add(t / CELL);
  return [...out].sort((x, y) => x - y);
}

export const cellsToRanges = (list: readonly number[]): Range[] => normalize(list.map((c) => [c * CELL, c * CELL + CELL] as Range));

/**
 * Times a parent may book: the specialist's free time ∩ the child's time, minus cells already booked for the
 * specialist or the child. Returned in the specialist's zone (the zone lessons are stored in).
 */
export function freeWindows(input: {
  specialist: readonly Slot[];
  specialistTz: string;
  child: readonly Slot[];
  childTz: string;
  busyCells: readonly number[];
}): Slot[] {
  const both = intersect(toUtc(input.specialist, input.specialistTz), toUtc(input.child, input.childTz));
  return fromUtc(subtract(both, cellsToRanges(input.busyCells)), input.specialistTz);
}

export type PickIssue = "shape" | "time" | "length" | "overlap" | "outside";

/** "HH:MM" on the 30-minute grid → minutes; "24:00" only as an end. */
function parseHm(v: unknown, end: boolean): number | null {
  if (typeof v !== "string") return null;
  const m = /^([01]\d|2[0-4]):([03]0)$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  if (n > 1440 || (n === 1440 && !end)) return null;
  return n;
}

/**
 * Checks the weekly slots a parent picked (in the specialist's zone) against the free windows. Every slot must lie
 * inside one window, be 30–180 minutes long, and slots must not overlap each other.
 */
export function checkPicks(raw: unknown, windows: readonly Slot[], tz: string): { ok: true; slots: Slot[] } | { ok: false; issue: PickIssue } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PICKS) return { ok: false, issue: "shape" };
  const slots: Slot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return { ok: false, issue: "shape" };
    const o = r as Record<string, unknown>;
    if (typeof o.day !== "number" || !Number.isInteger(o.day) || o.day < 1 || o.day > 7) return { ok: false, issue: "shape" };
    const start = parseHm(o.start, false);
    const end = parseHm(o.end, true);
    if (start === null || end === null) return { ok: false, issue: "time" };
    if (end - start < MIN_LESSON || end - start > MAX_LESSON) return { ok: false, issue: "length" };
    slots.push({ day: o.day, start, end });
  }
  slots.sort((a, b) => a.day - b.day || a.start - b.start);
  for (let i = 1; i < slots.length; i++) if (slots[i].day === slots[i - 1].day && slots[i].start < slots[i - 1].end) return { ok: false, issue: "overlap" };
  const free = toUtc(windows, tz);
  for (const s of slots) {
    const r = toUtc([s], tz);
    if (subtract(r, free).length > 0) return { ok: false, issue: "outside" };
  }
  return { ok: true, slots };
}

/** Subject line of a series: optional, one line, short. Returns null when too long. */
export function parseSubject(v: unknown): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  return [...s].length <= SUBJECT_MAX ? s : null;
}

/**
 * The next starts of weekly slots after `now`: for each slot, the first local start that has not ended yet (a lesson
 * in progress counts). Sorted by time; `startsAt` is a real instant.
 */
export function upcoming<T extends { slots: readonly Slot[]; timezone: string }>(series: readonly T[], now: Date, count: number): { series: T; slot: Slot; startsAt: Date; endsAt: Date }[] {
  const off = offsetOf;
  const out: { series: T; slot: Slot; startsAt: Date; endsAt: Date }[] = [];
  for (const s of series) {
    const o = off(s.timezone);
    const local = new Date(now.getTime() + o * 60000);
    const isoDay = ((local.getUTCDay() + 6) % 7) + 1;
    const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
    const localMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
    for (const slot of s.slots) {
      for (let week = 0; week < 2; week++) {
        const daysAhead = mod(slot.day - isoDay, 7) + week * 7;
        if (daysAhead === 0 && slot.end <= nowMin) continue;
        const startLocal = localMidnight + daysAhead * 86400000 + slot.start * 60000;
        const startsAt = new Date(startLocal - o * 60000);
        out.push({ series: s, slot, startsAt, endsAt: new Date(startsAt.getTime() + (slot.end - slot.start) * 60000) });
        break;
      }
    }
  }
  return out.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()).slice(0, count);
}

/** Monday 00:00 (local, as a UTC-based date value) of the week that contains `now` in zone `tz`; used for headings. */
export function weekStart(now: Date, tz: string): Date {
  const local = new Date(now.getTime() + offsetOf(tz) * 60000);
  const isoDay = ((local.getUTCDay() + 6) % 7) + 1;
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - (isoDay - 1)));
}
