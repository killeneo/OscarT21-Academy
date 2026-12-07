// Complaints (ADR 0009): unit tests of the rules, and black-box tests against a RUNNING server and its dev database
// (skipped when either is unreachable). Run: npm test   (BASE_URL=http://localhost:3000 by default)
import assert from "node:assert/strict";
import { randomBytes, hash } from "node:crypto";
import { after, describe, test } from "node:test";
import pg from "pg";
import {
  canTransition,
  needsReason,
  nextStatuses,
  parseComplaintFilters,
  parseDecision,
  parseNewComplaint,
} from "../lib/complaints/rules.ts";
import { notificationPath } from "../lib/notifications/kinds.ts";

const ID = "3f2b8c1e-5d4a-4e6b-9c7d-1a2b3c4d5e6f";

test("complaint states: new -> in_review -> resolved | rejected; decisions are final", () => {
  assert.equal(canTransition("new", "in_review"), true);
  assert.equal(canTransition("new", "resolved"), true);
  assert.equal(canTransition("new", "rejected"), true);
  assert.equal(canTransition("in_review", "resolved"), true);
  assert.equal(canTransition("in_review", "rejected"), true);
  assert.equal(canTransition("in_review", "new"), false);
  assert.equal(canTransition("in_review", "in_review"), false);
  for (const from of ["resolved", "rejected"]) for (const to of ["new", "in_review", "resolved", "rejected"]) assert.equal(canTransition(from, to), false, `${from}->${to}`);
  assert.equal(canTransition("bogus", "resolved"), false);
  assert.deepEqual(nextStatuses("resolved"), []);
  assert.equal(needsReason("resolved"), true);
  assert.equal(needsReason("rejected"), true);
  assert.equal(needsReason("in_review"), false);
});

test("a new complaint: known target and reason, valid ids, optional text (required for 'other')", () => {
  assert.deepEqual(parseNewComplaint({ target: "specialist_profile", targetId: ID.toUpperCase(), reason: "spam" }), {
    target: "specialist_profile",
    targetId: ID,
    messageId: null,
    reason: "spam",
    body: "",
  });
  assert.deepEqual(parseNewComplaint({ target: "request_message", targetId: ID, messageId: ID, reason: "abuse", body: "  rude \r\n\r\n\r\nwords " }), {
    target: "request_message",
    targetId: ID,
    messageId: ID,
    reason: "abuse",
    body: "rude\n\nwords",
  });
  assert.equal(parseNewComplaint({ target: "request_message", targetId: ID, reason: "abuse" }), null, "message id required");
  assert.equal(parseNewComplaint({ target: "request_user", targetId: ID, messageId: ID, reason: "abuse" }), null, "no message id for a user complaint");
  assert.equal(parseNewComplaint({ target: "user", targetId: ID, reason: "spam" }), null);
  assert.equal(parseNewComplaint({ target: "request_user", targetId: "x", reason: "spam" }), null);
  assert.equal(parseNewComplaint({ target: "request_user", targetId: ID, reason: "boring" }), null);
  assert.equal(parseNewComplaint({ target: "request_user", targetId: ID, reason: "other", body: "short" }), null);
  assert.ok(parseNewComplaint({ target: "request_user", targetId: ID, reason: "other", body: "long enough text" }));
  assert.equal(parseNewComplaint({ target: "request_user", targetId: ID, reason: "spam", body: "x\u0000" }), null);
  assert.equal(parseNewComplaint({ target: "request_user", targetId: ID, reason: "spam", body: "я".repeat(1001) }), null);
  assert.equal(parseNewComplaint(null), null);
  assert.equal(parseNewComplaint([]), null);
});

test("a decision: a target status other than 'new', with a reason for final decisions", () => {
  assert.deepEqual(parseDecision({ to: "in_review" }), { to: "in_review", reason: "" });
  assert.deepEqual(parseDecision({ to: "resolved", reason: " Warned the user " }), { to: "resolved", reason: "Warned the user" });
  assert.equal(parseDecision({ to: "resolved", reason: "ok" }), null);
  assert.equal(parseDecision({ to: "rejected" }), null);
  assert.equal(parseDecision({ to: "new", reason: "reopen it" }), null);
  assert.equal(parseDecision({ to: "closed", reason: "whatever" }), null);
});

