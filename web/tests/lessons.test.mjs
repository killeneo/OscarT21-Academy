// Unit tests for regular lessons (schedule math) and the diary entry rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  TZ_OFFSETS, WEEK, cells, checkPicks, freeWindows, fromUtc, intersect, parseSubject, subtract, toUtc, upcoming, weekStart,
} from "../lib/lessons/schedule.ts";
import { checkEntry, parseDate } from "../lib/diary/validate.ts";

const s = (day, start, end) => ({ day, start, end });
const H = 60;

test("fixed offsets match the real zones (no daylight saving in the launch markets)", () => {
  for (const [tz, off] of Object.entries(TZ_OFFSETS)) {
    for (const iso of ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"]) {
      const d = new Date(iso);
      const local = new Date(d.toLocaleString("en-US", { timeZone: tz }));
      const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
      assert.equal((local - utc) / 60000, off, `${tz} ${iso}`);
    }
  }
});

test("local slots go to UTC week minutes and back, across midnight and the week's end", () => {
  // Monday 02:00–04:00 in Tashkent (UTC+5) is Sunday 21:00–23:00 UTC.
  assert.deepEqual(toUtc([s(1, 2 * H, 4 * H)], "Asia/Tashkent"), [[WEEK - 3 * H, WEEK - H]]);
  assert.deepEqual(fromUtc(toUtc([s(1, 2 * H, 4 * H)], "Asia/Tashkent"), "Asia/Tashkent"), [s(1, 2 * H, 4 * H)]);
  // Monday 04:00–06:00 Tashkent crosses UTC midnight; in Moscow it is Monday 02:00–04:00.
  assert.deepEqual(fromUtc(toUtc([s(1, 4 * H, 6 * H)], "Asia/Tashkent"), "Europe/Moscow"), [s(1, 2 * H, 4 * H)]);
  // Monday 00:00–01:00 Moscow (UTC+3) is Sunday 21:00–22:00 UTC, i.e. Monday 03:00–04:00 in Bishkek (UTC+6).
  assert.deepEqual(fromUtc(toUtc([s(1, 0, H)], "Europe/Moscow"), "Asia/Bishkek"), [s(1, 3 * H, 4 * H)]);
  // Sunday 22:00–24:00 Bishkek → Sunday 19:00–21:00 Moscow.
  assert.deepEqual(fromUtc(toUtc([s(7, 22 * H, 24 * H)], "Asia/Bishkek"), "Europe/Moscow"), [s(7, 19 * H, 21 * H)]);
  // An interval split by local midnight comes back as two slots.
  assert.deepEqual(fromUtc(toUtc([s(2, 23 * H, 24 * H), s(3, 0, H)], "Asia/Tashkent"), "Asia/Tashkent"), [s(2, 23 * H, 24 * H), s(3, 0, H)]);
});

test("intersect and subtract work on ranges", () => {
  assert.deepEqual(intersect([[0, 100], [200, 300]], [[50, 250]]), [[50, 100], [200, 250]]);
  assert.deepEqual(subtract([[0, 100]], [[20, 40], [60, 70]]), [[0, 20], [40, 60], [70, 100]]);
  assert.deepEqual(subtract([[0, 100]], [[0, 100]]), []);
});

test("30-minute cells cover a range", () => {
  assert.deepEqual(cells([[0, 60]]), [0, 1]);
  assert.deepEqual(cells([[90, 120], [WEEK - 30, WEEK]]), [3, 335]);
});

test("free windows: specialist ∩ child, minus booked cells, in the specialist's zone", () => {
  const specialist = [s(1, 14 * H, 18 * H), s(4, 15 * H, 17 * H)];
  const child = [s(1, 15 * H, 19 * H), s(2, 10 * H, 12 * H)];
  assert.deepEqual(freeWindows({ specialist, specialistTz: "Asia/Tashkent", child, childTz: "Asia/Tashkent", busyCells: [] }), [s(1, 15 * H, 18 * H)]);
  // Monday 16:00–17:00 Tashkent is already booked.
  const busy = cells(toUtc([s(1, 16 * H, 17 * H)], "Asia/Tashkent"));
  assert.deepEqual(freeWindows({ specialist, specialistTz: "Asia/Tashkent", child, childTz: "Asia/Tashkent", busyCells: busy }), [s(1, 15 * H, 16 * H), s(1, 17 * H, 18 * H)]);
  // The child lives in Moscow: their 13:00–16:00 is 15:00–18:00 in Tashkent.
  assert.deepEqual(
    freeWindows({ specialist, specialistTz: "Asia/Tashkent", child: [s(1, 13 * H, 16 * H)], childTz: "Europe/Moscow", busyCells: [] }),
    [s(1, 15 * H, 18 * H)],
  );
});

