// Unit tests for a child's weekly availability rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_SLOTS_PER_DAY, SUMMARY_MAX, checkAvailability, formatTime, parseTime, storedAvailability, summarizeAvailability,
} from "../lib/cabinet/availability.ts";

const tz = "Asia/Tashkent";
const slot = (day, start, end) => ({ day, start, end });

test("times are HH:MM on the 30-minute grid; 24:00 only as an end", () => {
  assert.equal(parseTime("00:00"), 0);
  assert.equal(parseTime("15:30"), 930);
  assert.equal(parseTime("24:00", true), 1440);
  for (const bad of ["24:00", "15:15", "9:00", "25:00", "12:60", "", 900, null, "12:00 ", "24:30"]) assert.equal(parseTime(bad), null, String(bad));
  assert.equal(parseTime("24:30", true), null);
  assert.equal(formatTime(930), "15:30");
  assert.equal(formatTime(1440), "24:00");
});

test("a schedule is sorted, and back-to-back intervals of a day are joined", () => {
  const r = checkAvailability({ timezone: tz, slots: [slot(3, "16:00", "17:00"), slot(1, "10:00", "11:00"), slot(3, "15:00", "16:00"), slot(7, "23:00", "24:00")] });
  assert.ok(r.ok);
  assert.deepEqual(r.value, { timezone: tz, slots: [{ day: 1, start: 600, end: 660 }, { day: 3, start: 900, end: 1020 }, { day: 7, start: 1380, end: 1440 }] });
  assert.deepEqual(checkAvailability({ timezone: tz, slots: [] }), { ok: true, value: { timezone: tz, slots: [] } }, "empty = no schedule");
});

test("invalid days, times, order and time zones are refused with the offending row", () => {
  const cases = [
    [{ timezone: tz, slots: [slot(0, "10:00", "11:00")] }, { code: "day", index: 0 }],
    [{ timezone: tz, slots: [slot(1, "10:00", "11:00"), slot(8, "10:00", "11:00")] }, { code: "day", index: 1 }],
    [{ timezone: tz, slots: [slot(1.5, "10:00", "11:00")] }, { code: "day", index: 0 }],
    [{ timezone: tz, slots: [slot(1, "10:15", "11:00")] }, { code: "time", index: 0 }],
    [{ timezone: tz, slots: [slot(1, "11:00", "11:00")] }, { code: "order", index: 0 }],
    [{ timezone: tz, slots: [slot(1, "12:00", "11:00")] }, { code: "order", index: 0 }],
    [{ timezone: "Mars/Olympus", slots: [] }, { code: "timezone" }],
    [{ timezone: tz, slots: "Mon 10-11" }, { code: "shape" }],
    [{ timezone: tz, slots: [null] }, { code: "shape" }],
    [null, { code: "shape" }],
  ];
  for (const [body, issue] of cases) assert.deepEqual(checkAvailability(body), { ok: false, issue }, JSON.stringify(body).slice(0, 80));
});

test("overlapping intervals on the same day are refused, the same hours on other days are fine", () => {
  assert.deepEqual(checkAvailability({ timezone: tz, slots: [slot(2, "10:00", "12:00"), slot(2, "11:30", "13:00")] }), { ok: false, issue: { code: "overlap", index: 1 } });
  assert.deepEqual(checkAvailability({ timezone: tz, slots: [slot(2, "11:30", "13:00"), slot(2, "10:00", "12:00")] }), { ok: false, issue: { code: "overlap", index: 1 } });
  assert.deepEqual(checkAvailability({ timezone: tz, slots: [slot(2, "09:00", "18:00"), slot(2, "10:00", "11:00")] }).issue, { code: "overlap", index: 1 }, "contained");
  assert.equal(checkAvailability({ timezone: tz, slots: [slot(2, "10:00", "12:00"), slot(3, "10:00", "12:00")] }).ok, true);
});

test("at most six intervals a day", () => {
  const day = Array.from({ length: MAX_SLOTS_PER_DAY + 1 }, (_, i) => slot(4, formatTime(i * 120), formatTime(i * 120 + 60)));
  assert.equal(checkAvailability({ timezone: tz, slots: day.slice(0, MAX_SLOTS_PER_DAY) }).ok, true);
  assert.deepEqual(checkAvailability({ timezone: tz, slots: day }).issue, { code: "too_many", index: MAX_SLOTS_PER_DAY });
});

test("stored values are read back defensively", () => {
  assert.deepEqual(storedAvailability([{ day: 1, start: 600, end: 660 }], "Asia/Almaty"), { timezone: "Asia/Almaty", slots: [{ day: 1, start: 600, end: 660 }] });
  assert.deepEqual(storedAvailability("junk", "Nope/Zone"), { timezone: tz, slots: [] });
  assert.deepEqual(storedAvailability([{ day: 9, start: 1, end: 0 }], tz), { timezone: tz, slots: [] });
});

test("the summary groups days with the same hours and stays within the request field", () => {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const av = checkAvailability({ timezone: tz, slots: [slot(1, "15:00", "17:00"), slot(3, "15:00", "17:00"), slot(6, "10:00", "12:00"), slot(6, "14:00", "15:00")] }).value;
  assert.equal(summarizeAvailability(av, days, "Tashkent"), "Mon, Wed 15:00–17:00; Sat 10:00–12:00, 14:00–15:00 (Tashkent)");
  assert.equal(summarizeAvailability({ timezone: tz, slots: [] }, days, "Tashkent"), "");
  const busy = { timezone: tz, slots: [1, 2, 3, 4, 5, 6, 7].flatMap((d) => Array.from({ length: 6 }, (_, i) => ({ day: d, start: i * 120 + d * 30 - 30, end: i * 120 + d * 30 }))) };
  const long = summarizeAvailability(busy, days, "Tashkent");
  assert.equal([...long].length, SUMMARY_MAX);
  assert.ok(long.endsWith("…"));
});
