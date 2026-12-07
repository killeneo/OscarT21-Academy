// Unit tests for the administration panel's input rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { isCategorySlug, isUserAction, parseCategoryInput, parseReason, parseUserFilters, userActionAllowed } from "../lib/admin/validate.ts";

test("a category needs a Russian name; other languages are optional and dropped when empty", () => {
  assert.deepEqual(parseCategoryInput({ name: { ru: "  Нейропсихологи ", uz: "", en: "Neuropsychologists", fr: "x" }, sortOrder: 110, isActive: true }), {
    name: { ru: "Нейропсихологи", en: "Neuropsychologists" }, sortOrder: 110, isActive: true,
  });
  for (const bad of [
    { name: { uz: "x" }, sortOrder: 1, isActive: true },
    { name: { ru: "" }, sortOrder: 1, isActive: true },
    { name: { ru: "x".repeat(81) }, sortOrder: 1, isActive: true },
    { name: { ru: "a\u0000b" }, sortOrder: 1, isActive: true },
    { name: { ru: "x", en: 5 }, sortOrder: 1, isActive: true },
    { name: ["x"], sortOrder: 1, isActive: true },
    { name: { ru: "x" }, sortOrder: -1, isActive: true },
    { name: { ru: "x" }, sortOrder: 1.5, isActive: true },
    { name: { ru: "x" }, sortOrder: "1", isActive: true },
    { name: { ru: "x" }, sortOrder: 1, isActive: "yes" },
  ]) {
    assert.equal(parseCategoryInput(bad), null, JSON.stringify(bad).slice(0, 60));
  }
});

test("category slugs are lowercase Latin and underscores only", () => {
  assert.equal(isCategorySlug("neuro_psychologist"), true);
  for (const bad of ["Neuro", "neuro-psy", "", "a".repeat(41), "x'; --", "логопед", 5]) assert.equal(isCategorySlug(bad), false, String(bad));
});

test("user filters fall back to all for unknown values", () => {
  assert.deepEqual(parseUserFilters({ q: "  anna\u0000 ", role: "moderator", status: "suspended", page: "3" }), { q: "anna", role: "moderator", status: "suspended", page: 3 });
  assert.deepEqual(parseUserFilters({ role: "root", status: "deleted", page: "-1" }), { q: "", role: null, status: null, page: 1 });
  assert.equal(parseUserFilters({ q: "x".repeat(500) }).q.length, 80);
  assert.equal(parseUserFilters({ page: ["2", "9999"] }).page, 1);
});

test("administrators cannot suspend themselves or other administrators, and only from the opposite status", () => {
  const actor = "a";
  assert.equal(userActionAllowed("suspend", actor, { id: "a", accountKind: "admin", status: "active" }), "forbidden");
  assert.equal(userActionAllowed("suspend", actor, { id: "b", accountKind: "admin", status: "active" }), "forbidden");
  assert.equal(userActionAllowed("suspend", actor, { id: "b", accountKind: "moderator", status: "active" }), "ok");
  assert.equal(userActionAllowed("suspend", actor, { id: "b", accountKind: "person", status: "suspended" }), "invalid_transition");
  assert.equal(userActionAllowed("reactivate", actor, { id: "b", accountKind: "person", status: "active" }), "invalid_transition");
  assert.equal(userActionAllowed("reactivate", actor, { id: "b", accountKind: "person", status: "suspended" }), "ok");
  assert.equal(isUserAction("suspend"), true);
  assert.equal(isUserAction("delete"), false);
});

test("reasons keep line breaks and refuse other control characters", () => {
  assert.equal(parseReason("  spam\r\nlinks  "), "spam\nlinks");
  assert.equal(parseReason(undefined), "");
  assert.equal(parseReason("a\u0007b"), null);
  assert.equal(parseReason("x".repeat(501)), null);
  assert.equal(parseReason(5), null);
});
