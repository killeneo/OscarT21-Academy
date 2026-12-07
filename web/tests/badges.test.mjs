// Unit tests for profile badges (ADR 0012): fixed lists, consent for health-related groups, no roles for a child.
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { BADGE_COMMUNICATION, BADGE_FEATURES, BADGE_ROLES, isEmpty, parseBadges } from "../lib/profile/badges.ts";
import { ru } from "../lib/i18n/ru.ts";
import { en } from "../lib/i18n/en.ts";
import { uz } from "../lib/i18n/uz.ts";
import { uzCyrl } from "../lib/i18n/uz-cyrl.ts";
import { kaa } from "../lib/i18n/kaa.ts";
import { kk } from "../lib/i18n/kk.ts";
import { ky } from "../lib/i18n/ky.ts";

test("only slugs from the fixed lists are accepted; deduplicated in list order", () => {
  const r = parseBadges({ features: ["vision", "mobility", "vision"], communication: ["sign"], roles: ["volunteer"], consent: true }, { forChild: false });
  assert.deepEqual(r, { features: ["mobility", "vision"], communication: ["sign"], roles: ["volunteer"], conditions: "", showInProfile: false, consent: true });
  assert.equal(parseBadges({ features: ["diagnosis_x"], consent: true }, { forChild: false }), null);
  assert.equal(parseBadges({ roles: "volunteer" }, { forChild: false }), null);
  // Professional roles are account roles now (ADR 0013), not badges.
  for (const r of ["specialist", "tutor", "expert", "mentor"]) assert.equal(parseBadges({ roles: [r] }, { forChild: false }), null, r);
  assert.equal(parseBadges(null, { forChild: false }), null);
  assert.equal(parseBadges({ features: [...BADGE_FEATURES, "mobility"], consent: true }, { forChild: false }), null);
});

test("features and ways of communicating need the separate consent; roles do not", () => {
  assert.equal(parseBadges({ features: ["autism"] }, { forChild: false }), null);
  assert.equal(parseBadges({ communication: ["braille"], consent: false }, { forChild: false }), null);
  assert.deepEqual(parseBadges({ roles: ["volunteer"] }, { forChild: false })?.roles, ["volunteer"]);
});

test("show in profile is off unless explicitly true", () => {
  assert.equal(parseBadges({ roles: ["volunteer"] }, { forChild: false })?.showInProfile, false);
  assert.equal(parseBadges({ roles: ["volunteer"], showInProfile: true }, { forChild: false })?.showInProfile, true);
  assert.equal(parseBadges({ roles: ["volunteer"], showInProfile: "yes" }, { forChild: false }), null);
});

test("a child has no professional roles", () => {
  assert.equal(parseBadges({ roles: ["volunteer"] }, { forChild: true }), null);
  assert.deepEqual(parseBadges({ features: ["speech"], consent: true }, { forChild: true })?.features, ["speech"]);
});

test("isEmpty", () => {
  assert.ok(isEmpty({ features: [], communication: [], roles: [] }));
  assert.equal(isEmpty({ features: [], communication: [], roles: ["volunteer"] }), false);
});

test("every badge has a name in every language", () => {
  for (const [loc, m] of Object.entries({ ru, en, uz, uzCyrl, kaa, ky, kk })) {
    for (const [group, list] of [["features", BADGE_FEATURES], ["communication", BADGE_COMMUNICATION], ["roles", BADGE_ROLES]]) {
      for (const slug of list) assert.ok(m.badges.options[group][slug]?.name, `${loc}.${group}.${slug}`);
    }
  }
});

test("conditions: free text that needs the consent, never for a child", () => {
  const ok = parseBadges({ conditions: "  Ramp,   captions \r\n\r\n\r\nbreaks ", consent: true }, { forChild: false });
  assert.equal(ok?.conditions, "Ramp, captions\n\nbreaks");
  assert.equal(parseBadges({ conditions: "Ramp" }, { forChild: false }), null, "no consent");
  assert.equal(parseBadges({ conditions: "Ramp", consent: true }, { forChild: true }), null, "child");
  assert.equal(parseBadges({ conditions: "a\u0000b", consent: true }, { forChild: false }), null);
  assert.equal(parseBadges({ conditions: 5, consent: true }, { forChild: false }), null);
  assert.equal(parseBadges({ conditions: "x".repeat(501), consent: true }, { forChild: false }), null);
  assert.equal(isEmpty({ features: [], communication: [], roles: [], conditions: "Ramp" }), false);
  assert.equal(isEmpty({ features: [], communication: [], roles: [], conditions: "" }), true);
});
