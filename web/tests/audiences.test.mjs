// Unit tests for who an organization works with (sign-up and organization profile).
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOrganization } from "../lib/cabinet/validate.ts";
import { BADGE_FEATURES } from "../lib/profile/badges.ts";
import { ORG_AUDIENCES, parseAudiences } from "../lib/profile/audiences.ts";

test("the organization groups are the same eight as the feature badges (one list of names on the sign-up form)", () => {
  assert.deepEqual([...ORG_AUDIENCES], [...BADGE_FEATURES]);
});

test("audiences: known groups only, deduplicated, in list order; an empty list is fine", () => {
  assert.deepEqual(parseAudiences(["speech", "mobility", "speech"]), ["mobility", "speech"]);
  assert.deepEqual(parseAudiences([]), []);
  for (const bad of [["blind"], ["Vision"], "vision", null, undefined, {}, [1], Array(9).fill("vision")]) {
    assert.equal(parseAudiences(bad), null, JSON.stringify(bad));
  }
});

test("the organization profile carries its audiences; none when not sent; an unknown group refuses the form", () => {
  const isCity = (v) => v === "tashkent";
  const base = { name: "School 5", orgType: "school", city: "tashkent" };
  assert.deepEqual(parseOrganization(base, isCity).audiences, []);
  assert.deepEqual(parseOrganization({ ...base, audiences: ["autism", "hearing"] }, isCity).audiences, ["hearing", "autism"]);
  assert.equal(parseOrganization({ ...base, audiences: ["autism", "x"] }, isCity), null);
});
