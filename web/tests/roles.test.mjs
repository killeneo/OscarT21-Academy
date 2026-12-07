// Unit tests for account kinds and person roles (ADR 0013): role checks, sign-up choice, whom a request is for.
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_CHOICE,
  PERSON_ROLES,
  decodeChoice,
  encodeChoice,
  hasRole,
  isClient,
  isClientOrProfessional,
  isParent,
  isProfessional,
  parsePersonRoles,
  parseSignupChoice,
  profileKind,
  requestForSelf,
} from "../lib/auth/roles.ts";

const person = (...roles) => ({ accountKind: "person", roles });
const kind = (accountKind) => ({ accountKind, roles: [] });

test("roles count only on a person account", () => {
  // A staff or organization account with leftover role rows gets nothing from them.
  for (const k of ["organization", "moderator", "admin"]) {
    const u = { accountKind: k, roles: [...PERSON_ROLES] };
    assert.equal(hasRole(u, "specialist"), false, k);
    assert.equal(isProfessional(u), false, k);
    assert.equal(isClient(u), false, k);
  }
});

test("every professional role opens the professional cabinet; combined roles open both sides", () => {
  for (const r of ["specialist", "tutor", "expert", "mentor"]) assert.ok(isProfessional(person(r)), r);
  for (const r of ["learner", "client", "parent", "job_seeker"]) assert.equal(isProfessional(person(r)), false, r);
  const multi = person("learner", "client", "expert", "mentor");
  assert.ok(isProfessional(multi) && isClient(multi) && isClientOrProfessional(multi));
  assert.equal(isParent(multi), false);
  assert.equal(isClientOrProfessional(person("learner")), false);
});

test("role lists: known values only, not empty, deduplicated, in a fixed order", () => {
  assert.deepEqual(parsePersonRoles(["mentor", "learner", "mentor"]), ["learner", "mentor"]);
  for (const bad of [[], ["admin"], ["moderator"], ["learner", "root"], ["Learner"], "learner", null, undefined, {}, [1]]) {
    assert.equal(parsePersonRoles(bad), null, JSON.stringify(bad));
  }
  assert.equal(parsePersonRoles(Array(100).fill("learner")), null, "oversized lists are refused");
});

test("sign-up choice: roles or an organization, never a staff kind", () => {
  assert.deepEqual(parseSignupChoice({ roles: ["expert", "client"] }), { kind: "person", roles: ["client", "expert"] });
  assert.deepEqual(parseSignupChoice({ accountKind: "organization" }), { kind: "organization" });
  assert.equal(parseSignupChoice({ accountKind: "organization", roles: ["learner"] }), null);
  for (const accountKind of ["admin", "moderator", "ADMIN", "person "]) assert.equal(parseSignupChoice({ accountKind, roles: ["learner"] }), null, accountKind);
  assert.deepEqual(parseSignupChoice({ accountKind: "person", roles: ["learner"] }), { kind: "person", roles: ["learner"] });
  for (const body of [{ roles: [] }, { roles: ["admin"] }, { role: "admin" }, { role: "moderator" }, { role: "parent' OR 1=1" }, null, "x"]) {
    const c = parseSignupChoice(body);
    assert.ok(c === null || c.kind === "person" || c.kind === "organization", JSON.stringify(body));
    if (c?.kind === "person") assert.ok(c.roles.every((r) => PERSON_ROLES.includes(r)));
  }
  assert.equal(parseSignupChoice({ role: "admin" }), null);
  assert.equal(parseSignupChoice({ roles: ["admin"] }), null);
});

test("the older single-role sign-up still works for one release", () => {
  assert.deepEqual(parseSignupChoice({ role: "parent" }), { kind: "person", roles: ["parent"] });
  assert.deepEqual(parseSignupChoice({ role: "individual" }), { kind: "person", roles: ["learner", "client"] });
  assert.deepEqual(parseSignupChoice({ role: "specialist" }), { kind: "person", roles: ["specialist"] });
  assert.deepEqual(parseSignupChoice({ role: "organization" }), { kind: "organization" });
  assert.deepEqual(DEFAULT_CHOICE, { kind: "person", roles: ["learner"] });
});

test("the choice survives the e-mail link and the OAuth cookie", () => {
  for (const c of [{ kind: "organization" }, { kind: "person", roles: ["learner"] }, { kind: "person", roles: ["client", "parent", "tutor"] }]) {
    assert.deepEqual(decodeChoice(encodeChoice(c)), c);
  }
  assert.deepEqual(decodeChoice("individual"), { kind: "person", roles: ["learner", "client"] });
  for (const bad of ["", "admin", "moderator", "learner,admin", ",", null, undefined]) assert.equal(decodeChoice(bad), null, String(bad));
});

test("whom a request is for comes from the roles, and the form decides only when both apply", () => {
  assert.equal(requestForSelf(person("client"), undefined), true);
  assert.equal(requestForSelf(person("parent"), undefined), false);
  assert.equal(requestForSelf(person("client", "parent"), undefined), null, "both roles: the form must say");
  assert.equal(requestForSelf(person("client", "parent"), "self"), true);
  assert.equal(requestForSelf(person("client", "parent"), "child"), false);
  assert.equal(requestForSelf(person("client"), "child"), null, "no parent role, no request for a child");
  assert.equal(requestForSelf(person("parent"), "self"), null);
  assert.equal(requestForSelf(person("client", "parent"), "other"), null);
  assert.equal(requestForSelf(person("specialist"), undefined), null);
});

test("profile questionnaire: organization, professional, parent or for oneself; none for staff", () => {
  assert.equal(profileKind(kind("organization")), "organization");
  assert.equal(profileKind(kind("moderator")), null);
  assert.equal(profileKind(kind("admin")), null);
  assert.equal(profileKind(person("parent", "mentor")), "specialist");
  assert.equal(profileKind(person("parent", "client")), "parent");
  assert.equal(profileKind(person("learner")), "individual");
});

test("project_participant is a person role, not a professional one", () => {
  assert.ok(PERSON_ROLES.includes("project_participant"));
  assert.equal(isProfessional({ accountKind: "person", roles: ["project_participant"] }), false);
});
