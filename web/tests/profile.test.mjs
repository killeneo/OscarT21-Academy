// Unit tests for onboarding profile validation. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { BIO_MAX, multilineText, parseContactEmail, parseOnboarding, parseParentQuestionnaire, parsePhone, parseTelegram } from "../lib/profile/validate.ts";

test("bio: keeps line breaks (one empty line at most), collapses spaces, refuses control characters", () => {
  assert.equal(multilineText(undefined, BIO_MAX), "");
  assert.equal(multilineText("  Hello   world \r\n\r\n\r\n\r\nSecond\tline  ", BIO_MAX), "Hello world\n\nSecond line");
  assert.equal(multilineText("a\u0000b", BIO_MAX), null);
  assert.equal(multilineText("a\u001bb", BIO_MAX), null);
  assert.equal(multilineText(42, BIO_MAX), null);
  assert.equal(multilineText("я".repeat(BIO_MAX), BIO_MAX)?.length, BIO_MAX);
  assert.equal(multilineText("я".repeat(BIO_MAX + 1), BIO_MAX), null);
});

const isCity = (v) => v === "tashkent" || v === "samarkand";

const specialist = {
  displayName: "  Demo   Specialist ", category: "tutor", city: "tashkent", formats: ["online", "offline", "online"],
  priceFrom: 100000, priceTo: "150000", experienceYears: 5, ageMin: 3, ageMax: 12, headline: "Hello", submit: true,
};

test("parent questionnaire: all required except opportunities; lists are fixed", () => {
  const p = {
    city: "tashkent", firstName: " Dilnoza ", lastName: "Karimova", district: "Yunusabad", contactPhone: "90 123 45 67", contactEmail: "d@example.uz",
    relation: "mother", gender: "female", goals: ["tutor", "education", "tutor"], locale: "uz", showContactPhone: true,
  };
  const r = parseOnboarding("parent", p, isCity);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, {
    city: "tashkent",
    questionnaire: {
      firstName: "Dilnoza", lastName: "Karimova", district: "Yunusabad", contactPhone: "+998901234567", contactEmail: "d@example.uz",
      showContactPhone: true, showContactEmail: false, relation: "mother", gender: "female", goals: ["education", "tutor"], opportunities: [], locale: "uz",
    },
  });
  assert.deepEqual(parseParentQuestionnaire({ ...p, opportunities: ["mentoring", "events"] }).data.opportunities, ["events", "mentoring"]);
  assert.equal(parseParentQuestionnaire({ ...p, locale: undefined }).data.locale, null, "no language: the stored one stays");
  const field = (patch) => parseParentQuestionnaire({ ...p, ...patch }).field;
  assert.equal(field({ firstName: "" }), "firstName");
  assert.equal(field({ lastName: " " }), "lastName");
  assert.equal(field({ district: "" }), "district");
  assert.equal(field({ district: "x".repeat(101) }), "district");
  assert.equal(field({ contactPhone: "" }), "contactPhone");
  assert.equal(field({ contactEmail: "" }), "contactEmail");
  assert.equal(field({ contactEmail: "a@b" }), "contactEmail");
  assert.equal(field({ locale: "fr" }), "locale");
  assert.equal(field({ relation: "uncle" }), "relation");
  assert.equal(field({ relation: undefined }), "relation");
  assert.equal(field({ gender: undefined }), "gender");
  assert.equal(field({ gender: "other" }), "gender");
  assert.equal(field({ goals: [] }), "goals");
  assert.equal(field({ goals: ["tutor", "money"] }), "goals");
  assert.equal(field({ opportunities: ["fame"] }), "opportunities");
  assert.equal(field({ showContactEmail: "yes" }), "showContactEmail");
  assert.deepEqual(parseOnboarding("parent", { ...p, city: "atlantis" }, isCity), { ok: false });
  // Without the questionnaire (sign-up step, older client) a parent still gives only a city; an individual never has it.
  assert.deepEqual(parseOnboarding("parent", { city: "tashkent" }, isCity).data, { city: "tashkent" });
  assert.deepEqual(parseOnboarding("individual", p, isCity).data, { city: "tashkent", gender: "female" });
  assert.deepEqual(parseOnboarding("individual", { city: "tashkent" }, isCity).data, { city: "tashkent" }, "no gender sent: the stored one stays");
  assert.deepEqual(parseOnboarding("individual", { city: "tashkent", gender: "x" }, isCity), { ok: false, field: "gender" });
});

test("parent needs only a known city", () => {
  assert.deepEqual(parseOnboarding("parent", { city: "tashkent" }, isCity), { ok: true, role: "parent", data: { city: "tashkent" } });
  assert.equal(parseOnboarding("parent", { city: "atlantis" }, isCity).ok, false);
  assert.equal(parseOnboarding("parent", {}, isCity).ok, false);
});

