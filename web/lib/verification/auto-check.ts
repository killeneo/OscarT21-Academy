// Automated pre-check of a questionnaire and its documents (TZ 6, stage 3). Pure, unit-tested with node --test.
// It only prepares a report for the moderator: it never confirms anyone. "fail" items block sending for review;
// "warn" items are shown to the moderator; "skipped" says plainly what is not checked yet (text recognition).

export type CheckResult = "pass" | "warn" | "fail" | "skipped";
export type CheckCode =
  | "required_fields"
  | "diploma_present"
  | "file_formats"
  | "duplicate_files"
  | "duplicate_profiles"
  | "text_recognition";
export type CheckItem = { code: CheckCode; result: CheckResult; count?: number };
export type CheckReport = { version: 1; items: CheckItem[] };

export type CheckInput = {
  displayName: string;
  /** Required since the questionnaire asks for first and last name separately; absent in older callers. */
  lastName?: string;
  /** Required since 2026-12-06 (birth year, phone); absent in older callers. */
  birthYear?: number | null;
  contactPhone?: string;
  /** Required since 2026-12-06; absent in older callers. */
  gender?: string | null;
  category: string;
  education: string;
  qualification: string;
  documents: { kind: string; mimeType: string }[];
  /** Own documents whose exact file is also attached to another specialist's profile. */
  filesSharedWithOthers: number;
  /** Other specialist profiles with the same name (case and spacing ignored). */
  sameNameProfiles: number;
};

const ALLOWED = new Set(["application/pdf", "image/jpeg", "image/png"]);

export function runAutoCheck(input: CheckInput): CheckReport {
  const filled =
    [input.displayName, input.lastName ?? "-", input.contactPhone ?? "-", input.category, input.education, input.qualification].every((v) => v.trim() !== "") &&
    input.birthYear !== null &&
    input.gender !== null;
  const items: CheckItem[] = [
    { code: "required_fields", result: filled ? "pass" : "fail" },
    { code: "diploma_present", result: input.documents.some((d) => d.kind === "diploma") ? "pass" : "fail" },
    { code: "file_formats", result: input.documents.every((d) => ALLOWED.has(d.mimeType)) ? "pass" : "fail" },
    input.filesSharedWithOthers > 0
      ? { code: "duplicate_files", result: "warn", count: input.filesSharedWithOthers }
      : { code: "duplicate_files", result: "pass" },
    input.sameNameProfiles > 0
      ? { code: "duplicate_profiles", result: "warn", count: input.sameNameProfiles }
      : { code: "duplicate_profiles", result: "pass" },
    // OCR, extracting the name and institution and comparing them with the questionnaire: not connected yet.
    { code: "text_recognition", result: "skipped" },
  ];
  return { version: 1, items };
}

/** Codes that stop the questionnaire from being sent for review. */
export function blockingItems(report: CheckReport): CheckCode[] {
  return report.items.filter((i) => i.result === "fail").map((i) => i.code);
}

const CODES = new Set<string>(["required_fields", "diploma_present", "file_formats", "duplicate_files", "duplicate_profiles", "text_recognition"]);
const RESULTS = new Set<string>(["pass", "warn", "fail", "skipped"]);

/** Reads a stored report back (from jsonb), dropping anything unknown. */
export function parseReport(value: unknown): CheckReport | null {
  if (!value || typeof value !== "object" || (value as { version?: unknown }).version !== 1) return null;
  const raw = (value as { items?: unknown }).items;
  if (!Array.isArray(raw)) return null;
  const items: CheckItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const { code, result, count } = it as Record<string, unknown>;
    if (typeof code !== "string" || !CODES.has(code) || typeof result !== "string" || !RESULTS.has(result)) continue;
    items.push({ code: code as CheckCode, result: result as CheckResult, ...(typeof count === "number" ? { count } : {}) });
  }
  return { version: 1, items };
}