test("picked slots must lie in a free window, last 30–180 minutes and not overlap", () => {
  const windows = [s(1, 15 * H, 18 * H), s(4, 16 * H, 17 * H)];
  const tz = "Asia/Tashkent";
  const ok = checkPicks([{ day: 4, start: "16:00", end: "17:00" }, { day: 1, start: "16:00", end: "17:00" }], windows, tz);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.slots, [s(1, 16 * H, 17 * H), s(4, 16 * H, 17 * H)]);
  assert.deepEqual(checkPicks([{ day: 1, start: "17:30", end: "18:30" }], windows, tz), { ok: false, issue: "outside" });
  assert.deepEqual(checkPicks([{ day: 2, start: "16:00", end: "17:00" }], windows, tz), { ok: false, issue: "outside" });
  assert.deepEqual(checkPicks([{ day: 1, start: "16:00", end: "16:15" }], windows, tz), { ok: false, issue: "time" });
  assert.deepEqual(checkPicks([{ day: 1, start: "15:00", end: "15:00" }], windows, tz), { ok: false, issue: "length" });
  assert.deepEqual(checkPicks([{ day: 1, start: "15:00", end: "16:30" }, { day: 1, start: "16:00", end: "17:00" }], windows, tz), { ok: false, issue: "overlap" });
  for (const bad of [[], null, "x", [{ day: 8, start: "16:00", end: "17:00" }], Array(8).fill({ day: 1, start: "15:00", end: "15:30" })]) {
    assert.equal(checkPicks(bad, windows, tz).ok, false);
  }
});

test("subject is optional, one line, at most 80 characters", () => {
  assert.equal(parseSubject(undefined), "");
  assert.equal(parseSubject("  Speech \n sounds "), "Speech sounds");
  assert.equal(parseSubject("x".repeat(81)), null);
  assert.equal(parseSubject(5), null);
});

test("upcoming lessons: the next start after now, a lesson in progress counts", () => {
  // 2026-12-02 is a Wednesday. 11:00 UTC = 16:00 Tashkent.
  const now = new Date("2026-12-02T11:00:00Z");
  const series = [
    { id: "a", timezone: "Asia/Tashkent", slots: [s(1, 16 * H, 17 * H)] }, // Monday → next week
    { id: "b", timezone: "Asia/Tashkent", slots: [s(3, 15 * H + 30, 16 * H + 30)] }, // in progress now
    { id: "c", timezone: "Europe/Moscow", slots: [s(3, 13 * H, 14 * H)] }, // 10:00 UTC, already over
  ];
  const next = upcoming(series, now, 3);
  assert.deepEqual(next.map((n) => n.series.id), ["b", "a", "c"]);
  assert.equal(next[0].startsAt.toISOString(), "2026-12-02T10:30:00.000Z");
  assert.equal(next[1].startsAt.toISOString(), "2026-12-07T11:00:00.000Z");
  assert.equal(next[2].startsAt.toISOString(), "2026-12-09T10:00:00.000Z");
  assert.equal(weekStart(now, "Asia/Tashkent").toISOString().slice(0, 10), "2026-11-30");
});

test("diary entries: date window, required topic, optional grade 1–5, length limits", () => {
  const today = "2026-12-01";
  const from = "2026-11-20";
  const good = checkEntry({ lessonDate: "2026-11-30", topic: "  Sounds  ", homework: "Read\r\n\r\n\r\naloud", grade: "4", comment: "" }, today, from);
  assert.deepEqual(good, { ok: true, value: { lessonDate: "2026-11-30", topic: "Sounds", homework: "Read\n\naloud", grade: 4, comment: "" } });
  assert.equal(checkEntry({ lessonDate: "2026-12-02", topic: "t" }, today, from).ok, true, "tomorrow is allowed (time zones)");
  assert.deepEqual(checkEntry({ lessonDate: "2026-12-03", topic: "t" }, today, from), { ok: false, issue: "date" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-18", topic: "t" }, today, from), { ok: false, issue: "date" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-02-30", topic: "t" }, today, from), { ok: false, issue: "date" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-30", topic: "   " }, today, from), { ok: false, issue: "topic" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-30", topic: "t", grade: 6 }, today, from), { ok: false, issue: "grade" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-30", topic: "t", grade: 2.5 }, today, from), { ok: false, issue: "grade" });
  assert.equal(checkEntry({ lessonDate: "2026-11-30", topic: "t", grade: "" }, today, from).value.grade, null);
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-30", topic: "t", homework: "x".repeat(1001) }, today, from), { ok: false, issue: "homework" });
  assert.deepEqual(checkEntry({ lessonDate: "2026-11-30", topic: "x".repeat(201) }, today, from), { ok: false, issue: "topic" });
  assert.deepEqual(checkEntry(null, today, from), { ok: false, issue: "shape" });
  assert.equal(parseDate("2026-1-01"), null);
});

test("lesson and diary notifications lead to the series pages", async () => {
  const { notificationPath } = await import("../lib/notifications/kinds.ts");
  const id = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";
  assert.equal(notificationPath("lesson_booked", "ru", id), `/ru/lessons/${id}`);
  assert.equal(notificationPath("lesson_cancelled", "en", id), `/en/lessons/${id}`);
  assert.equal(notificationPath("diary_entry", "uz", id), `/uz/diary/${id}`);
  assert.equal(notificationPath("diary_entry", "uz", "../x"), "/uz/requests", "a malformed id never builds a path");
});