test("organization requires name and a valid type", () => {
  const ok = parseOnboarding("organization", { city: "samarkand", name: " School 5 ", orgType: "school" }, isCity);
  assert.deepEqual(ok, { ok: true, role: "organization", data: { name: "School 5", orgType: "school", city: "samarkand", audiences: null } }, "no list sent: kept as stored");
  const withAud = parseOnboarding("organization", { city: "samarkand", name: "X", orgType: "ngo", audiences: ["vision", "hearing", "vision"] }, isCity);
  assert.deepEqual(withAud.data.audiences, ["hearing", "vision"]);
  assert.deepEqual(parseOnboarding("organization", { city: "samarkand", name: "X", orgType: "ngo", audiences: [] }, isCity).data.audiences, []);
  for (const audiences of [["blind"], "vision", null, [1]]) {
    assert.equal(parseOnboarding("organization", { city: "samarkand", name: "X", orgType: "ngo", audiences }, isCity).ok, false, JSON.stringify(audiences));
  }
  assert.equal(parseOnboarding("organization", { city: "samarkand", name: "", orgType: "school" }, isCity).ok, false);
  assert.equal(parseOnboarding("organization", { city: "samarkand", name: "X", orgType: "bank" }, isCity).ok, false);
});

test("specialist: normalises input and de-duplicates formats", () => {
  const r = parseOnboarding("specialist", specialist, isCity);
  assert.equal(r.ok, true);
  assert.equal(r.data.displayName, "Demo Specialist");
  assert.deepEqual(r.data.formats, ["online", "offline"]);
  assert.equal(r.data.priceTo, 150000);
  assert.equal("submit" in r.data, false, "sending for review is not part of saving the questionnaire");
  assert.deepEqual([r.data.education, r.data.workplace, r.data.qualification], ["", "", ""], "optional in a draft");
});

test("specialist: questionnaire basis of the check is length-limited and free of control characters", () => {
  const full = parseOnboarding("specialist", { ...specialist, education: " TSPU,\r\n\n\n\nspeech therapy ", workplace: "  School   5 ", qualification: "ABA course 2024" }, isCity);
  assert.equal(full.ok, true);
  assert.equal(full.data.education, "TSPU,\n\nspeech therapy");
  assert.equal(full.data.workplace, "School 5");
  for (const bad of [{ education: "x".repeat(501) }, { workplace: "x".repeat(201) }, { qualification: "x".repeat(1001) }, { education: "a\u0000b" }, { workplace: { name: "School" } }, { qualification: 5 }]) {
    assert.equal(parseOnboarding("specialist", { ...specialist, ...bad }, isCity).ok, false, JSON.stringify(bad).slice(0, 40));
  }
});

test("specialist: rejects inconsistent or hostile values", () => {
  const bad = [
    { priceTo: 50000 }, // below priceFrom
    { ageMin: 15, ageMax: 5 },
    { ageMax: 19 },
    { experienceYears: 80 },
    { formats: [] },
    { formats: ["hybrid"] },
    { category: "x'; DROP TABLE users;--" },
    { displayName: "" },
    { headline: "a".repeat(201) },
    { priceFrom: -1 },
  ];
  for (const patch of bad) assert.equal(parseOnboarding("specialist", { ...specialist, ...patch }, isCity).ok, false, JSON.stringify(patch));
});

test("moderators and administrators have no self-service profile", () => {
  assert.equal(parseOnboarding("admin", { city: "tashkent" }, isCity).ok, false);
  assert.equal(parseOnboarding("moderator", { city: "tashkent" }, isCity).ok, false);
});

test("a client cannot smuggle a verification status", () => {
  const r = parseOnboarding("specialist", { ...specialist, verificationStatus: "confirmed", isPublished: true }, isCity);
  assert.equal(r.ok, true);
  assert.equal("verificationStatus" in r.data, false);
  assert.equal("isPublished" in r.data, false);
});

test("specialist: first and last name make the display name; an older client's displayName still works", () => {
  const { displayName: _old, ...base } = specialist;
  void _old;
  const r = parseOnboarding("specialist", { ...base, firstName: "  Alan ", lastName: " Smith  " }, isCity);
  assert.equal(r.ok, true);
  assert.equal(r.data.displayName, "Alan Smith");
  assert.equal(r.data.firstName, "Alan");
  assert.equal(r.data.lastName, "Smith");
  assert.equal(parseOnboarding("specialist", { ...base, firstName: "", lastName: "Smith" }, isCity).ok, false);
  assert.equal(parseOnboarding("specialist", { ...base, firstName: "A".repeat(61) }, isCity).ok, false);
  const legacy = parseOnboarding("specialist", specialist, isCity);
  assert.equal(legacy.data.firstName, "Demo Specialist");
  assert.equal(legacy.data.lastName, "");
});

test("specialist: birth year optional, shown only when given and asked for", () => {
  const year = new Date().getUTCFullYear();
  assert.equal(parseOnboarding("specialist", specialist, isCity).data.birthYear, null);
  const r = parseOnboarding("specialist", { ...specialist, birthYear: "1990", showBirthYear: true }, isCity);
  assert.equal(r.data.birthYear, 1990);
  assert.equal(r.data.showBirthYear, true);
  assert.equal(parseOnboarding("specialist", { ...specialist, birthYear: null, showBirthYear: true }, isCity).data.showBirthYear, false);
  for (const bad of [1919, year - 15, "19x0", 1990.5]) {
    assert.equal(parseOnboarding("specialist", { ...specialist, birthYear: bad }, isCity).ok, false, String(bad));
  }
  assert.equal(parseOnboarding("specialist", { ...specialist, showBirthYear: "yes" }, isCity).ok, false);
});

