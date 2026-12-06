// Unit tests for the "individual" role (ADR 0011): role groups, optional notes about needs, accessibility settings.
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_ROLES, isClient, isSelfService } from "../lib/auth/roles.ts";
import { SELF_NEEDS, parseSelfNeeds } from "../lib/cabinet/validate.ts";
import { parseA11y, readA11y } from "../lib/profile/a11y.ts";
import { parseOnboarding } from "../lib/profile/validate.ts";

const person = (...roles) => ({ accountKind: "person", roles });

test("looking for help for oneself is a client role of a person; staff are not self-service", () => {
  assert.deepEqual([...CLIENT_ROLES], ["client", "parent"]);
  assert.ok(isClient(person("client")) && isClient(person("parent")) && isClient(person("learner", "expert", "client")));
  assert.equal(isClient(person("learner", "specialist")), false);
  for (const kind of ["organization", "moderator", "admin"]) assert.equal(isClient({ accountKind: kind, roles: ["client"] }), false, kind);
  assert.ok(isSelfService(person("learner")));
  assert.equal(isSelfService({ accountKind: "moderator", roles: [] }), false);
  assert.equal(isSelfService({ accountKind: "admin", roles: [] }), false);
  // Sign-up with a staff role through the request body is covered by the black-box suite (security.test.mjs).
});

test("onboarding of an individual asks only for a city", () => {
  const isCity = (v) => v === "tashkent";
  assert.deepEqual(parseOnboarding("individual", { city: "tashkent" }, isCity), { ok: true, role: "individual", data: { city: "tashkent" } });
  assert.equal(parseOnboarding("individual", { city: "atlantis" }, isCity).ok, false);
  // Extra fields (a diagnosis, a child) are ignored, never stored.
  assert.deepEqual(parseOnboarding("individual", { city: "tashkent", diagnosis: "x", childId: "y" }, isCity).data, { city: "tashkent" });
});

test("notes about needs: fixed list only, no free text, and ticked notes need the separate consent", () => {
  assert.ok(!SELF_NEEDS.includes("other"), "no free-text option");
  assert.deepEqual(parseSelfNeeds({ needs: ["pace", "speech", "pace"], consent: true }), { needs: ["speech", "pace"], consent: true });
  assert.deepEqual(parseSelfNeeds({ needs: [] }), { needs: [], consent: false }, "clearing needs no consent");
  assert.equal(parseSelfNeeds({ needs: ["pace"] }), null, "no consent");
  assert.equal(parseSelfNeeds({ needs: ["pace"], consent: "yes" }), null, "consent must be literally true");
  assert.equal(parseSelfNeeds({ needs: ["other"], consent: true }), null);
  assert.equal(parseSelfNeeds({ needs: ["diagnosis: autism"], consent: true }), null);
  assert.equal(parseSelfNeeds({ needs: "pace", consent: true }), null);
  assert.equal(parseSelfNeeds({ needs: Array(SELF_NEEDS.length + 1).fill("pace"), consent: true }), null);
  assert.equal(parseSelfNeeds(null), null);
});

test("accessibility settings: strict for request bodies, lenient for stored values", () => {
  const ok = { text: "large", contrast: "dark", motion: true, links: false };
  assert.deepEqual(parseA11y(ok), ok);
  for (const bad of [null, [], {}, { ...ok, text: "huge" }, { ...ok, contrast: "pink" }, { ...ok, motion: "true" }, { ...ok, extra: 1 }, { text: "large", contrast: "dark", motion: true }]) {
    assert.equal(parseA11y(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(readA11y({ text: "huge", contrast: "high", motion: 1 }), { text: "normal", contrast: "high", motion: false, links: false });
  assert.deepEqual(readA11y(null), { text: "normal", contrast: "normal", motion: false, links: false });
});
