// Unit tests for the qualification check: workflow rules, file checks and the automated pre-check. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { blockingItems, parseReport, runAutoCheck } from "../lib/verification/auto-check.ts";
import { attachmentHeader, cleanFileName, hasActivePdfContent, isDocumentKind, sniffMime } from "../lib/verification/files.ts";
import { isEditable, isModerationAction, isPublishedStatus, moderationActions, moderationTarget, reasonRequired, VERIFICATION_STATUSES } from "../lib/verification/state.ts";

const bytes = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));

test("only a moderator decision reaches confirmed, and only from awaiting_moderation", () => {
  assert.equal(moderationTarget("approve", "awaiting_moderation"), "confirmed");
  for (const s of VERIFICATION_STATUSES) {
    if (s !== "awaiting_moderation") assert.equal(moderationTarget("approve", s), null, s);
  }
  assert.equal(moderationTarget("request_documents", "confirmed"), "needs_documents");
  assert.equal(moderationTarget("block", "confirmed"), "blocked");
  assert.equal(moderationTarget("reject", "confirmed"), null);
  for (const terminal of ["rejected", "blocked", "draft", "needs_documents", "submitted", "auto_check"]) {
    assert.deepEqual(moderationActions(terminal), [], terminal);
  }
  assert.deepEqual(moderationActions("awaiting_moderation"), ["approve", "request_documents", "reject", "block"]);
});

test("every decision except approval needs a reason; unknown actions are refused", () => {
  assert.equal(reasonRequired("approve"), false);
  for (const a of ["request_documents", "reject", "block"]) assert.equal(reasonRequired(a), true, a);
  assert.equal(isModerationAction("approve"), true);
  for (const bad of ["confirm", "constructor", "toString", "", null, 1]) assert.equal(isModerationAction(bad), false, String(bad));
});

test("documents and the questionnaire basis are editable only in draft and needs_documents", () => {
  assert.equal(isEditable(null), true, "no profile yet");
  assert.equal(isEditable("draft"), true);
  assert.equal(isEditable("needs_documents"), true);
  for (const s of ["submitted", "auto_check", "awaiting_moderation", "confirmed", "rejected", "blocked"]) assert.equal(isEditable(s), false, s);
  assert.deepEqual(VERIFICATION_STATUSES.filter(isPublishedStatus), ["confirmed"]);
});

