// Pure rules of the lesson diary (test version, ADR 0008). No imports, unit-tested with node --test.

export const TOPIC_MAX = 200;
export const TEXT_MAX = 1000;
export const GRADES = [1, 2, 3, 4, 5] as const;

export type EntryInput = { lessonDate: string; topic: string; homework: string; grade: number | null; comment: string };
export type EntryIssue = "shape" | "date" | "topic" | "homework" | "grade" | "comment";

/** Trims, keeps single line breaks, drops control characters; null when longer than `max`. */
function text(v: unknown, max: number, multiline: boolean): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  let s = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
  s = multiline ? s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
  return [...s].length <= max ? s : null;
}

const DAY = 86400000;

/** "YYYY-MM-DD" that is a real date, or null. */
export function parseDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
}

/**
 * Checks one diary entry. The lesson date must lie between the day before the series was booked (`from`) and
 * tomorrow (`today` + 1, to allow for time zones); dates are "YYYY-MM-DD". The topic is required; the grade is
 * optional (1–5).
 */
export function checkEntry(body: unknown, today: string, from: string): { ok: true; value: EntryInput } | { ok: false; issue: EntryIssue } {
  if (!body || typeof body !== "object") return { ok: false, issue: "shape" };
  const b = body as Record<string, unknown>;
  const lessonDate = parseDate(b.lessonDate);
  if (!lessonDate) return { ok: false, issue: "date" };
  const t = Date.parse(`${lessonDate}T00:00:00Z`);
  if (t > Date.parse(`${today}T00:00:00Z`) + DAY || t < Date.parse(`${from}T00:00:00Z`) - DAY) return { ok: false, issue: "date" };
  const topic = text(b.topic, TOPIC_MAX, false);
  if (!topic) return { ok: false, issue: "topic" };
  const homework = text(b.homework, TEXT_MAX, true);
  if (homework === null) return { ok: false, issue: "homework" };
  const comment = text(b.comment, TEXT_MAX, true);
  if (comment === null) return { ok: false, issue: "comment" };
  let grade: number | null = null;
  if (b.grade !== undefined && b.grade !== null && b.grade !== "") {
    const g = typeof b.grade === "string" ? Number(b.grade) : b.grade;
    if (typeof g !== "number" || !(GRADES as readonly number[]).includes(g)) return { ok: false, issue: "grade" };
    grade = g;
  }
  return { ok: true, value: { lessonDate, topic, homework, grade, comment } };
}
