// Unit tests for the MVP cabinets' input rules. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canSubmitOrganization, parseSpecialistNeeds, childAge, normalizeEmail, normalizePhone, normalizeWebsite, orgModerationActions, orgModerationTarget,
  orgReasonRequired, parseChild, parseOrganization, parseService, statusAfterEdit,
} from "../lib/cabinet/validate.ts";

test("a service needs a title, a format and a price; duration is optional", () => {
  assert.deepEqual(parseService({ title: "  Logoped   session ", description: "Line\r\n\n\n\nTwo", format: "online", price: "150000", durationMinutes: "45" }), {
    title: "Logoped session", description: "Line\n\nTwo", format: "online", price: 150000, durationMinutes: 45,
  });
  assert.equal(parseService({ title: "x", format: "any", price: 0 }).durationMinutes, null);
  for (const bad of [{ title: "", format: "online", price: 1 }, { title: "x", format: "home", price: 1 }, { title: "x", format: "online", price: -1 }, { title: "x", format: "online", price: 1, durationMinutes: 5 }, { title: "x".repeat(121), format: "online", price: 1 }, { title: "a\u0000b", format: "online", price: 1 }]) {
    assert.equal(parseService(bad), null, JSON.stringify(bad).slice(0, 50));
  }
});

test("a child is only a label, a birth year for age 0..18 and known directions", () => {
  const isCat = (s) => s === "tutor" || s === "aba";
  assert.deepEqual(parseChild({ label: " Elder ", birthYear: 2019, directions: ["tutor", "tutor", "aba"] }, isCat, 2026), { label: "Elder", birthYear: 2019, directions: ["tutor", "aba"], needs: [], needsOther: "", city: null, interests: "", education: "" });
  assert.equal(childAge(2019, 2026), 7);
  for (const bad of [{ birthYear: 2007, directions: [] }, { birthYear: 2027, directions: [] }, { birthYear: 2020, directions: ["unknown"] }, { birthYear: 2020, directions: "tutor" }, { label: "x".repeat(41), birthYear: 2020, directions: [] }, { birthYear: 2020, directions: Array(11).fill("tutor") }]) {
    assert.equal(parseChild(bad, isCat, 2026), null, JSON.stringify(bad).slice(0, 50));
  }
  assert.equal(parseChild({ birthYear: 2020, directions: [], diagnosis: "x", name: "Ali" }, isCat, 2026).label, "", "unknown fields are ignored");
  // Ticked notes: only the fixed list, deduplicated and in list order; free text and unknown slugs are refused.
  assert.deepEqual(parseChild({ birthYear: 2020, directions: [], needs: ["pace", "speech", "pace"] }, isCat, 2026).needs, ["speech", "pace"]);
  // "Other" needs a one-line note; without it (or without the tick) the note is dropped.
  assert.deepEqual(parseChild({ birthYear: 2020, directions: [], needs: ["other", "pace"], needsOther: "  Loves  trains " }, isCat, 2026), { label: "", birthYear: 2020, directions: [], needs: ["pace", "other"], needsOther: "Loves trains", city: null, interests: "", education: "" });
  assert.deepEqual(parseChild({ birthYear: 2020, directions: [], needs: ["other"], needsOther: " " }, isCat, 2026).needs, []);
  assert.equal(parseChild({ birthYear: 2020, directions: [], needs: [], needsOther: "stale" }, isCat, 2026).needsOther, "");
  // City, interests and education (2026-12-06): a known city only; short multi-line text.
  const isCity = (v) => v === "tashkent";
  const k = parseChild({ birthYear: 2020, directions: [], city: "tashkent", interests: " Lego\r\nmusic ", education: "Kindergarten" }, isCat, 2026, isCity);
  assert.deepEqual([k.city, k.interests, k.education], ["tashkent", "Lego\nmusic", "Kindergarten"]);
  for (const bad of [{ city: "atlantis" }, { city: 5 }, { interests: "x".repeat(501) }, { education: "a\u0000b" }, { interests: ["x"] }]) {
    assert.equal(parseChild({ birthYear: 2020, directions: [], ...bad }, isCat, 2026, isCity), null, JSON.stringify(bad).slice(0, 40));
  }
  assert.equal(parseChild({ birthYear: 2020, directions: [], city: "tashkent" }, isCat, 2026), null, "no city list given: a city is refused");
  for (const bad of [{ needs: ["other"], needsOther: "x".repeat(201) }, { needs: ["other"], needsOther: 5 }, { needs: ["other"], needsOther: "a\u0000b" }]) assert.equal(parseChild({ birthYear: 2020, directions: [], ...bad }, isCat, 2026), null, JSON.stringify(bad).slice(0, 40));
  for (const bad of ["autism", ["autism"], ["pace", 5], "pace", [{}]]) assert.equal(parseChild({ birthYear: 2020, directions: [], needs: bad }, isCat, 2026), null, JSON.stringify(bad));
});

test("a specialist ticks needs from the fixed list without \"other\"", () => {
  assert.deepEqual(parseSpecialistNeeds(["pace", "speech", "pace"]), ["speech", "pace"]);
  assert.deepEqual(parseSpecialistNeeds([]), []);
  for (const bad of [undefined, "pace", ["other"], ["autism"], ["pace", 1], [{}], Array(11).fill("pace")]) assert.equal(parseSpecialistNeeds(bad), null, JSON.stringify(bad));
});

test("organization contacts: phone digits, https links only, plain e-mail", () => {
  assert.equal(normalizePhone("+998 (71) 123-45-67"), "+998711234567");
  assert.equal(normalizePhone(""), "");
  assert.equal(normalizePhone("call me"), null);
  assert.equal(normalizeWebsite("https://school5.uz/about"), "https://school5.uz/about");
  for (const bad of ["http://school5.uz", "javascript:alert(1)", "https://user:pass@x.uz", "https://localhost", "data:text/html,x", "https://a b.uz"]) assert.equal(normalizeWebsite(bad), null, bad);
  assert.equal(normalizeEmail(" Info@School5.UZ "), "info@school5.uz");
  assert.equal(normalizeEmail("not an email"), null);
  const isCity = (c) => c === "tashkent";
  assert.equal(parseOrganization({ name: "School 5", orgType: "school", city: "tashkent", website: "javascript:alert(1)" }, isCity), null);
  assert.equal(parseOrganization({ name: "School 5", orgType: "bank", city: "tashkent" }, isCity), null);
  assert.equal(parseOrganization({ name: "School 5", orgType: "school", city: "tashkent" }, isCity).phone, "");
});

test("organization workflow: only a moderator publishes; renaming a published profile sends it back to review", () => {
  assert.equal(orgModerationTarget("approve", "pending"), "approved");
  assert.equal(orgModerationTarget("approve", "draft"), null);
  assert.equal(orgModerationTarget("approve", "rejected"), null);
  assert.equal(orgModerationTarget("block", "approved"), "blocked");
  assert.deepEqual(orgModerationActions("blocked"), []);
  assert.equal(orgReasonRequired("approve"), false);
  assert.equal(orgReasonRequired("reject"), true);
  assert.equal(canSubmitOrganization("draft"), true);
  assert.equal(canSubmitOrganization("rejected"), true);
  assert.equal(canSubmitOrganization("approved"), false);
  assert.equal(statusAfterEdit("approved", true), "pending");
  assert.equal(statusAfterEdit("approved", false), "approved");
  assert.equal(statusAfterEdit("draft", true), "draft");
});