test("list filters ignore unknown values; the default view is open complaints", () => {
  assert.deepEqual(parseComplaintFilters({}), { status: null, open: true, target: null, page: 1 });
  assert.deepEqual(parseComplaintFilters({ status: "all", type: "request_message", page: "3" }), { status: null, open: false, target: "request_message", page: 3 });
  assert.deepEqual(parseComplaintFilters({ status: "resolved", type: "x", page: "-1" }), { status: "resolved", open: false, target: null, page: 1 });
  assert.equal(notificationPath("complaint_decision", "ru", ID), "/ru/complaints");
});

// ---------------------------------------------------------------------------------------------------------------
// Black-box part.

try {
  process.loadEnvFile(new URL("../.env.local", import.meta.url));
} catch {
  // no env file: rely on the environment
}
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const DOMAIN = "cmptest.invalid";
const sha256 = (v) => hash("sha256", v, "buffer");
const uniq = () => `${randomBytes(6).toString("hex")}@${DOMAIN}`;

let up = false;
try {
  up = (await fetch(`${BASE}/ru`, { signal: AbortSignal.timeout(5000) })).status < 500;
} catch {
  up = false;
}
let db = null;
try {
  db = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });
  await db.query("SELECT 1 FROM complaints LIMIT 0");
} catch {
  await db?.end().catch(() => {});
  db = null;
}

