// Unit tests for document tickets (ADR 0015): the review state machine and short-lived signed download links.
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanReason, documentReviewActions, documentReviewTarget, documentTitle, isDocumentReviewAction, isDocumentReviewStatus,
  ownerMayDelete, ownerMayUpload, DOCUMENT_REVIEW_STATUSES,
} from "../lib/verification/document-review.ts";
import { DOWNLOAD_TTL_SECONDS, publicDocumentDownloads, signDownload, verifyDownload } from "../lib/verification/download-token.ts";

test("a ticket is approved or rejected only from pending; only an approval can be withdrawn", () => {
  assert.equal(documentReviewTarget("approve", "pending"), "approved");
  assert.equal(documentReviewTarget("reject", "pending"), "rejected");
  assert.equal(documentReviewTarget("revoke", "approved"), "rejected");
  for (const [action, from] of [["approve", "approved"], ["approve", "rejected"], ["reject", "approved"], ["reject", "rejected"], ["revoke", "pending"], ["revoke", "rejected"]]) {
    assert.equal(documentReviewTarget(action, from), null, `${action} from ${from}`);
  }
  assert.deepEqual(documentReviewActions("pending"), ["approve", "reject"]);
  assert.deepEqual(documentReviewActions("approved"), ["revoke"]);
  assert.deepEqual(documentReviewActions("rejected"), []);
  assert.deepEqual([...DOCUMENT_REVIEW_STATUSES], ["pending", "approved", "rejected"]);
  assert.equal(isDocumentReviewStatus("approved"), true);
  assert.equal(isDocumentReviewStatus("confirmed"), false);
  for (const bad of ["publish", "constructor", "toString", "", null, 1]) assert.equal(isDocumentReviewAction(bad), false, String(bad));
});

test("rejecting and withdrawing need a reason of at most 1000 characters; approval stores none", () => {
  assert.equal(cleanReason("approve", "ignored"), "");
  assert.equal(cleanReason("approve", undefined), "");
  for (const a of ["reject", "revoke"]) {
    assert.equal(cleanReason(a, "   "), null, a);
    assert.equal(cleanReason(a, null), null, a);
    assert.equal(cleanReason(a, 42), null, a);
    assert.equal(cleanReason(a, "x".repeat(1001)), null, a);
    assert.equal(cleanReason(a, "  Blurry scan\r\nupload again "), "Blurry scan\nupload again");
  }
});

test("owners may delete pending and rejected documents; approved ones only while the profile is editable", () => {
  assert.equal(ownerMayDelete("pending", false), true);
  assert.equal(ownerMayDelete("rejected", false), true);
  assert.equal(ownerMayDelete("approved", false), false);
  assert.equal(ownerMayDelete("approved", true), true);
  for (const s of ["draft", "needs_documents", "awaiting_moderation", "confirmed", "rejected", null]) assert.equal(ownerMayUpload(s), true, String(s));
  assert.equal(ownerMayUpload("blocked"), false);
});

test("the public title is the file name without its extension", () => {
  assert.equal(documentTitle("Диплом Иванова.pdf"), "Диплом Иванова");
  assert.equal(documentTitle("scan.v2.png"), "scan.v2");
  assert.equal(documentTitle(".pdf"), ".pdf");
});

test("signed download links are bound to the document, the viewer and a short expiry", () => {
  const doc = "11111111-1111-4111-8111-111111111111";
  const viewer = "22222222-2222-4222-8222-222222222222";
  const now = Date.UTC(2026, 11, 15, 12);
  const q = new URLSearchParams(signDownload(doc, viewer, now));
  const exp = q.get("exp");
  const sig = q.get("sig");
  assert.equal(Number(exp), now / 1000 + DOWNLOAD_TTL_SECONDS);
  assert.equal(verifyDownload(doc, viewer, exp, sig, now), true);
  assert.equal(verifyDownload(doc, viewer, exp, sig, now + DOWNLOAD_TTL_SECONDS * 1000), true, "valid until the expiry second");
  assert.equal(verifyDownload(doc, viewer, exp, sig, now + (DOWNLOAD_TTL_SECONDS + 1) * 1000), false, "expired");
  assert.equal(verifyDownload(doc, "33333333-3333-4333-8333-333333333333", exp, sig, now), false, "another viewer");
  assert.equal(verifyDownload("44444444-4444-4444-8444-444444444444", viewer, exp, sig, now), false, "another document");
  assert.equal(verifyDownload(doc, viewer, String(Number(exp) + 60), sig, now), false, "a changed expiry");
  assert.equal(verifyDownload(doc, viewer, String(now / 1000 + 86400), sig, now), false, "an expiry too far ahead");
  for (const [e, s] of [[null, sig], [exp, null], ["abc", sig], [exp, "short"], [exp, `${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`]]) {
    assert.equal(verifyDownload(doc, viewer, e, s, now), false, `${e} ${s}`);
  }
});

test("downloads by other users are off unless switched on explicitly", () => {
  const before = process.env.PUBLIC_DOCUMENT_DOWNLOADS;
  try {
    delete process.env.PUBLIC_DOCUMENT_DOWNLOADS;
    assert.equal(publicDocumentDownloads(), false);
    for (const v of ["", "1", "yes", "false"]) {
      process.env.PUBLIC_DOCUMENT_DOWNLOADS = v;
      assert.equal(publicDocumentDownloads(), false, v);
    }
    process.env.PUBLIC_DOCUMENT_DOWNLOADS = "true";
    assert.equal(publicDocumentDownloads(), true);
  } finally {
    if (before === undefined) delete process.env.PUBLIC_DOCUMENT_DOWNLOADS;
    else process.env.PUBLIC_DOCUMENT_DOWNLOADS = before;
  }
});