test("file type comes from the content, never the name: only PDF, JPEG and PNG", () => {
  assert.equal(sniffMime(bytes("%PDF-1.7\n")), "application/pdf");
  assert.equal(sniffMime(bytes([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffMime(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), "image/png");
  for (const other of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "<html><script>", "PK\u0003\u0004", "GIF89a", "%PD", "", "MZ"]) {
    assert.equal(sniffMime(bytes(other)), null, other.slice(0, 10));
  }
});

test("PDFs with scripts, launch actions or embedded files are recognised", () => {
  assert.equal(hasActivePdfContent(bytes("%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >>")), false);
  for (const name of ["/JavaScript", "/Launch", "/EmbeddedFile", "/RichMedia", "/XFA"]) {
    assert.equal(hasActivePdfContent(bytes(`%PDF-1.4\n<< /S ${name} >>`)), true, name);
  }
});

test("display names keep only a safe base name, with the extension of the real type", () => {
  assert.equal(cleanFileName(encodeURIComponent("Диплом Иванова.pdf"), "application/pdf"), "Диплом Иванова.pdf");
  assert.equal(cleanFileName(encodeURIComponent("..\\..\\windows\\evil.exe"), "image/png"), "evil.png");
  assert.equal(cleanFileName(encodeURIComponent("../../etc/passwd"), "application/pdf"), "passwd.pdf");
  assert.equal(cleanFileName(encodeURIComponent('a"b<c>;\r\nd.jpg'), "image/jpeg"), "abcd.jpg");
  assert.equal(cleanFileName("%E0%A4%A", "application/pdf"), "document.pdf", "malformed encoding");
  assert.equal(cleanFileName(null, "image/jpeg"), "document.jpg");
  assert.equal(cleanFileName(encodeURIComponent("..."), "image/jpeg"), "document.jpg");
  assert.ok(cleanFileName(encodeURIComponent("x".repeat(500)), "application/pdf").length <= 120);
  assert.equal(isDocumentKind("diploma"), true);
  assert.equal(isDocumentKind("passport"), false);
});

test("the download header cannot be broken out of", () => {
  const h = attachmentHeader('Диплом "1".pdf');
  assert.match(h, /^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''/);
  assert.ok(!/[\r\n]/.test(h));
  assert.ok(h.includes(encodeURIComponent('Диплом "1".pdf')));
});

const complete = {
  displayName: "Anna", category: "tutor", education: "TSPU, 2015", qualification: "ABA course",
  documents: [{ kind: "diploma", mimeType: "application/pdf" }], filesSharedWithOthers: 0, sameNameProfiles: 0,
};

test("pre-check: a complete questionnaire passes, text recognition is reported as not performed", () => {
  const report = runAutoCheck(complete);
  assert.deepEqual(blockingItems(report), []);
  assert.equal(report.items.find((i) => i.code === "text_recognition").result, "skipped");
  assert.ok(report.items.every((i) => i.result !== "fail"));
});

test("pre-check: missing fields or a missing diploma block sending; duplicates only warn", () => {
  assert.deepEqual(blockingItems(runAutoCheck({ ...complete, education: "  " })), ["required_fields"]);
  assert.deepEqual(blockingItems(runAutoCheck({ ...complete, documents: [{ kind: "certificate", mimeType: "image/png" }] })), ["diploma_present"]);
  assert.deepEqual(blockingItems(runAutoCheck({ ...complete, documents: [] })), ["diploma_present"]);
  const dup = runAutoCheck({ ...complete, filesSharedWithOthers: 2, sameNameProfiles: 1 });
  assert.deepEqual(blockingItems(dup), []);
  assert.deepEqual(dup.items.find((i) => i.code === "duplicate_files"), { code: "duplicate_files", result: "warn", count: 2 });
  assert.equal(dup.items.find((i) => i.code === "duplicate_profiles").result, "warn");
});

test("a stored report is read back defensively", () => {
  const report = runAutoCheck(complete);
  assert.deepEqual(parseReport(JSON.parse(JSON.stringify(report))), report);
  assert.equal(parseReport(null), null);
  assert.equal(parseReport({ version: 2, items: [] }), null);
  assert.deepEqual(parseReport({ version: 1, items: [{ code: "evil", result: "pass" }, { code: "diploma_present", result: "<b>" }, null] }).items, []);
});

test("auto-check: the last name is required when the profile has the field", () => {
  assert.deepEqual(blockingItems(runAutoCheck({ ...complete, lastName: "Smith" })), blockingItems(runAutoCheck(complete)));
  assert.ok(blockingItems(runAutoCheck({ ...complete, lastName: " " })).includes("required_fields"));
});

test("auto-check: birth year and phone are required when the profile has the fields", () => {
  const full = { ...complete, lastName: "Smith", birthYear: 1990, contactPhone: "+998901234567" };
  assert.deepEqual(blockingItems(runAutoCheck(full)), blockingItems(runAutoCheck(complete)));
  assert.ok(blockingItems(runAutoCheck({ ...full, birthYear: null })).includes("required_fields"));
  assert.ok(blockingItems(runAutoCheck({ ...full, contactPhone: "" })).includes("required_fields"));
});

test("auto-check: gender is required when the profile has the field", () => {
  const full = { ...complete, lastName: "Smith", birthYear: 1990, contactPhone: "+998901234567", gender: "female" };
  assert.deepEqual(blockingItems(runAutoCheck(full)), blockingItems(runAutoCheck(complete)));
  assert.ok(blockingItems(runAutoCheck({ ...full, gender: null })).includes("required_fields"));
});
