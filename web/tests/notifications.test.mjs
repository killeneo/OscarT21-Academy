// Unit tests for notification rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { isEmailLocale, notificationPath, parseIds, requestStatusRecipient } from "../lib/notifications/kinds.ts";

test("a request status change notifies the other side, never the actor", () => {
  assert.equal(requestStatusRecipient("specialist", "parent-id", "spec-id"), "parent-id");
  assert.equal(requestStatusRecipient("parent", "parent-id", "spec-id"), "spec-id");
  assert.equal(requestStatusRecipient("parent", "parent-id", null), null, "a profile without an owner gets nothing");
});

test("notifications lead to the page where details are shown", () => {
  assert.equal(notificationPath("request_new", "ru"), "/ru/requests");
  assert.equal(notificationPath("request_status", "uz"), "/uz/requests");
  assert.equal(notificationPath("verification_decision", "en"), "/en/verification");
});

test("mark-as-read ids and e-mail languages are validated", () => {
  const id = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";
  assert.deepEqual(parseIds([id, id]), [id]);
  for (const bad of [[], "all", [5], ["x"], Array(101).fill(id), null]) assert.equal(parseIds(bad), null, JSON.stringify(bad)?.slice(0, 30));
  assert.equal(isEmailLocale("uz-cyrl"), true);
  assert.equal(isEmailLocale("ky"), true);
  assert.equal(isEmailLocale("kk"), true);
  for (const bad of ["de", "", "RU", null]) assert.equal(isEmailLocale(bad), false, String(bad));
});