async function call(method, path, { cookie, body, origin = BASE } = {}) {
  const res = await fetch(BASE + path, {
    method,
    redirect: "manual",
    headers: { ...(origin ? { Origin: origin } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // a page
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const session = setCookie.map((c) => c.split(";")[0]).find((c) => /^(__Host-)?session=[^;]+/.test(c) && !/session=$/.test(c));
  return { status: res.status, json, text, session };
}
const post = (path, body, opts = {}) => call("POST", path, { ...opts, body });

/**
 * A test account with a session, created directly in the database: no sign-up requests, so this file never touches the
 * per-IP limits that the security suite (running in parallel) measures, and never resets `rate_limits`.
 */
async function register(role = "parent") {
  const email = uniq();
  // Staff and organizations are account kinds; parent and specialist are roles of a person account (ADR 0013).
  const kind = ["moderator", "admin", "organization"].includes(role) ? role : "person";
  const { rows } = await db.query(
    `INSERT INTO users (email, email_verified_at, display_name, account_kind, status, privacy_consent_at, privacy_consent_version, onboarding_completed_at, city, locale)
     VALUES ($1, now(), 'Cmp Test', $2::account_kind, 'active', now(), 'test', now(), 'tashkent', 'ru') RETURNING id`,
    [email, kind],
  );
  if (kind === "person") await db.query("INSERT INTO user_roles (user_id, role) VALUES ($1, $2::person_role)", [rows[0].id, role]);
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [rows[0].id, sha256(token)]);
  // The cookie is "session" on a dev server and "__Host-session" in production; send both.
  return { email, session: `session=${token}; __Host-session=${token}`, id: rows[0].id };
}
async function staff(role) {
  return register(role);
}
const categorySlug = async () => (await db.query("SELECT slug FROM specialist_categories WHERE is_active ORDER BY slug LIMIT 1")).rows[0]?.slug;
async function publishedSpecialist() {
  const spec = await register("specialist");
  const { rows } = await db.query(
    `INSERT INTO specialist_profiles (user_id, display_name, category, headline, city, formats, price_from, price_to, verification_status, is_published)
     VALUES ($1, $2, $3, 'Hello', 'tashkent', '{online}', 100000, 200000, 'confirmed', true) RETURNING id`,
    [spec.id, `Spec ${randomBytes(3).toString("hex")}`, await categorySlug()],
  );
  return { ...spec, profileId: rows[0].id };
}
/** An accepted request between a new parent and a new specialist, with one message from each side. */
async function conversation() {
  const spec = await publishedSpecialist();
  const parent = await register();
  const body = { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: "", comment: "" };
  const created = await post("/api/requests", body, { cookie: parent.session });
  assert.equal(created.status, 201, created.text);
  const id = created.json.id;
  assert.equal((await post(`/api/requests/${id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);
  const fromSpec = await post(`/api/requests/${id}/messages`, { body: "Hello from the specialist" }, { cookie: spec.session });
  assert.equal(fromSpec.status, 201, fromSpec.text);
  const fromParent = await post(`/api/requests/${id}/messages`, { body: "Hello from the parent" }, { cookie: parent.session });
  assert.equal(fromParent.status, 201, fromParent.text);
  return { spec, parent, id, specMessage: fromSpec.json.message.id, parentMessage: fromParent.json.message.id };
}
const looksMissing = (r) => r.status === 404 || (r.status === 200 && r.text.includes("This page could not be found"));
const audit = async (action, complaintId) =>
  (await db.query("SELECT actor_user_id, target_user_id, details FROM audit_events WHERE action = $1 AND details ->> 'complaintId' = $2 ORDER BY id", [action, complaintId])).rows;

describe("complaints (black-box)", { skip: !up || !db ? "server or database (with migration 0025) not reachable" : false }, () => {
  after(async () => {
    const test = "SELECT id FROM users WHERE email LIKE $1";
    await db.query(`DELETE FROM audit_events WHERE actor_user_id IN (${test}) OR target_user_id IN (${test})`, [`%@${DOMAIN}`]);
    await db.query(`DELETE FROM complaints WHERE reporter_user_id IN (${test}) OR reported_user_id IN (${test})`, [`%@${DOMAIN}`]);
    await db.query(`DELETE FROM specialist_profiles WHERE user_id IN (${test})`, [`%@${DOMAIN}`]);
    await db.query("DELETE FROM users WHERE email LIKE $1", [`%@${DOMAIN}`]);
    await db.end();
  });

  test("a parent reports a published profile once; specialists, strangers and bad input are refused", async () => {
    const spec = await publishedSpecialist();
    const parent = await register();
    const body = { target: "specialist_profile", targetId: spec.profileId, reason: "fake_profile", body: "Diploma looks fake" };
    assert.equal((await post("/api/complaints", body)).status, 401, "signed out");
    assert.equal((await post("/api/complaints", body, { cookie: parent.session, origin: "https://evil.example" })).status, 403, "cross-site");
    const r = await post("/api/complaints", body, { cookie: parent.session });
    assert.equal(r.status, 201, r.text);
    const row = (await db.query("SELECT reporter_user_id, reported_user_id, status, target_type FROM complaints WHERE id = $1", [r.json.id])).rows[0];
    assert.deepEqual(row, { reporter_user_id: parent.id, reported_user_id: spec.id, status: "new", target_type: "specialist_profile" });
    assert.equal((await post("/api/complaints", body, { cookie: parent.session })).status, 409, "duplicate open complaint");

    const other = await publishedSpecialist();
    assert.equal((await post("/api/complaints", { ...body, targetId: spec.profileId }, { cookie: other.session })).status, 404, "a specialist cannot report a profile");
    await db.query("UPDATE specialist_profiles SET is_published = false, verification_status = 'awaiting_moderation' WHERE id = $1", [other.profileId]);
    assert.equal((await post("/api/complaints", { ...body, targetId: other.profileId }, { cookie: parent.session })).status, 404, "unpublished profile");
    assert.equal((await post("/api/complaints", { ...body, targetId: "00000000-0000-4000-8000-000000000000" }, { cookie: parent.session })).status, 404);
    assert.equal((await post("/api/complaints", { ...body, reason: "boring" }, { cookie: parent.session })).status, 400);
    const mod = await staff("moderator");
    assert.equal((await post("/api/complaints", body, { cookie: mod.session })).status, 404, "staff do not file complaints");
  });

  test("in a chat each side can report the other side and their messages, not their own; strangers get 404", async () => {
    const c = await conversation();
    const user = { target: "request_user", targetId: c.id, reason: "abuse" };
    const r1 = await post("/api/complaints", user, { cookie: c.parent.session });
    assert.equal(r1.status, 201, r1.text);
    const r2 = await post("/api/complaints", user, { cookie: c.spec.session });
    assert.equal(r2.status, 201, r2.text);
    assert.equal((await db.query("SELECT reported_user_id FROM complaints WHERE id = $1", [r1.json.id])).rows[0].reported_user_id, c.spec.id);
    assert.equal((await db.query("SELECT reported_user_id FROM complaints WHERE id = $1", [r2.json.id])).rows[0].reported_user_id, c.parent.id);

    const msg = { target: "request_message", targetId: c.id, messageId: c.specMessage, reason: "inappropriate" };
    const r3 = await post("/api/complaints", msg, { cookie: c.parent.session });
    assert.equal(r3.status, 201, r3.text);
    assert.equal((await db.query("SELECT message_snapshot FROM complaints WHERE id = $1", [r3.json.id])).rows[0].message_snapshot, "Hello from the specialist");
    assert.equal((await post("/api/complaints", { ...msg, messageId: c.parentMessage }, { cookie: c.parent.session })).status, 404, "own message");

    // Someone else's request: the same 404 as an unknown one, nothing stored.
    const stranger = await register();
    const before = (await db.query("SELECT count(*)::int AS n FROM complaints WHERE reporter_user_id = $1", [stranger.id])).rows[0].n;
    assert.equal((await post("/api/complaints", user, { cookie: stranger.session })).status, 404);
    assert.equal((await post("/api/complaints", msg, { cookie: stranger.session })).status, 404);
    const otherSpec = await publishedSpecialist();
    assert.equal((await post("/api/complaints", user, { cookie: otherSpec.session })).status, 404);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM complaints WHERE reporter_user_id = $1", [stranger.id])).rows[0].n, before);
    // A message of another request cannot be smuggled in with this request's id.
    const c2 = await conversation();
    assert.equal((await post("/api/complaints", { ...msg, messageId: c2.specMessage }, { cookie: c.parent.session })).status, 404);
  });

  test("a parent can file at most 5 complaints a day", async () => {
    const parent = await register();
    for (let i = 0; i < 5; i++) {
      const spec = await publishedSpecialist();
      const r = await post("/api/complaints", { target: "specialist_profile", targetId: spec.profileId, reason: "spam" }, { cookie: parent.session });
      assert.equal(r.status, 201, r.text);
    }
    const spec = await publishedSpecialist();
    assert.equal((await post("/api/complaints", { target: "specialist_profile", targetId: spec.profileId, reason: "spam" }, { cookie: parent.session })).status, 429);
  });

  test("only moderators and administrators see complaints; others get 404", async () => {
    const spec = await publishedSpecialist();
    const parent = await register();
    const r = await post("/api/complaints", { target: "specialist_profile", targetId: spec.profileId, reason: "spam" }, { cookie: parent.session });
    assert.equal(r.status, 201);
    for (const who of [parent, spec]) {
      assert.ok(looksMissing(await call("GET", "/ru/moderation/complaints", { cookie: who.session })), "list");
      assert.ok(looksMissing(await call("GET", `/ru/moderation/complaints/${r.json.id}`, { cookie: who.session })), "card");
      assert.equal((await post(`/api/moderation/complaints/${r.json.id}`, { to: "rejected", reason: "Not a violation" }, { cookie: who.session })).status, 404, "decision");
      assert.ok(looksMissing(await call("GET", `/ru/admin/users/${spec.id}`, { cookie: who.session })), "user card");
    }
    const signedOut = await call("GET", "/ru/moderation/complaints");
    // Redirects inside Suspense are streamed (200 with a redirect marker) rather than sent as a 3xx.
    assert.ok((signedOut.status >= 300 && signedOut.status < 400) || signedOut.text.includes("login?next=%2Fru%2Fmoderation%2Fcomplaints"), "signed out: to the login page");
    const mod = await staff("moderator");
    assert.ok(looksMissing(await call("GET", `/ru/admin/users/${spec.id}`, { cookie: mod.session })), "the user card is for administrators only");
    const list = await call("GET", "/ru/moderation/complaints?status=all&type=specialist_profile", { cookie: mod.session });
    assert.equal(list.status, 200);
    assert.ok(list.text.includes(`/ru/moderation/complaints/${r.json.id}`));
    const card = await call("GET", `/ru/moderation/complaints/${r.json.id}`, { cookie: mod.session });
    assert.equal(card.status, 200);
    assert.equal((await audit("complaint.view", r.json.id)).length >= 1, true, "opening a card is audited");
  });

  test("state machine, audit and the reporter's notification", async () => {
    const c = await conversation();
    const r = await post("/api/complaints", { target: "request_message", targetId: c.id, messageId: c.specMessage, reason: "abuse", body: "Rude" }, { cookie: c.parent.session });
    assert.equal(r.status, 201, r.text);
    const id = r.json.id;
    const mod = await staff("moderator");
    const decide = (body, who = mod) => post(`/api/moderation/complaints/${id}`, body, { cookie: who.session });

    assert.equal((await decide({ to: "in_review" }, mod)).status, 200);
    assert.equal((await decide({ to: "in_review" })).status, 409, "already in review");
    assert.equal((await decide({ to: "resolved", reason: "ok" })).status, 400, "reason too short");
    assert.equal((await decide({ to: "new", reason: "reopen it" })).status, 400);
    assert.equal((await post(`/api/moderation/complaints/${id}`, { to: "resolved", reason: "Warned the user" }, { cookie: mod.session, origin: "https://evil.example" })).status, 403);
    const admin = await staff("admin");
    const done = await decide({ to: "resolved", reason: "Warned the user" }, admin);
    assert.equal(done.status, 200, done.text);
    assert.equal((await decide({ to: "rejected", reason: "Changed my mind" })).status, 409, "decisions are final");

    const row = (await db.query("SELECT status, resolution, handled_by, closed_at IS NOT NULL AS closed FROM complaints WHERE id = $1", [id])).rows[0];
    assert.deepEqual(row, { status: "resolved", resolution: "Warned the user", handled_by: admin.id, closed: true });
    const events = (await db.query("SELECT from_status, to_status FROM complaint_events WHERE complaint_id = $1 ORDER BY id", [id])).rows;
    assert.deepEqual(events, [
      { from_status: null, to_status: "new" },
      { from_status: "new", to_status: "in_review" },
      { from_status: "in_review", to_status: "resolved" },
    ]);
    const a1 = await audit("complaint.in_review", id);
    assert.equal(a1.length, 1);
    assert.equal(a1[0].actor_user_id, mod.id);
    assert.equal(a1[0].target_user_id, c.spec.id);
    const a2 = await audit("complaint.resolved", id);
    assert.equal(a2.length, 1);
    assert.equal(a2[0].actor_user_id, admin.id);
    assert.equal(a2[0].details.reason, "Warned the user");

    const notes = (await db.query("SELECT kind, entity_id, status FROM notifications WHERE user_id = $1 AND kind = 'complaint_decision'", [c.parent.id])).rows;
    assert.deepEqual(notes, [{ kind: "complaint_decision", entity_id: id, status: "resolved" }]);
    const reportedNotes = (await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'complaint_decision'", [c.spec.id])).rows[0].n;
    assert.equal(reportedNotes, 0, "the reported user is not told");

    const mine = await call("GET", "/ru/complaints", { cookie: c.parent.session });
    assert.equal(mine.status, 200);
    assert.ok(!mine.text.includes("Warned the user"), "the staff's reason stays with the staff");
  });

  test("staff do not decide complaints they are a party to", async () => {
    const c = await conversation();
    const r = await post("/api/complaints", { target: "request_user", targetId: c.id, reason: "spam" }, { cookie: c.parent.session });
    assert.equal(r.status, 201);
    // The reported specialist later becomes a moderator.
    await db.query("UPDATE users SET account_kind = 'moderator' WHERE id = $1", [c.spec.id]);
    assert.equal((await post(`/api/moderation/complaints/${r.json.id}`, { to: "rejected", reason: "Not a violation" }, { cookie: c.spec.session })).status, 403);
    assert.equal((await db.query("SELECT status FROM complaints WHERE id = $1", [r.json.id])).rows[0].status, "new");
  });

  test("the administrator's user card shows the profile without children's data and is audited", async () => {
    const parent = await register();
    await db.query("INSERT INTO child_profiles (parent_user_id, label, birth_year, directions) VALUES ($1, 'Secret label', 2018, '{}')", [parent.id]);
    const admin = await staff("admin");
    const page = await call("GET", `/ru/admin/users/${parent.id}`, { cookie: admin.session });
    assert.equal(page.status, 200);
    assert.ok(!page.text.includes("Secret label"), "no child labels");
    const views = (await db.query("SELECT actor_user_id FROM audit_events WHERE action = 'user.profile_view' AND target_user_id = $1", [parent.id])).rows;
    assert.deepEqual(views, [{ actor_user_id: admin.id }]);
    assert.ok(looksMissing(await call("GET", "/ru/admin/users/not-a-uuid", { cookie: admin.session })));
  });
});
