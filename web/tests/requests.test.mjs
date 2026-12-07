// Unit tests for the request workflow rules and form validation. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { availableActions, isAction, nextStatus, REQUEST_STATUSES } from "../lib/requests/state.ts";
import { normalizePhone, parseRequestInput } from "../lib/requests/validate.ts";

const ID = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";
const isCategory = (s) => s === "tutor" || s === "aba";
const valid = { specialistId: ID, contactName: " Anna  K ", contactPhone: "+998 90 123-45-67", helpDirection: "tutor", preferredFormat: "online", contactTime: "", comment: "Need help" };

test("only the addressed specialist moves a request forward; the parent can only cancel", () => {
  assert.equal(nextStatus("accept", "specialist", "sent"), "accepted");
  assert.equal(nextStatus("accept", "parent", "sent"), null);
  assert.equal(nextStatus("decline", "parent", "sent"), null);
  assert.equal(nextStatus("review", "specialist", "sent"), "in_review");
  assert.equal(nextStatus("complete", "specialist", "accepted"), "completed");
  assert.equal(nextStatus("complete", "parent", "accepted"), null);
  assert.equal(nextStatus("cancel", "parent", "sent"), "cancelled");
  assert.equal(nextStatus("cancel", "parent", "accepted"), "cancelled");
});

test("no transition out of a terminal status, none skips a step, payment statuses are unreachable", () => {
  for (const terminal of ["declined", "cancelled", "completed"]) {
    for (const action of ["review", "accept", "decline", "cancel", "complete"]) {
      for (const actor of ["parent", "specialist"]) assert.equal(nextStatus(action, actor, terminal), null, `${action}/${actor} from ${terminal}`);
    }
  }
  assert.equal(nextStatus("complete", "specialist", "sent"), null);
  assert.equal(nextStatus("accept", "specialist", "accepted"), null);
  const reachable = new Set();
  for (const s of REQUEST_STATUSES) for (const a of ["review", "accept", "decline", "cancel", "complete"]) for (const who of ["parent", "specialist"]) {
    const n = nextStatus(a, who, s);
    if (n) reachable.add(n);
  }
  for (const s of ["new", "awaiting_payment", "paid", "refund"]) assert.equal(reachable.has(s), false, s);
});

test("buttons offered match what the server accepts", () => {
  assert.deepEqual(availableActions("parent", "sent"), ["cancel"]);
  assert.deepEqual(availableActions("parent", "completed"), []);
  assert.deepEqual(availableActions("specialist", "accepted").sort(), ["cancel", "complete"]);
  assert.equal(isAction("accept"), true);
  assert.equal(isAction("constructor"), false);
  assert.equal(isAction(undefined), false);
});

test("phone numbers are normalised and implausible ones refused", () => {
  assert.equal(normalizePhone("+998 (90) 123-45-67"), "+998901234567");
  assert.equal(normalizePhone("901234567"), "+901234567");
  assert.equal(normalizePhone("12345"), null);
  assert.equal(normalizePhone("+998 90 12a"), null);
  assert.equal(normalizePhone("1".repeat(16)), null);
  assert.equal(normalizePhone(998901234567), null);
});

test("the request form accepts a valid body and refuses bad fields", () => {
  const ok = parseRequestInput(valid, isCategory);
  assert.deepEqual(ok, { specialistId: ID, contactName: "Anna K", contactPhone: "+998901234567", helpDirection: "tutor", preferredFormat: "online", contactTime: "", comment: "Need help", childId: null });
  assert.equal(parseRequestInput(null, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, specialistId: "x" }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, contactName: "  " }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, helpDirection: "unknown" }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, helpDirection: "tutor'; --" }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, preferredFormat: "home" }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, comment: "a".repeat(1001) }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, comment: "a\u0000b" }, isCategory), null);
  assert.equal(parseRequestInput({ ...valid, contactTime: "x".repeat(301) }, isCategory), null);
  // A child's card: a uuid or nothing.
  assert.equal(parseRequestInput({ ...valid, childId: ID.toUpperCase() }, isCategory).childId, ID.toLowerCase());
  assert.equal(parseRequestInput({ ...valid, childId: "" }, isCategory).childId, null);
  for (const bad of ["x", 5, ["a"], "1 OR 1=1"]) assert.equal(parseRequestInput({ ...valid, childId: bad }, isCategory), null, String(bad));
});