test("specialist: contacts are normalized, and anything else is refused", () => {
  assert.equal(parsePhone("+998 (90) 123-45-67"), "+998901234567");
  assert.equal(parsePhone(""), "");
  // Without "+": a 9-digit Uzbek number, the country code first, or the international "00" prefix.
  assert.equal(parsePhone("90 123 45 67"), "+998901234567");
  assert.equal(parsePhone("998901234567"), "+998901234567");
  assert.equal(parsePhone("00998901234567"), "+998901234567");
  assert.equal(parsePhone("7 701 123 45 67"), "+77011234567");
  for (const bad of ["8 (90) 123-45-67", "0901234567", "12345", "+99 1", "+998901234567890123", "call me", 5]) assert.equal(parsePhone(bad), null, String(bad));
  assert.equal(parseTelegram("@alan_smith"), "alan_smith");
  assert.equal(parseTelegram("https://t.me/alan_smith"), "alan_smith");
  assert.equal(parseTelegram("t.me/alan_smith"), "alan_smith");
  for (const bad of ["@al", "javascript:alert(1)", "1alan", "https://evil.example/alan_smith"]) assert.equal(parseTelegram(bad), null, bad);
  assert.equal(parseContactEmail(" a.b@example.uz "), "a.b@example.uz");
  for (const bad of ["a@b", "a b@c.uz", "<a@b.uz>", "x".repeat(250) + "@b.uz"]) assert.equal(parseContactEmail(bad), null, bad);
  const r = parseOnboarding("specialist", { ...specialist, contactPhone: "+998 90 123 45 67", contactTelegram: "@alan_smith", contactEmail: "a@b.uz" }, isCity);
  assert.deepEqual([r.data.contactPhone, r.data.contactTelegram, r.data.contactEmail], ["+998901234567", "alan_smith", "a@b.uz"]);
  assert.deepEqual(parseOnboarding("specialist", { ...specialist, contactPhone: "nope" }, isCity), { ok: false, field: "contactPhone" });
});

test("specialist: gender is male or female, optional for an older client", () => {
  assert.equal(parseOnboarding("specialist", { ...specialist, gender: "female" }, isCity).data.gender, "female");
  assert.equal(parseOnboarding("specialist", { ...specialist, gender: "male" }, isCity).data.gender, "male");
  assert.equal(parseOnboarding("specialist", specialist, isCity).data.gender, null);
  assert.equal(parseOnboarding("specialist", { ...specialist, gender: "" }, isCity).data.gender, null);
  for (const bad of ["other", "M", 1, true, ["male"]]) {
    assert.deepEqual(parseOnboarding("specialist", { ...specialist, gender: bad }, isCity), { ok: false, field: "gender" }, String(bad));
  }
});

test("specialist: a refusal names the first invalid field, in form order", () => {
  const field = (patch) => parseOnboarding("specialist", { ...specialist, ...patch }, isCity).field;
  assert.equal(field({ contactTelegram: "@al" }), "contactTelegram");
  assert.equal(field({ contactEmail: "a@b" }), "contactEmail");
  assert.equal(field({ birthYear: 1800 }), "birthYear");
  assert.equal(field({ firstName: "", displayName: undefined }), "firstName");
  assert.equal(field({ priceFrom: 100000, priceTo: 50000 }), "priceTo");
  assert.equal(field({ birthYear: 1800, contactPhone: "nope" }), "birthYear");
  assert.equal(parseOnboarding("specialist", specialist, isCity).ok, true);
});

test("specialist: skills and interests are optional multi-line text with limits", () => {
  const r = parseOnboarding("specialist", { ...specialist, skills: "ABA\r\nPECS", interests: "Inclusion" }, isCity);
  assert.equal(r.data.skills, "ABA\nPECS");
  assert.equal(r.data.interests, "Inclusion");
  assert.equal(parseOnboarding("specialist", { ...specialist, skills: "x".repeat(1001) }, isCity).ok, false);
  assert.equal(parseOnboarding("specialist", { ...specialist, interests: "x".repeat(501) }, isCity).ok, false);
  assert.equal(parseOnboarding("specialist", { ...specialist, skills: "a\u0000" }, isCity).ok, false);
});

test("specialist: each contact is shown only when asked for and filled in", () => {
  const r = parseOnboarding("specialist", { ...specialist, contactPhone: "+998901234567", showContactPhone: true, showContactTelegram: true, showContactEmail: false }, isCity);
  assert.deepEqual([r.data.showContactPhone, r.data.showContactTelegram, r.data.showContactEmail], [true, false, false], "no Telegram given");
  assert.equal(parseOnboarding("specialist", specialist, isCity).data.showContactPhone, false, "off by default");
  assert.equal(parseOnboarding("specialist", { ...specialist, showContactEmail: "yes" }, isCity).ok, false);
});
