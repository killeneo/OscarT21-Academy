// Black-box security tests against a RUNNING server and its dev database.
//   Start the DB and the app (npm run dev, or next start), then:  npm test
//   BASE_URL=http://localhost:3000 (default). The whole file is skipped when the server is unreachable.
// Covers: headers, CSRF/Origin, input limits, mass assignment, account enumeration, sessions, brute-force limits,
// password-reset tokens, authorization (IDOR / privilege escalation), injection payloads, open redirects, request chat.
import assert from "node:assert/strict";
import { hash, randomBytes, randomInt } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";
import pg from "pg";

try {
  process.loadEnvFile(new URL("../.env.local", import.meta.url));
} catch {
  // no env file: rely on the environment
}

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const HOST = new URL(BASE).host;
const DOMAIN = "sectest.invalid";
const PASSWORD = "correct horse battery staple";
// Server-side token lookup key (SHA-256 of a random 256-bit token, not a password hash).
const sha256 = (v) => hash("sha256", v, "buffer");
const uniq = () => `${randomBytes(6).toString("hex")}@${DOMAIN}`;

let up = false;
try {
  up = (await fetch(`${BASE}/ru`, { signal: AbortSignal.timeout(5000) })).status < 500;
} catch {
  up = false;
}

// Mailpit (docker-compose.dev.yml) catches the dev server's mail; e-mail checks run only when it is reachable.
const MAILPIT = process.env.MAILPIT_URL ?? "http://localhost:8025";
let mailpit = false;
try {
  mailpit = (await fetch(`${MAILPIT}/api/v1/info`, { signal: AbortSignal.timeout(2000) })).ok;
} catch {
  mailpit = false;
}

let db;
try {
  db = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000 });
  await db.query("SELECT 1");
} catch {
  db = null;
}

/** JSON POST with a same-origin Origin header, optional cookie. Never follows redirects. */
async function post(path, body, { cookie, origin = BASE, raw, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...(origin ? { Origin: origin } : {}),
      ...(raw === undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const session = setCookie.map((c) => c.split(";")[0]).find((c) => /^(__Host-)?session=[^;]+/.test(c) && !/session=$/.test(c));
  return { status: res.status, json, text, headers: res.headers, setCookie, session };
}

/** A sign-up link for `email`, planted in place of the mailed one (the raw token is only ever in the e-mail). */
async function signupToken(email, ttlSeconds = 3600) {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO signup_requests (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))", [sha256(token), email, ttlSeconds]);
  return token;
}

/** Sign-up step 1: only an address (plus preselected role and consent). */
const startSignup = (email, extra = {}) => post("/api/auth/register", { email, role: "parent", consent: true, lang: "ru", ...extra });

/** Full sign-up through the link (step 2). The account is verified and signed in. */
async function register(email = uniq(), extra = {}) {
  const token = await signupToken(email);
  const r = await post("/api/auth/register/complete", { token, password: PASSWORD, displayName: "Test", role: "parent", consent: true, ...extra });
  return { email, token, ...r };
}

/** An account whose e-mail was never confirmed (only accounts from before e-mail-first sign-up are like this). */
async function unverified(email = uniq(), extra = {}) {
  const r = await register(email, extra);
  await db.query("UPDATE users SET email_verified_at = NULL WHERE email = $1", [email]);
  return r;
}

/** Waits for work the server does after the response (`after()`), e.g. creating the sign-up link. */
async function eventually(check, ms = 5000) {
  const until = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > until) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Tell the suite how the server is configured (TRUSTED_IP_HEADER, as set on the server). Behind a trusted proxy that
// header and X-Forwarded-Host are overwritten by the proxy, so a client cannot spoof them; "none" means the server
// has per-IP limits switched off.
const trustedIp = (process.env.TRUSTED_IP_HEADER ?? "").trim().toLowerCase();
const behindProxy = trustedIp !== "" && trustedIp !== "none";
const resetLimits = () => db?.query("DELETE FROM rate_limits");
const verifyEmail = (email) => db.query("UPDATE users SET email_verified_at = now() WHERE email = $1", [email]);
/** A specialization slug that exists in this database (fixtures differ per DB). */
const categorySlug = async () => (await db.query("SELECT slug FROM specialist_categories ORDER BY slug LIMIT 1")).rows[0]?.slug;

describe("security (black-box)", { skip: !up || !db ? "server or database not reachable" : false }, () => {
  beforeEach(resetLimits); // each test starts with fresh rate-limit counters (10 sign-ups/hour per IP would otherwise trip)
  after(async () => {
    // Profiles survive their user (ON DELETE SET NULL), so test profiles and their uploaded files go first.
    const testProfiles = "SELECT p.id FROM specialist_profiles p JOIN users u ON u.id = p.user_id WHERE u.email LIKE $1";
    const docs = await db.query(`SELECT id FROM verification_documents WHERE specialist_profile_id IN (${testProfiles})`, [`%@${DOMAIN}`]);
    const { rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const dir = process.env.DOCUMENT_STORAGE_DIR?.trim() || fileURLToPath(new URL("../.data/documents/", import.meta.url));
    for (const d of docs.rows) await rm(join(dir, d.id), { force: true });
    await db.query(`DELETE FROM specialist_profiles WHERE id IN (${testProfiles})`, [`%@${DOMAIN}`]);
    await db.query("DELETE FROM specialist_categories WHERE slug LIKE 'sectest\\_%'");
    await db.query("DELETE FROM audit_events WHERE target_user_id IN (SELECT id FROM users WHERE email LIKE $1) OR details ->> 'slug' LIKE 'sectest\\_%'", [`%@${DOMAIN}`]);
    await db.query("DELETE FROM audit_events WHERE details ->> 'organization_id' IN (SELECT o.id::text FROM organizations o JOIN users u ON u.id = o.owner_user_id WHERE u.email LIKE $1)", [`%@${DOMAIN}`]);
    await db.query("DELETE FROM users WHERE email LIKE $1 OR email LIKE 'sectest-%@gmail.com'", [`%@${DOMAIN}`]);
    await db.query("DELETE FROM signup_requests WHERE email LIKE $1 OR email LIKE 'sectest-%@gmail.com'", [`%@${DOMAIN}`]);
    await globalThis.__authPool?.end(); // pool of lib/auth/db.ts, used by the account-linking test
    await resetLimits();
    await db.end();
  });

  describe("transport and headers", () => {
    test("pages carry the hardening headers and do not leak the stack", async () => {
      const res = await fetch(`${BASE}/ru`);
      const h = res.headers;
      assert.match(h.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
      assert.match(h.get("content-security-policy") ?? "", /object-src 'none'/);
      assert.match(h.get("content-security-policy") ?? "", /base-uri 'self'/);
      assert.equal(h.get("x-frame-options"), "DENY");
      assert.equal(h.get("x-content-type-options"), "nosniff");
      assert.match(h.get("strict-transport-security") ?? "", /max-age=\d{7,}/);
      assert.ok(h.get("referrer-policy"));
      assert.equal(h.get("x-powered-by"), null);
      assert.equal(h.get("permissions-policy")?.includes("camera=()"), true);
    });

    test("CSP does not allow arbitrary script hosts or eval in the policy's script-src (prod)", async () => {
      const csp = (await fetch(`${BASE}/ru`)).headers.get("content-security-policy") ?? "";
      const script = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("script-src")) ?? "";
      assert.doesNotMatch(script, /\*|https?:\/\//);
    });

    test("no third-party script on any sign-in page, the Telegram page included (R-03)", async () => {
      for (const p of ["/ru/login", "/ru/register", "/ru/telegram?mode=login", "/ru/telegram?mode=register"]) {
        const res = await fetch(BASE + p);
        const html = await res.text();
        assert.equal(res.status, 200, p);
        assert.ok(!/telegram\.org/.test(res.headers.get("content-security-policy") ?? ""), `${p} CSP must not allow telegram.org`);
        assert.ok(!html.includes("telegram-widget.js"), `${p} must not load the Telegram widget`);
        assert.match(res.headers.get("cross-origin-opener-policy") ?? "", /^same-origin$/);
        assert.ok(!/type="password"/.test(html) || !p.includes("telegram"), "the Telegram page has no password field");
      }
    });

    test("API responses are never cached", async () => {
      const r = await post("/api/auth/login", { email: "nobody@x.invalid", password: "x" });
      assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    });

    test("unsupported methods are rejected", async () => {
      for (const method of ["GET", "PUT", "DELETE"]) {
        const res = await fetch(`${BASE}/api/auth/login`, { method });
        assert.equal(res.status, 405, method);
      }
    });
  });

  describe("CSRF / origin checks", () => {
    const routes = ["/api/auth/login", "/api/auth/register", "/api/auth/register/complete", "/api/auth/register/peek", "/api/auth/logout", "/api/auth/password/forgot", "/api/auth/password/reset", "/api/auth/verify/confirm", "/api/auth/verify/request", "/api/auth/password/change", "/api/profile/onboarding", "/api/profile/account", "/api/auth/telegram"];
    for (const route of routes) {
      test(`${route}: no Origin or a foreign Origin is refused`, async () => {
        const none = await post(route, { email: "a@b.co", password: "x" }, { origin: null });
        assert.equal(none.status, 403);
        const evil = await post(route, { email: "a@b.co", password: "x" }, { origin: "https://evil.example" });
        assert.equal(evil.status, 403);
        const lookalike = await post(route, { email: "a@b.co", password: "x" }, { origin: `https://${HOST}.evil.example` });
        assert.equal(lookalike.status, 403);
      });
    }

    test("a foreign Origin cannot be legitimised with a matching X-Forwarded-Host", { skip: behindProxy && "the proxy overwrites X-Forwarded-Host on this server" }, async () => {
      const res = await post("/api/auth/login", { email: uniq(), password: "x".repeat(12) }, { origin: "http://evil.example", headers: { "X-Forwarded-Host": "evil.example" } });
      assert.equal(res.status, 403);
    });

    test("a cross-site form post (text/plain) cannot log a victim in or out", async () => {
      const r = await post("/api/auth/logout", null, { raw: "{}", headers: { "Content-Type": "text/plain" }, origin: "https://evil.example" });
      assert.equal(r.status, 403);
    });
  });

  describe("input handling", () => {
    test("non-JSON content types and non-object bodies are rejected", async () => {
      assert.equal((await post("/api/auth/login", null, { raw: "email=a&password=b", headers: { "Content-Type": "application/x-www-form-urlencoded" } })).status, 400);
      assert.equal((await post("/api/auth/login", null, { raw: "[1,2]", headers: { "Content-Type": "application/json" } })).status, 400);
      assert.equal((await post("/api/auth/login", null, { raw: "{not json", headers: { "Content-Type": "application/json" } })).status, 400);
      assert.equal((await post("/api/auth/login", null, { raw: "null", headers: { "Content-Type": "application/json" } })).status, 400);
    });

    test("oversize bodies are rejected without a server error", async () => {
      const r = await post("/api/auth/login", { email: "a@b.co", password: "x".repeat(200_000) });
      assert.equal(r.status, 400);
    });

    test("an oversize chunked body (no Content-Length) is refused without buffering it all", async () => {
      const chunk = new TextEncoder().encode(" ".repeat(16 * 1024));
      const limit = 4 * 1024 * 1024;
      let sent = 0;
      const body = new ReadableStream({
        pull(controller) {
          if (sent >= limit) return controller.close();
          sent += chunk.byteLength;
          controller.enqueue(chunk);
        },
      });
      const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/json" }, body, duplex: "half" }).catch(() => null);
      if (res) assert.equal(res.status, 400);
      assert.ok(sent < limit, `server read ${sent} bytes before refusing`);
    });

    test("NUL and control characters are bad input, never a server error", async () => {
      assert.equal((await post("/api/auth/login", { email: "a\u0000b@example.com", password: "x".repeat(12) })).status, 400);
      assert.equal((await register(uniq(), { displayName: "a\u0000b" })).status, 400);
      assert.equal((await startSignup("a\u0000b@example.com")).status, 400);
      assert.equal((await fetch(`${BASE}/ru/specialists?q=${encodeURIComponent("a\u0000b")}`)).status, 200);
    });

    test("wrong types never cause a 500", async () => {
      for (const body of [{ email: 1, password: 2 }, { email: {}, password: [] }, { email: "a@b.co", password: null }, { email: ["a@b.co"], password: "x" }, {}]) {
        const r = await post("/api/auth/login", body);
        assert.ok(r.status === 400, JSON.stringify(body) + " -> " + r.status);
      }
    });

    test("SQL-injection and XSS payloads are treated as plain data", async () => {
      await resetLimits();
      const payloads = ["' OR '1'='1", "admin'--", "a@b.co'; DROP TABLE users;--", "\" OR \"\"=\"", "<script>alert(1)</script>@x.co", "a@b.co\r\nBcc: victim@x.co"];
      for (const email of payloads) {
        const r = await post("/api/auth/login", { email, password: "' OR '1'='1" });
        assert.ok([400, 401].includes(r.status), `${email} -> ${r.status}`);
        assert.equal(r.setCookie.length, 0);
      }
      const { rows } = await db.query("SELECT to_regclass('public.users') AS t");
      assert.ok(rows[0].t, "users table must still exist");
    });

    test("a hostile display name is stored as text and returned as JSON, not interpreted", async () => {
      const name = `<img src=x onerror=alert(1)>`;
      const r = await register(uniq(), { displayName: name });
      assert.equal(r.status, 201);
      const me = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } });
      assert.match(me.headers.get("content-type") ?? "", /application\/json/);
      assert.equal((await me.json()).user.displayName, name);
      const page = await (await fetch(`${BASE}/ru/account`, { headers: { Cookie: r.session } })).text();
      assert.ok(!page.includes(name), "display name must be HTML-escaped in rendered pages");
    });

    test("reflected parameters on public pages are escaped", async () => {
      const xss = `"><script>alert(1)</script>`;
      for (const path of [`/ru/login?error=${encodeURIComponent(xss)}&next=${encodeURIComponent(xss)}`, `/ru/reset-password?token=${encodeURIComponent(xss)}`, `/ru/verify-email?token=${encodeURIComponent(xss)}`]) {
        const html = await (await fetch(BASE + path)).text();
        assert.ok(!html.includes("<script>alert(1)</script>"), path);
      }
    });

    test("unknown locales and traversal paths do not resolve", async () => {
      for (const p of ["/xx", "/..%2f..%2fetc/passwd", "/ru/%2e%2e/%2e%2e/.env", "/.env", "/.env.local", "/ru/.git/config"]) {
        const res = await fetch(BASE + p, { redirect: "manual" });
        assert.ok([301, 302, 307, 308, 400, 404].includes(res.status), `${p} -> ${res.status}`);
        const body = res.status === 404 || res.status >= 300 ? "" : await res.text();
        assert.ok(!/DATABASE_URL|CLIENT_SECRET|BOT_TOKEN/.test(body), p);
      }
    });
  });

  describe("registration", () => {
    test("privileged roles and mass-assignment fields cannot be set", async () => {
      for (const role of ["admin", "moderator", "ADMIN", "parent' OR 1=1", 1, null, {}]) {
        const r = await register(uniq(), { role });
        assert.equal(r.status, 400, `role=${JSON.stringify(role)}`);
      }
      const r = await register(uniq(), { isAdmin: true, status: "active", email_verified_at: "2020-01-01", id: "00000000-0000-0000-0000-000000000000", verification_status: "verified" });
      assert.equal(r.status, 201);
      const { rows } = await db.query("SELECT role, email_verified_at, status FROM users WHERE email = $1", [r.email]);
      assert.equal(rows[0].role, "parent");
      assert.ok(rows[0].email_verified_at > new Date(Date.now() - 3600_000), "verified by using the link, not by the request field");
      assert.equal((await startSignup(uniq(), { role: "admin" })).status, 400, "step 1 refuses privileged roles too");
    });

    test("step 1 creates no account and no session; the account appears only when the link is used", async () => {
      const email = uniq();
      const start = await startSignup(email, { password: PASSWORD, displayName: "Early" });
      assert.equal(start.status, 202);
      assert.deepEqual(start.setCookie, [], "no cookies at step 1");
      assert.equal((await db.query("SELECT 1 FROM users WHERE email = $1", [email])).rowCount, 0);
      assert.ok(await eventually(async () => (await db.query("SELECT 1 FROM signup_requests WHERE email = $1 AND used_at IS NULL", [email])).rowCount === 1), "a link is issued");
      const columns = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'signup_requests'")).rows.map((r) => r.column_name);
      assert.ok(!columns.some((c) => /password|role|name/.test(c)), "step 1 stores nothing the address owner did not choose");
      assert.equal((await startSignup(uniq(), { consent: false })).status, 400);
    });

    test("the sign-up link is single use, expires, and is the only source of the e-mail", async () => {
      const email = uniq();
      const token = await signupToken(email);
      // The page learns the address from the link (token sent in a POST body), without using the link up.
      const peek = await post("/api/auth/register/peek", { token });
      assert.equal(peek.status, 200, peek.text);
      assert.equal(peek.json.email, email);
      assert.equal((await post("/api/auth/register/peek", { token: "nope" })).json?.error?.code, "invalid_token");
      assert.equal((await fetch(`${BASE}/api/auth/register/peek`, { method: "GET" })).status, 405);
      const done = await post("/api/auth/register/complete", { token, password: PASSWORD, role: "specialist", consent: true, email: `other-${email}` });
      assert.equal(done.status, 201, done.text);
      assert.equal(done.json.user.email, email);
      assert.ok(done.session, "signed in after completing");
      assert.equal((await db.query("SELECT 1 FROM users WHERE email = $1", [`other-${email}`])).rowCount, 0);
      const { rows } = await db.query("SELECT role, email_verified_at, privacy_consent_version FROM users WHERE email = $1", [email]);
      assert.equal(rows[0].role, "specialist", "the role is chosen at step 2");
      assert.ok(rows[0].email_verified_at && rows[0].privacy_consent_version);
      const again = await post("/api/auth/register/complete", { token, password: PASSWORD, consent: true });
      assert.equal(again.status, 400);
      assert.equal(again.json?.error?.code, "invalid_token");
      const expired = await signupToken(uniq(), -60);
      assert.equal((await post("/api/auth/register/complete", { token: expired, password: PASSWORD, consent: true })).status, 400);
      assert.equal((await post("/api/auth/register/complete", { token: "nope", password: PASSWORD, consent: true })).status, 400);
      const noConsent = await signupToken(uniq());
      assert.equal((await post("/api/auth/register/complete", { token: noConsent, password: PASSWORD, consent: false })).json?.error?.code, "consent_required");
      assert.equal((await fetch(`${BASE}/api/auth/register/complete?token=${noConsent}`)).status, 405);
    });

    test("using one link closes the others; a link for an address that got an account meanwhile says so", async () => {
      const email = uniq();
      const first = await signupToken(email);
      const second = await signupToken(email);
      assert.equal((await post("/api/auth/register/complete", { token: first, password: PASSWORD, consent: true })).status, 201);
      assert.equal((await post("/api/auth/register/complete", { token: second, password: PASSWORD, consent: true })).status, 400);
      const other = uniq();
      const link = await signupToken(other);
      await db.query("INSERT INTO users (email, display_name) VALUES ($1, 'Existing')", [other]);
      const clash = await post("/api/auth/register/complete", { token: link, password: PASSWORD, consent: true });
      assert.equal(clash.status, 409);
      assert.equal(clash.json?.error?.code, "account_exists");
      assert.equal(clash.session, undefined);
    });

    test("consent is mandatory and weak passwords are refused", async () => {
      assert.equal((await register(uniq(), { consent: false })).status, 400);
      assert.equal((await register(uniq(), { consent: "true" })).status, 400);
      assert.equal((await register(uniq(), { password: "short" })).status, 400);
      assert.equal((await register(uniq(), { password: "x".repeat(129) })).status, 400);
      const email = uniq();
      assert.equal((await register(email, { password: email })).status, 400);
    });

    test("the session cookie is HttpOnly, SameSite and unguessable; the password is stored hashed", async () => {
      const a = await register();
      const b = await register();
      const raw = a.setCookie.find((c) => c.startsWith("session=") || c.startsWith("__Host-session="));
      assert.match(raw, /HttpOnly/i);
      assert.match(raw, /SameSite=Lax/i);
      assert.match(raw, /Path=\//i);
      const tokenA = a.session.split("=")[1];
      assert.ok(tokenA.length >= 40);
      assert.notEqual(tokenA, b.session.split("=")[1]);
      assert.ok(!a.text.includes(PASSWORD));
      const { rows } = await db.query("SELECT password_hash FROM users WHERE email = $1", [a.email]);
      assert.match(rows[0].password_hash, /^scrypt\$/);
      assert.ok(!rows[0].password_hash.includes(PASSWORD));
      const stored = await db.query("SELECT 1 FROM sessions WHERE token_hash = $1", [sha256(tokenA)]);
      assert.equal(stored.rowCount, 1, "sessions are stored by hash");
      const plain = await db.query("SELECT 1 FROM sessions WHERE token_hash = $1", [Buffer.from(tokenA)]);
      assert.equal(plain.rowCount, 0, "the raw token must not be stored");
    });
  });

  describe("password blocklist", () => {
    test("common passwords and the e-mail's own name are refused at sign-up", async () => {
      for (const password of ["1234567890", "Qwertyuiop", "password123"]) {
        const r = await register(uniq(), { password });
        assert.equal(r.status, 400, password);
        assert.equal(r.json?.error?.code, "common_password", password);
        assert.equal(r.session, undefined);
      }
      const email = uniq();
      const own = await register(email, { password: email.split("@")[0] });
      assert.equal(own.json?.error?.code, "common_password");
    });
  });

  describe("account enumeration and timing", () => {
    test("sign-up answers identically for a taken and a new address (body, status, cookies) and changes nothing", async () => {
      const taken = await register();
      const fresh = uniq();
      const a = await startSignup(fresh);
      const b = await startSignup(taken.email, { role: "organization" });
      assert.equal(a.status, 202);
      assert.equal(b.status, a.status);
      assert.equal(b.text, a.text);
      assert.deepEqual(b.setCookie, a.setCookie);
      assert.deepEqual(a.setCookie, []);
      assert.ok(await eventually(async () => (await db.query("SELECT 1 FROM signup_requests WHERE email = $1", [fresh])).rowCount === 1));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const open = await db.query("SELECT 1 FROM signup_requests WHERE email = $1 AND used_at IS NULL", [taken.email]);
      assert.equal(open.rowCount, 0, "no link is issued for an address that has an account");
      const owner = await db.query("SELECT display_name, role FROM users WHERE email = $1", [taken.email]);
      assert.deepEqual(owner.rows[0], { display_name: "Test", role: "parent" }, "the existing account must not be modified");
    });

    test("login: unknown e-mail and wrong password are indistinguishable", async () => {
      await resetLimits();
      const known = await register();
      const a = await post("/api/auth/login", { email: known.email, password: "wrong wrong wrong" });
      const b = await post("/api/auth/login", { email: uniq(), password: "wrong wrong wrong" });
      assert.equal(a.status, 401);
      assert.equal(b.status, 401);
      assert.equal(a.text, b.text);
      assert.equal(a.setCookie.length + b.setCookie.length, 0);
    });

    test("password reset answers the same for existing and unknown addresses", async () => {
      await resetLimits();
      const known = await register();
      const a = await post("/api/auth/password/forgot", { email: known.email });
      const b = await post("/api/auth/password/forgot", { email: uniq() });
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.equal(a.text, b.text);
    });

    test("login timing does not reveal whether an account exists (median of 5)", async () => {
      await resetLimits();
      const known = await register();
      const time = async (email) => {
        const t = [];
        for (let i = 0; i < 5; i++) {
          const s = performance.now();
          await post("/api/auth/login", { email, password: "wrong wrong wrong" }, { headers: { "X-Forwarded-For": `10.9.${i}.${Math.floor(Math.random() * 250)}` } });
          t.push(performance.now() - s);
        }
        return t.sort((x, y) => x - y)[2];
      };
      const withAccount = await time(known.email);
      await resetLimits();
      const without = await time(uniq());
      assert.ok(Math.abs(withAccount - without) < Math.max(withAccount, without) * 0.5, `known=${withAccount.toFixed(0)}ms unknown=${without.toFixed(0)}ms`);
    });
  });

  describe("sessions", () => {
    test("no cookie, garbage and forged cookies are unauthenticated", async () => {
      assert.equal((await fetch(`${BASE}/api/auth/me`)).status, 401);
      for (const c of ["session=", "session=abc", `session=${"A".repeat(500)}`, "session=' OR 1=1--", `session=${randomBytes(32).toString("base64url")}`, "session=../../etc/passwd"]) {
        assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: c } })).status, 401, c);
      }
    });

    test("logout kills the server-side session (a stolen cookie stops working)", async () => {
      const r = await register();
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 200);
      assert.equal((await post("/api/auth/logout", {}, { cookie: r.session })).status, 200);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 401);
    });

    test("logging out everywhere kills every session of the account, and only that account", async () => {
      await resetLimits();
      const r = await register();
      const second = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      const stranger = await register();
      assert.equal((await post("/api/auth/logout-all", {}, { cookie: second.session })).status, 200);
      for (const c of [r.session, second.session]) {
        assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: c } })).status, 401);
      }
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: stranger.session } })).status, 200);
      assert.equal((await post("/api/auth/logout-all", {})).status, 401, "needs a session");
      assert.equal((await post("/api/auth/logout-all", {}, { cookie: stranger.session, origin: "https://evil.example" })).status, 403);
    });

    test("an idle session expires before its absolute lifetime; use keeps it alive", async () => {
      await resetLimits();
      const r = await register();
      const tokenHash = sha256(r.session.split("=")[1]);
      await db.query("UPDATE sessions SET last_seen_at = now() - interval '20 minutes' WHERE token_hash = $1", [tokenHash]);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 200);
      const touched = await db.query("SELECT last_seen_at > now() - interval '1 minute' AS fresh FROM sessions WHERE token_hash = $1", [tokenHash]);
      assert.equal(touched.rows[0].fresh, true, "use refreshes last_seen_at");
      await db.query("UPDATE sessions SET last_seen_at = now() - interval '8 days' WHERE token_hash = $1", [tokenHash]);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 401);
    });

    test("every login issues a fresh token (no session fixation)", async () => {
      await resetLimits();
      const r = await register();
      const l1 = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      const l2 = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      assert.equal(l1.status, 200);
      assert.notEqual(l1.session, l2.session);
      assert.notEqual(l1.session, r.session);
      const fixated = await post("/api/auth/login", { email: r.email, password: PASSWORD }, { cookie: "session=attacker-chosen-value" });
      assert.notEqual(fixated.session, "session=attacker-chosen-value");
    });

    test("a suspended account cannot log in or use an existing session", async () => {
      await resetLimits();
      const r = await register();
      await db.query("UPDATE users SET status = 'suspended' WHERE email = $1", [r.email]);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 401);
      const l = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      assert.ok([401, 403].includes(l.status));
      assert.equal(l.session, undefined);
    });
  });

  describe("brute-force protection", () => {
    test("repeated wrong passwords for one account are throttled, even when the IP header changes", async () => {
      await resetLimits();
      const r = await register();
      const codes = [];
      for (let i = 0; i < 12; i++) {
        const l = await post("/api/auth/login", { email: r.email, password: `wrong-${i}-password` }, { headers: { "X-Forwarded-For": `203.0.113.${i + 1}` } });
        codes.push(l.status);
      }
      assert.ok(codes.includes(429), `statuses: ${codes.join(",")}`);
      const good = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      assert.equal(good.status, 429, "the account stays locked for the window even with the right password");
    });

    test("a browser that signed in before is not locked out by guesses from elsewhere (device cookie)", async () => {
      await resetLimits();
      const r = await register();
      const device = r.setCookie.map((c) => c.split(";")[0]).find((c) => /^(__Host-)?device=.+/.test(c));
      assert.ok(device, "sign-up issues a device cookie");
      for (let i = 0; i < 10; i++) await post("/api/auth/login", { email: r.email, password: `wrong-${i}-password` });
      assert.equal((await post("/api/auth/login", { email: r.email, password: PASSWORD })).status, 429, "unknown browsers are locked out");
      const owner = await post("/api/auth/login", { email: r.email, password: PASSWORD }, { cookie: device });
      assert.equal(owner.status, 200, "the owner's browser keeps its own budget");
      // A device cookie belongs to one account: it gives no extra budget against another one.
      const other = await register();
      for (let i = 0; i < 10; i++) await post("/api/auth/login", { email: other.email, password: `wrong-${i}-password` });
      assert.equal((await post("/api/auth/login", { email: other.email, password: PASSWORD }, { cookie: device })).status, 429);
    });

    test("spoofed client-IP headers do not give a fresh per-IP budget", { skip: trustedIp === "none" && "per-IP limits are off on this server" }, async () => {
      await resetLimits();
      const codes = [];
      for (let i = 0; i < 14; i++) {
        const ip = `198.51.100.${i + 1}`;
        const spoofed = Object.fromEntries(["x-real-ip", "x-forwarded-for", "x-vercel-forwarded-for"].filter((h) => h !== trustedIp).map((h) => [h, ip]));
        codes.push((await post("/api/auth/password/forgot", { email: uniq() }, { headers: spoofed })).status);
      }
      assert.ok(codes.includes(429), codes.join(","));
    });

    test("registration and password-reset requests are rate limited per client", { skip: trustedIp === "none" && "per-IP limits are off on this server" }, async () => {
      await resetLimits();
      const codes = [];
      for (let i = 0; i < 14; i++) codes.push((await post("/api/auth/password/forgot", { email: uniq() })).status);
      assert.ok(codes.includes(429), codes.join(","));
      const signups = [];
      for (let i = 0; i < 12; i++) signups.push((await startSignup(uniq())).status);
      assert.ok(signups.includes(429), signups.join(","));
    });
  });

  describe("password reset and e-mail tokens", () => {
    async function issue(userId, purpose, { ttl = 3600, token = randomBytes(32).toString("base64url") } = {}) {
      await db.query("INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(secs => $4))", [userId, purpose, sha256(token), ttl]);
      return token;
    }
    const idOf = async (email) => (await db.query("SELECT id FROM users WHERE email = $1", [email])).rows[0].id;

    test("a reset token works once, revokes all sessions and is useless afterwards", async () => {
      await resetLimits();
      const r = await register();
      const token = await issue(await idOf(r.email), "reset_password");
      const NEW = "a brand new long passphrase";
      const ok = await post("/api/auth/password/reset", { token, password: NEW });
      assert.equal(ok.status, 200);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).status, 401, "old sessions must be revoked");
      assert.equal((await post("/api/auth/password/reset", { token, password: "another long passphrase!" })).status, 400, "token is single-use");
      assert.equal((await post("/api/auth/login", { email: r.email, password: PASSWORD })).status, 401);
      assert.equal((await post("/api/auth/login", { email: r.email, password: NEW })).status, 200);
    });

    test("expired, wrong-purpose, malformed and unknown tokens are refused", async () => {
      await resetLimits();
      const r = await register();
      const id = await idOf(r.email);
      const expired = await issue(id, "reset_password", { ttl: -60 });
      const wrongPurpose = await issue(id, "verify_email");
      for (const token of [expired, wrongPurpose, "", "x", "A".repeat(500), randomBytes(32).toString("base64url"), "' OR 1=1--"]) {
        const res = await post("/api/auth/password/reset", { token, password: "a brand new long passphrase" });
        assert.equal(res.status, 400, `token=${token.slice(0, 12)}`);
      }
      assert.equal((await post("/api/auth/login", { email: r.email, password: PASSWORD })).status, 200, "password must be unchanged");
    });

    test("a weak new password does not burn the token", async () => {
      await resetLimits();
      const r = await register();
      const token = await issue(await idOf(r.email), "reset_password");
      assert.equal((await post("/api/auth/password/reset", { token, password: "short" })).status, 400);
      assert.equal((await post("/api/auth/password/reset", { token, password: "a perfectly fine passphrase" })).status, 200);
    });

    test("a new reset request does not cancel an earlier link; a successful reset cancels all of them", async () => {
      await resetLimits();
      const r = await register();
      const id = await idOf(r.email);
      const first = await issue(id, "reset_password");
      const second = await issue(id, "reset_password");
      assert.equal((await post("/api/auth/password/forgot", { email: r.email })).status, 200);
      assert.equal((await db.query("SELECT 1 FROM email_tokens WHERE token_hash = $1 AND used_at IS NULL", [sha256(first)])).rowCount, 1, "first link still usable");
      assert.equal((await post("/api/auth/password/reset", { token: first, password: "a brand new passphrase" })).status, 200);
      assert.equal((await post("/api/auth/password/reset", { token: second, password: "another new passphrase" })).status, 400, "other links die with the reset");
      assert.equal((await db.query("SELECT 1 FROM email_tokens WHERE user_id = $1 AND purpose = 'reset_password' AND used_at IS NULL", [id])).rowCount, 0);
    });

    test("the reset e-mail is still issued after the response is sent", async () => {
      await resetLimits();
      const r = await register();
      const id = await idOf(r.email);
      assert.equal((await post("/api/auth/password/forgot", { email: r.email })).status, 200);
      let issued = 0;
      for (let i = 0; i < 20 && issued === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        issued = (await db.query("SELECT 1 FROM email_tokens WHERE user_id = $1 AND purpose = 'reset_password' AND used_at IS NULL", [id])).rowCount;
      }
      assert.equal(issued, 1);
    });

    test("tokens are stored only as hashes", async () => {
      const r = await register();
      const token = await issue(await idOf(r.email), "verify_email");
      const { rowCount } = await db.query("SELECT 1 FROM email_tokens WHERE token_hash = $1", [Buffer.from(token)]);
      assert.equal(rowCount, 0);
    });

    test("e-mail confirmation needs a POST, a valid token and the account's own session (no pre-hijacking)", async () => {
      await resetLimits();
      const r = await unverified();
      const stranger = await register();
      const token = await issue(await idOf(r.email), "verify_email");
      const isVerified = async () => (await db.query("SELECT email_verified_at FROM users WHERE email = $1", [r.email])).rows[0].email_verified_at !== null;
      const get = await fetch(`${BASE}/api/auth/verify/confirm?token=${token}`);
      assert.equal(get.status, 405);
      const anonymous = await post("/api/auth/verify/confirm", { token });
      assert.equal(anonymous.status, 401, "the address owner clicking a link for someone else's account confirms nothing");
      assert.equal(await isVerified(), false);
      assert.equal((await post("/api/auth/verify/confirm", { token }, { cookie: stranger.session })).status, 400, "another account's session");
      assert.equal(await isVerified(), false);
      assert.equal((await post("/api/auth/verify/confirm", { token: "nope" }, { cookie: r.session })).status, 400);
      assert.equal((await post("/api/auth/verify/confirm", { token }, { cookie: r.session })).status, 200, "the token was left unused by the refusals");
      assert.equal(await isVerified(), true);
      assert.equal((await post("/api/auth/verify/confirm", { token }, { cookie: r.session })).status, 400, "single use");
    });
  });

  describe("account linking", () => {
    test("Google linking to an existing account ends its sessions and devices; a never-verified one also loses its password", async () => {
      const { findOrCreateOAuthUser } = await import("../lib/auth/users.ts");
      const gmail = () => `sectest-${randomBytes(5).toString("hex")}@gmail.com`; // never mailed: linking sends nothing
      const sub = () => `sectest-${randomBytes(8).toString("hex")}`;
      const state = async (email) =>
        (await db.query(
          `SELECT u.password_hash IS NOT NULL AS has_pw, u.email_verified_at IS NOT NULL AS verified,
                  (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS sessions,
                  (SELECT count(*)::int FROM trusted_devices d WHERE d.user_id = u.id) AS devices
             FROM users u WHERE u.email = $1`,
          [email],
        )).rows[0];

      const owner = await register(gmail());
      assert.deepEqual(await state(owner.email), { has_pw: true, verified: true, sessions: 1, devices: 1 });
      const linked = await findOrCreateOAuthUser("google", sub(), { email: owner.email, emailVerified: true, displayName: "G" }, "parent", null);
      assert.equal(linked.ok, true);
      assert.equal(linked.linkedToPassword, true, "the owner is to be notified");
      assert.deepEqual(await state(owner.email), { has_pw: true, verified: true, sessions: 0, devices: 0 });
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: owner.session } })).status, 401);

      const legacy = await unverified(gmail());
      const claimed = await findOrCreateOAuthUser("google", sub(), { email: legacy.email, emailVerified: true, displayName: "G" }, "parent", null);
      assert.equal(claimed.ok, true);
      assert.equal(claimed.linkedToPassword, undefined);
      assert.deepEqual(await state(legacy.email), { has_pw: false, verified: true, sessions: 0, devices: 0 }, "pre-registered password and sessions are gone");

      const corp = await register();
      const refused = await findOrCreateOAuthUser("google", sub(), { email: corp.email, emailVerified: true, displayName: "G" }, "parent", null);
      assert.deepEqual(refused, { ok: false, reason: "link_requires_password" }, "non-Google domains are never linked by e-mail");
    });
  });

  describe("authorization (IDOR / privilege escalation)", () => {
    test("profile endpoints require a session", async () => {
      assert.equal((await post("/api/profile/onboarding", { city: "tashkent" })).status, 401);
      assert.equal((await post("/api/auth/verify/request", {})).status, 401);
    });

    test("the role always comes from the session: a parent cannot save a specialist or organization profile", async () => {
      const r = await register();
      const specialist = { role: "specialist", displayName: "Fake", category: "speech-therapist", headline: "x", city: "tashkent", formats: ["online"], experienceYears: 5, submit: true };
      await post("/api/profile/onboarding", specialist, { cookie: r.session });
      const { rows } = await db.query("SELECT role FROM users WHERE email = $1", [r.email]);
      assert.equal(rows[0].role, "parent");
      const sp = await db.query("SELECT 1 FROM specialist_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [r.email]);
      assert.equal(sp.rowCount, 0, "no specialist profile may be created for a parent");
      const org = await db.query("SELECT 1 FROM organizations WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [r.email]);
      assert.equal(org.rowCount, 0);
    });

    test("a specialist cannot verify or publish themselves or touch other people's profiles", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      const other = await register(uniq(), { role: "specialist" });
      const base = { displayName: "Spec", category: "speech-therapist", headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, submit: true };
      const sneaky = { ...base, verification_status: "verified", verificationStatus: "verified", is_published: true, isPublished: true, user_id: "x", userId: "x", role: "admin" };
      const res = await post("/api/profile/onboarding", sneaky, { cookie: spec.session });
      assert.ok([200, 400].includes(res.status), String(res.status));
      const { rows } = await db.query("SELECT verification_status, is_published, user_id FROM specialist_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [spec.email]);
      if (rows[0]) {
        assert.notEqual(rows[0].verification_status, "verified");
        assert.equal(rows[0].is_published, false);
      }
      const otherId = (await db.query("SELECT id FROM users WHERE email = $1", [other.email])).rows[0].id;
      const otherRows = await db.query("SELECT 1 FROM specialist_profiles WHERE user_id = $1", [otherId]);
      assert.equal(otherRows.rowCount, 0, "another account's profile must be untouched");
      const role = await db.query("SELECT role FROM users WHERE email = $1", [spec.email]);
      assert.equal(role.rows[0].role, "specialist");
    });

    test("a reviewed profile keeps name, specialization, experience and status; rejected or blocked cannot be edited", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: "Spec", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, submit: true };
      const first = await post("/api/profile/onboarding", p, { cookie: spec.session });
      assert.equal(first.status, 200, first.text);
      const owner = "(SELECT id FROM users WHERE email = $1)";
      await db.query(`UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = ${owner}`, [spec.email]);
      const edit = { ...p, displayName: "Renamed", experienceYears: 40, headline: "Changed after verification", bio: "Line one\n\n\n\nLine two", priceFrom: 120000, submit: false };
      const again = await post("/api/profile/onboarding", edit, { cookie: spec.session });
      assert.equal(again.status, 200, again.text);
      const { rows } = await db.query(`SELECT display_name, experience_years, headline, bio, price_from, verification_status, is_published FROM specialist_profiles WHERE user_id = ${owner}`, [spec.email]);
      assert.deepEqual(rows[0], {
        display_name: "Spec", experience_years: 3, headline: "Changed after verification", bio: "Line one\n\nLine two",
        price_from: 120000, verification_status: "confirmed", is_published: true,
      });
      for (const status of ["rejected", "blocked"]) {
        await db.query(`UPDATE specialist_profiles SET verification_status = $2, is_published = false WHERE user_id = ${owner}`, [spec.email, status]);
        const refused = await post("/api/profile/onboarding", { ...edit, headline: "x" }, { cookie: spec.session });
        assert.equal(refused.status, 409, status);
      }
    });

    test("an unconfirmed e-mail can save a draft but not send it for review or create an organization", async () => {
      const spec = await unverified(uniq(), { role: "specialist" });
      const p = { displayName: "Spec", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", { ...p, submit: false }, { cookie: spec.session })).status, 200, "draft");
      // The questionnaire route only ever saves a draft, whatever the body says.
      assert.equal((await post("/api/profile/onboarding", { ...p, submit: true }, { cookie: spec.session })).status, 200);
      const refused = await post("/api/verification/submit", {}, { cookie: spec.session });
      assert.equal(refused.status, 403);
      assert.equal(refused.json?.error?.code, "email_unverified");
      const status = await db.query("SELECT verification_status FROM specialist_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [spec.email]);
      assert.equal(status.rows[0].verification_status, "draft");
      await verifyEmail(spec.email);
      const after = await post("/api/verification/submit", {}, { cookie: spec.session });
      assert.equal(after.json?.error?.code, "verification_incomplete", "after confirmation the pre-check runs (no documents yet)");

      const org = await unverified(uniq(), { role: "organization" });
      const o = { name: "Test School", orgType: "school", city: "tashkent" };
      assert.equal((await post("/api/profile/onboarding", o, { cookie: org.session })).status, 403);
      assert.equal((await db.query("SELECT 1 FROM organizations WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [org.email])).rowCount, 0);
      await verifyEmail(org.email);
      assert.equal((await post("/api/profile/onboarding", o, { cookie: org.session })).status, 200);

      const parent = await register();
      assert.equal((await post("/api/profile/onboarding", { city: "tashkent" }, { cookie: parent.session })).status, 200, "parents are not gated");
    });

    test("questionnaire: new fields saved, roles and conditions go through the same rules", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      const owner = "(SELECT id FROM users WHERE email = $1)";
      const p = {
        firstName: "Aziz", lastName: "Testov", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"],
        experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, birthYear: 1990, showBirthYear: true,
        contactPhone: "+998 90 123 45 67", contactTelegram: "@aziz_test", contactEmail: "a@example.test", skills: "ABA", interests: "Inclusion",
        gender: "female",
      };
      const saved = await post("/api/profile/onboarding", p, { cookie: spec.session });
      assert.equal(saved.status, 200, saved.text);
      const { rows } = await db.query(`SELECT display_name, last_name, contact_phone, contact_telegram, gender FROM specialist_profiles WHERE user_id = ${owner}`, [spec.email]);
      assert.deepEqual(rows[0], { display_name: "Aziz Testov", last_name: "Testov", contact_phone: "+998901234567", contact_telegram: "aziz_test", gender: "female" });
      const badGender = await post("/api/profile/onboarding", { ...p, gender: "x" }, { cookie: spec.session });
      assert.deepEqual([badGender.status, badGender.json?.error?.field], [400, "gender"], "the refused field is named");
      const noGender = { ...p };
      delete noGender.gender;
      assert.equal((await post("/api/profile/onboarding", noGender, { cookie: spec.session })).status, 200, "an older client may leave it out");
      assert.equal((await db.query(`SELECT gender FROM specialist_profiles WHERE user_id = ${owner}`, [spec.email])).rows[0].gender, "female", "and keeps the stored value");
      const id = (await db.query(`SELECT id FROM specialist_profiles WHERE user_id = ${owner}`, [spec.email])).rows[0].id;
      await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE id = $1", [id]);
      const viewer = (await register()).session;
      const page = async () => (await fetch(`${BASE}/ru/specialists/${id}`, { headers: { Cookie: viewer } })).text();
      assert.equal((await page()).includes("aziz_test"), false, "contacts are hidden unless switched on");
      assert.equal((await post("/api/profile/onboarding", { ...p, showContactTelegram: true }, { cookie: spec.session })).status, 200);
      const shown = await page();
      assert.ok(shown.includes("aziz_test"), "the Telegram switched on is shown");
      assert.equal(shown.includes("998901234567"), false, "the phone stays hidden");
      await db.query("UPDATE specialist_profiles SET verification_status = 'draft', is_published = false WHERE id = $1", [id]);
      assert.equal((await post("/api/profile/onboarding", { ...p, contactTelegram: "javascript:alert(1)" }, { cookie: spec.session })).status, 400);

      // Roles: empty refused; staff kinds are not roles; a valid change is saved with the profile.
      assert.equal((await post("/api/profile/onboarding", { ...p, roles: [] }, { cookie: spec.session })).json?.error?.code, "roles_required");
      assert.equal((await post("/api/profile/onboarding", { ...p, roles: ["admin"] }, { cookie: spec.session })).status, 400);
      assert.equal((await post("/api/profile/onboarding", { ...p, roles: ["specialist", "project_participant"] }, { cookie: spec.session })).status, 200);
      const roles = await db.query(`SELECT array_agg(role::text ORDER BY role::text) AS r FROM user_roles WHERE user_id = ${owner}`, [spec.email]);
      assert.deepEqual(roles.rows[0].r, ["project_participant", "specialist"]);

      // Conditions are health-related: refused without the consent, kept with it.
      assert.equal((await post("/api/profile/onboarding", { ...p, badges: { conditions: "Ramp" } }, { cookie: spec.session })).status, 400);
      assert.equal((await post("/api/profile/onboarding", { ...p, badges: { conditions: "Ramp", consent: true } }, { cookie: spec.session })).status, 200);
      const b = await db.query(`SELECT conditions, consent_at IS NOT NULL AS consent FROM profile_badges WHERE child_id IS NULL AND user_id = ${owner}`, [spec.email]);
      assert.deepEqual(b.rows[0], { conditions: "Ramp", consent: true });
    });

    test("profile photo: professionals only, images only, pending photo hidden from others", async () => {
      const parent = await register();
      const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001" +
        "0d0a2db40000000049454e44ae426082", "hex");
      const upload = (cookie, raw, type = "image/png") => post("/api/profile/photo", null, { cookie, raw, headers: { "Content-Type": type } });
      assert.equal((await upload(parent.session, png)).status, 403, "a parent has no specialist profile");
      const spec = await register(uniq(), { role: "specialist" });
      assert.equal((await upload(spec.session, png)).status, 404, "no profile yet");
      const p = { firstName: "Photo", lastName: "Owner", category: await categorySlug(), city: "tashkent", formats: ["online"], experienceYears: 1, priceFrom: 0, priceTo: 0, ageMin: 0, ageMax: 18 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      assert.equal((await upload(spec.session, Buffer.from("<svg onload=alert(1)>"), "image/svg+xml")).status, 415);
      const up = await upload(spec.session, png);
      if (up.status === 503) return; // storage not configured on this server
      assert.equal(up.status, 201, up.text);
      const id = (await db.query("SELECT id FROM specialist_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [spec.email])).rows[0].id;
      const get = (path, cookie) => fetch(BASE + path, { headers: cookie ? { Cookie: cookie } : {}, redirect: "manual" });
      assert.equal((await get(`/api/specialists/${id}/photo?pending=1`, spec.session)).status, 200, "the owner sees the pending photo");
      assert.equal((await get(`/api/specialists/${id}/photo?pending=1`, parent.session)).status, 404, "others do not");
      assert.equal((await get(`/api/specialists/${id}/photo`, parent.session)).status, 404, "nothing approved yet");
      assert.equal((await get(`/api/specialists/${id}/photo?pending=1`)).status, 401);
      assert.equal((await post(`/api/moderation/specialists/${id}/photo`, { approve: true }, { cookie: parent.session })).status, 404, "not staff");
      assert.equal((await post("/api/profile/photo", null, { cookie: spec.session, raw: png, headers: { "Content-Type": "image/png" }, origin: "https://evil.example" })).status, 403);
    });

    test("self-service endpoints never return other users' data", async () => {
      const a = await register();
      const b = await register();
      const me = await (await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: a.session } })).json();
      assert.equal(me.user.email, a.email);
      assert.ok(!JSON.stringify(me).includes(b.email));
      assert.ok(!JSON.stringify(me).includes("password"));
    });

    test("unpublished specialists never appear in search results seen by other users", async () => {
      const spec = await register(uniq(), { role: "specialist", displayName: "Zzqx Hidden Draft" });
      await verifyEmail(spec.email);
      const saved = await post("/api/profile/onboarding", { displayName: "Zzqx Hidden Draft", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 1, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, submit: true }, { cookie: spec.session });
      assert.equal(saved.status, 200, "the profile must really exist for this check to mean anything");
      const viewer = await register();
      const page = await (await fetch(`${BASE}/ru/specialists?q=Zzqx`, { headers: { Cookie: viewer.session } })).text();
      assert.ok(!page.includes("Zzqx Hidden Draft"), "draft/submitted profiles must not be listed");
    });
  });

  describe("specialist profile page", () => {
    /** A specialist with a filled profile; `status` / `published` are then set directly (moderation is not built yet). */
    async function specialistWith(status, published, extra = {}) {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, submit: false, ...extra };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query(
        "UPDATE specialist_profiles SET verification_status = $2, is_published = $3 WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id",
        [spec.email, status, published],
      );
      return { ...spec, profileId: rows[0].id, name: p.displayName };
    }
    const page = (id, cookie, query = "") => fetch(`${BASE}/ru/specialists/${id}${query}`, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });

    test("the comparison page shows only published profiles, to signed-in users only", async () => {
      const shown = await specialistWith("confirmed", true);
      const hidden = await specialistWith("submitted", false);
      const compare = (cookie, ids) => fetch(`${BASE}/ru/specialists/compare?ids=${encodeURIComponent(ids)}`, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });
      const ids = `${shown.profileId},${hidden.profileId}`;

      const anon = await compare(null, ids);
      const anonBody = anon.status === 200 ? await anon.text() : "";
      assert.ok(!anonBody.includes(shown.name) && !anonBody.includes(hidden.name), "no names without a session");

      const parent = await register();
      const html = await (await compare(parent.session, ids)).text();
      assert.ok(html.includes(shown.name), "a published profile is compared");
      assert.ok(!html.includes(hidden.name), "an unpublished one is dropped");
      assert.ok(!html.includes(hidden.email) && !html.includes(shown.email), "no e-mails");

      for (const v of ["' OR 1=1--", "a".repeat(2000), `${shown.profileId},`.repeat(20)]) {
        assert.ok((await compare(parent.session, v)).status < 500, v.slice(0, 10));
      }
    });

    test("a published profile is shown to signed-in users, without the owner's e-mail; bio is escaped", async () => {
      const spec = await specialistWith("confirmed", true, { bio: "<script>alert(1)</script>\nMethods" });
      const parent = await register();
      const res = await page(spec.profileId, parent.session);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes(spec.name));
      assert.ok(!html.includes("<script>alert(1)</script>"), "bio must be escaped");
      assert.ok(!html.includes(spec.email), "the owner's e-mail must never appear");
      assert.match(res.headers.get("cache-control") ?? "", /no-store/);
    });

    test("signed-out visitors are sent to log in", async () => {
      const spec = await specialistWith("confirmed", true);
      const res = await page(spec.profileId);
      assert.ok([303, 307, 308].includes(res.status) || (res.status === 200 && (await res.text()).includes("/ru/login")), String(res.status));
    });

    test("unpublished, rejected, blocked, unknown and malformed ids look the same (not found); the owner gets a preview", async () => {
      const parent = await register();
      const draft = await specialistWith("draft", false);
      // Every hidden case must look exactly like an unknown id. The lookup runs in a streamed part of the page, so a
      // production build answers 200 with Next.js' not-found page (noindex); `next dev` answers 404.
      const hidden = async (id, name, label) => {
        const res = await page(id, parent.session);
        const html = await res.text();
        assert.ok(res.status === 404 || (res.status === 200 && html.includes("This page could not be found")), `${label}: ${res.status}`);
        if (name) assert.ok(!html.includes(name), `${label}: the name must not leak`);
        assert.match(html, /noindex/, label);
      };
      for (const status of ["submitted", "rejected", "blocked"]) {
        const other = await specialistWith(status, false);
        await hidden(other.profileId, other.name, status);
      }
      await hidden(draft.profileId, draft.name, "someone else's draft");
      await hidden("00000000-0000-4000-8000-000000000000", null, "unknown id");
      for (const bad of ["abc", "1%20OR%201=1", "..%2F..%2Fapi"]) await hidden(bad, null, bad);
      const own = await page(draft.profileId, draft.session);
      assert.equal(own.status, 200);
      assert.ok((await own.text()).includes("предпросмотр"), "the owner sees the preview note");
    });

    test("the back link only goes to the catalog or the account", async () => {
      const spec = await specialistWith("confirmed", true);
      const parent = await register();
      const backHref = async (back) => {
        const html = await (await page(spec.profileId, parent.session, `?back=${encodeURIComponent(back)}`)).text();
        return html.match(/<a href="([^"]*)"[^>]*class="[^"]*back/)?.[1];
      };
      assert.equal(await backHref("/ru/specialists?city=tashkent&page=2"), "/ru/specialists?city=tashkent&amp;page=2");
      for (const evil of ["https://evil.example", "//evil.example", "/\\evil.example", "/api/auth/logout", "javascript:alert(1)"]) {
        assert.equal(await backHref(evil), "/ru", evil);
      }
    });
  });

  describe("qualification documents and moderation", () => {
    const pdf = (extra = "") => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${randomBytes(8).toString("hex")} ${extra}\n%%EOF\n`, "latin1");
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(32)]);
    const owner = "(SELECT id FROM users WHERE email = $1)";

    /** Raw-body upload, as the documents page sends it. */
    async function upload(cookie, body, { kind = "diploma", name = "diploma.pdf", origin = BASE, headers = {} } = {}) {
      const res = await fetch(`${BASE}/api/verification/documents`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/octet-stream", "X-Document-Kind": kind, "X-File-Name": encodeURIComponent(name), ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
        body,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    }
    const download = (id, cookie) => fetch(`${BASE}/api/verification/documents/${id}`, { redirect: "manual", headers: cookie ? { Cookie: cookie } : {} });

    /** A signed-in specialist with a complete questionnaire (draft). */
    async function specialist(extra = {}) {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { firstName: `Spec ${randomBytes(4).toString("hex")}`, lastName: "Testov", birthYear: 1990, gender: "male", contactPhone: "+998901234567", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12, education: "TSPU, 2015", workplace: "School 5", qualification: "ABA course", ...extra };
      const saved = await post("/api/profile/onboarding", p, { cookie: spec.session });
      assert.equal(saved.status, 200, saved.text);
      const profileId = (await db.query(`SELECT id FROM specialist_profiles WHERE user_id = ${owner}`, [spec.email])).rows[0].id;
      return { ...spec, profileId, name: `${p.firstName} ${p.lastName}`, p };
    }
    /** A specialist whose questionnaire and diploma are waiting for a moderator. */
    async function submitted() {
      const spec = await specialist();
      assert.equal((await upload(spec.session, pdf())).status, 201);
      const res = await post("/api/verification/submit", {}, { cookie: spec.session });
      assert.equal(res.status, 200, res.text);
      return spec;
    }
    async function moderator() {
      const r = await register();
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [r.email]);
      return r;
    }
    const profileRow = async (id) => (await db.query("SELECT verification_status, is_published FROM specialist_profiles WHERE id = $1", [id])).rows[0];
    const decide = (id, body, cookie, origin) => post(`/api/moderation/specialists/${id}`, body, { cookie, origin });
    const looksMissing = async (res) => res.status === 404 || (res.status === 200 && (await res.text()).includes("This page could not be found"));
    const decideDoc = (id, body, cookie, origin) => post(`/api/moderation/documents/${id}`, body, { cookie, origin });
    const docRow = async (id) => (await db.query("SELECT review_status, review_reason FROM verification_documents WHERE id = $1", [id])).rows[0];
    const ticketHtml = async (id, cookie) => (await fetch(`${BASE}/ru/moderation/documents/${id}`, { headers: { Cookie: cookie } })).text();
    /** The short-lived signed download link a ticket page gives its moderator (ADR 0015). */
    const signedLink = async (id, cookie) => {
      const href = (await ticketHtml(id, cookie)).match(new RegExp(`href="(/api/verification/documents/${id}\\?exp=\\d+&amp;sig=[A-Za-z0-9_-]+)"`))?.[1];
      assert.ok(href, "the ticket page has a signed download link");
      return href.replace(/&amp;/g, "&");
    };

    test("uploads need a session, the specialist role, a same-origin request and an own profile", async () => {
      assert.equal((await upload(null, pdf())).status, 401);
      const parent = await register();
      assert.equal((await upload(parent.session, pdf())).status, 403);
      const fresh = await register(uniq(), { role: "specialist" });
      assert.equal((await upload(fresh.session, pdf())).status, 404, "no questionnaire yet");
      const spec = await specialist();
      for (const origin of [null, "https://evil.example"]) assert.equal((await upload(spec.session, pdf(), { origin })).status, 403, String(origin));
      assert.equal((await upload(spec.session, pdf(), { kind: "passport" })).status, 400);
      assert.equal((await upload(spec.session, Buffer.alloc(0))).status, 400);
      assert.equal((await db.query("SELECT 1 FROM verification_documents WHERE specialist_profile_id = $1", [spec.profileId])).rowCount, 0);
    });

    test("only real PDF, JPEG and PNG files are kept; oversize, active PDFs, duplicates and the limit are refused", async () => {
      const spec = await specialist();
      const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
      const bad = await upload(spec.session, svg, { name: "scan.pdf" });
      assert.equal(bad.status, 415);
      assert.equal(bad.json?.error?.code, "unsupported_file");
      assert.equal((await upload(spec.session, Buffer.from("<html><script>alert(1)</script>"), { name: "a.png" })).status, 415);
      const active = await upload(spec.session, pdf("<< /S /JavaScript /JS (app.alert(1)) >>"));
      assert.equal(active.json?.error?.code, "active_content");
      const big = await upload(spec.session, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(10 * 1024 * 1024)]));
      assert.equal(big.status, 413);

      const file = pdf();
      const ok = await upload(spec.session, file, { name: "../../Диплом <b>.pdf" });
      assert.equal(ok.status, 201);
      const row = (await db.query("SELECT file_name, mime_type FROM verification_documents WHERE id = $1", [ok.json.id])).rows[0];
      assert.deepEqual(row, { file_name: "Диплом b.pdf", mime_type: "application/pdf" });
      assert.equal((await upload(spec.session, file)).json?.error?.code, "duplicate_document");
      for (let i = 0; i < 9; i++) assert.equal((await upload(spec.session, png(), { kind: "certificate", name: `c${i}.png` })).status, 201);
      assert.equal((await upload(spec.session, png(), { kind: "certificate" })).json?.error?.code, "too_many_documents");
    });

    test("documents are private: only the owner and moderators can download them, and every access is logged", async () => {
      const spec = await specialist();
      const id = (await upload(spec.session, pdf(), { name: "Диплом.pdf" })).json.id;
      const own = await download(id, spec.session);
      assert.equal(own.status, 200);
      assert.match(own.headers.get("content-disposition") ?? "", /^attachment;/);
      assert.equal(own.headers.get("x-content-type-options"), "nosniff");
      assert.match(own.headers.get("content-security-policy") ?? "", /sandbox/);
      assert.match(own.headers.get("cache-control") ?? "", /no-store/);
      assert.ok((await own.text()).startsWith("%PDF-"));

      const other = await specialist();
      const parent = await register();
      assert.equal((await download(id, other.session)).status, 404, "another specialist");
      assert.equal((await download(id, parent.session)).status, 404, "a parent");
      assert.equal((await download(id)).status, 401);
      for (const bad of ["00000000-0000-4000-8000-000000000000", "abc", "..%2F..%2Fetc%2Fpasswd"]) assert.equal((await download(bad, spec.session)).status, 404, bad);
      const mod = await moderator();
      assert.equal((await download(id, mod.session)).status, 404, "staff need a signed link");
      const link = await signedLink(id, mod.session);
      assert.equal((await fetch(BASE + link, { headers: { Cookie: mod.session } })).status, 200);
      assert.equal((await fetch(BASE + link)).status, 401, "the link alone is not enough");
      const otherMod = await moderator();
      assert.equal((await fetch(BASE + link, { headers: { Cookie: otherMod.session } })).status, 404, "a link is signed for one viewer");
      assert.equal((await fetch(BASE + link.replace(/sig=(.)/, (_, c) => `sig=${c === "A" ? "B" : "A"}`), { headers: { Cookie: mod.session } })).status, 404, "a forged signature");
      const expired = link.replace(/exp=\d+/, `exp=${Math.floor(Date.now() / 1000) - 1}`);
      assert.equal((await fetch(BASE + expired, { headers: { Cookie: mod.session } })).status, 404, "an expired link");
      assert.equal((await fetch(BASE + link, { headers: { Cookie: other.session } })).status, 404, "a non-staff user with a staff link");
      const views = await db.query("SELECT actor_user_id FROM document_access_log WHERE document_id = $1 AND action = 'view'", [id]);
      assert.equal(views.rowCount, 2, "owner + moderator; refused reads are not served");

      // Someone else's document cannot be deleted, and the attempt looks like an unknown id.
      const del = await fetch(`${BASE}/api/verification/documents/${id}`, { method: "DELETE", headers: { Origin: BASE, Cookie: other.session } });
      assert.equal(del.status, 404);
      const crossSite = await fetch(`${BASE}/api/verification/documents/${id}`, { method: "DELETE", headers: { Origin: "https://evil.example", Cookie: spec.session } });
      assert.equal(crossSite.status, 403);
      const mine = await fetch(`${BASE}/api/verification/documents/${id}`, { method: "DELETE", headers: { Origin: BASE, Cookie: spec.session } });
      assert.equal(mine.status, 200);
      assert.equal((await download(id, spec.session)).status, 404);
      assert.equal((await db.query("SELECT 1 FROM document_access_log WHERE document_id = $1 AND action = 'delete'", [id])).rowCount, 1, "the log outlives the document");
    });

    test("sending runs the pre-check; afterwards the questionnaire basis and approved documents are locked", async () => {
      const spec = await specialist({ qualification: "" });
      await upload(spec.session, png(), { kind: "certificate" });
      const refused = await post("/api/verification/submit", {}, { cookie: spec.session });
      assert.equal(refused.status, 422);
      assert.deepEqual(refused.json?.error?.missing?.sort(), ["diploma_present", "required_fields"]);
      assert.equal((await profileRow(spec.profileId)).verification_status, "draft");

      const docId = (await upload(spec.session, pdf())).json.id;
      assert.equal((await post("/api/profile/onboarding", { ...spec.p, qualification: "ABA course" }, { cookie: spec.session })).status, 200);
      const sent = await post("/api/verification/submit", {}, { cookie: spec.session });
      assert.equal(sent.status, 200, sent.text);
      assert.deepEqual(await profileRow(spec.profileId), { verification_status: "awaiting_moderation", is_published: false });
      const events = await db.query("SELECT from_status, to_status, actor_user_id IS NULL AS system, details IS NOT NULL AS report FROM verification_events WHERE specialist_profile_id = $1 ORDER BY id", [spec.profileId]);
      assert.deepEqual(events.rows.map((e) => `${e.from_status}>${e.to_status}:${e.system ? "system" : "user"}${e.report ? "+report" : ""}`), [
        "draft>submitted:user", "submitted>auto_check:system", "auto_check>awaiting_moderation:system+report",
      ]);

      assert.equal((await post("/api/verification/submit", {}, { cookie: spec.session })).status, 409, "not twice");
      // Each document is its own ticket (ADR 0015): more can be added in review without touching the profile status.
      const extra = await upload(spec.session, pdf());
      assert.equal(extra.status, 201, "uploads stay open in review");
      assert.equal((await profileRow(spec.profileId)).verification_status, "awaiting_moderation");
      const mod = await moderator();
      assert.equal((await decideDoc(docId, { action: "approve" }, mod.session)).status, 200);
      const del = await fetch(`${BASE}/api/verification/documents/${docId}`, { method: "DELETE", headers: { Origin: BASE, Cookie: spec.session } });
      assert.equal(del.status, 409, "an approved document cannot be deleted in review");
      const delPending = await fetch(`${BASE}/api/verification/documents/${extra.json.id}`, { method: "DELETE", headers: { Origin: BASE, Cookie: spec.session } });
      assert.equal(delPending.status, 200, "a pending one can");
      await post("/api/profile/onboarding", { ...spec.p, education: "Changed", qualification: "Changed", headline: "New headline" }, { cookie: spec.session });
      const row = (await db.query("SELECT education, qualification, headline FROM specialist_profiles WHERE id = $1", [spec.profileId])).rows[0];
      assert.deepEqual(row, { education: "TSPU, 2015", qualification: "ABA course", headline: "New headline" });
      const parent = await register();
      assert.equal((await post("/api/verification/submit", {}, { cookie: parent.session })).status, 403);
      assert.equal((await post("/api/verification/submit", {}, { cookie: spec.session, origin: "https://evil.example" })).status, 403);
    });

    test("only moderators decide, nobody decides on their own profile, and decisions other than approval need a reason", async () => {
      const spec = await submitted();
      const parent = await register();
      assert.equal((await decide(spec.profileId, { action: "approve" }, parent.session)).status, 404);
      assert.equal((await decide(spec.profileId, { action: "approve" }, spec.session)).status, 404, "the specialist cannot approve themselves");
      assert.equal((await decide(spec.profileId, { action: "approve" })).status, 401);
      assert.equal((await profileRow(spec.profileId)).verification_status, "awaiting_moderation");

      const mod = await moderator();
      assert.equal((await decide(spec.profileId, { action: "approve" }, mod.session, "https://evil.example")).status, 403);
      assert.equal((await decide(spec.profileId, { action: "reject", reason: "   " }, mod.session)).json?.error?.code, "reason_required");
      assert.equal((await decide(spec.profileId, { action: "publish" }, mod.session)).status, 400);
      assert.equal((await decide(spec.profileId, { action: "reject", reason: "x".repeat(1001) }, mod.session)).status, 400);
      const ok = await decide(spec.profileId, { action: "approve", verification_status: "blocked" }, mod.session);
      assert.equal(ok.status, 200, ok.text);
      assert.deepEqual(await profileRow(spec.profileId), { verification_status: "confirmed", is_published: true });
      assert.equal((await decide(spec.profileId, { action: "approve" }, mod.session)).status, 409, "not twice");
      const last = (await db.query("SELECT actor_user_id, from_status, to_status FROM verification_events WHERE specialist_profile_id = $1 ORDER BY id DESC LIMIT 1", [spec.profileId])).rows[0];
      const modId = (await db.query("SELECT id FROM users WHERE email = $1", [mod.email])).rows[0].id;
      assert.deepEqual(last, { actor_user_id: modId, from_status: "awaiting_moderation", to_status: "confirmed" });

      // A specialist who later becomes a moderator cannot decide on the own profile.
      const turncoat = await submitted();
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [turncoat.email]);
      assert.equal((await decide(turncoat.profileId, { action: "approve" }, turncoat.session)).status, 404);
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/moderation/${turncoat.profileId}`, { headers: { Cookie: turncoat.session } })));
    });

    test("asking for documents hides the profile, shows the reason (escaped) and lets the specialist send again", async () => {
      const spec = await submitted();
      const mod = await moderator();
      assert.equal((await decide(spec.profileId, { action: "approve" }, mod.session)).status, 200);
      const reason = "Please add the <b>diploma</b> supplement";
      assert.equal((await decide(spec.profileId, { action: "request_documents", reason }, mod.session)).status, 200);
      assert.deepEqual(await profileRow(spec.profileId), { verification_status: "needs_documents", is_published: false });
      const html = await (await fetch(`${BASE}/ru/verification`, { headers: { Cookie: spec.session } })).text();
      assert.ok(html.includes("Please add the &lt;b&gt;diploma&lt;/b&gt; supplement"), "the reason is shown and escaped");
      assert.equal((await upload(spec.session, png(), { kind: "training" })).status, 201);
      assert.equal((await post("/api/verification/submit", {}, { cookie: spec.session })).status, 200);
      assert.equal((await profileRow(spec.profileId)).verification_status, "awaiting_moderation");
    });

    test("moderation pages are for staff only and never show contact data", async () => {
      const spec = await submitted();
      const parent = await register();
      const docId = (await db.query("SELECT id FROM verification_documents WHERE specialist_profile_id = $1", [spec.profileId])).rows[0].id;
      for (const path of ["/ru/moderation", `/ru/moderation/${spec.profileId}`, "/ru/moderation/documents", `/ru/moderation/documents/${docId}`]) {
        const anon = await fetch(BASE + path, { redirect: "manual" });
        assert.ok([303, 307, 308].includes(anon.status) || (anon.status === 200 && (await anon.text()).includes("/ru/login")), `${path} anon -> ${anon.status}`);
        assert.ok(await looksMissing(await fetch(BASE + path, { headers: { Cookie: parent.session } })), `${path} parent`);
        assert.ok(await looksMissing(await fetch(BASE + path, { headers: { Cookie: spec.session } })), `${path} specialist`);
      }
      const mod = await moderator();
      const queue = await (await fetch(`${BASE}/ru/moderation`, { headers: { Cookie: mod.session } })).text();
      assert.ok(queue.includes(spec.name), "the submitted profile is in the queue");
      const page = await (await fetch(`${BASE}/ru/moderation/${spec.profileId}`, { headers: { Cookie: mod.session } })).text();
      assert.ok(page.includes(spec.name) && page.includes("TSPU, 2015"));
      assert.ok(!page.includes(spec.email), "no e-mail on the moderation page");
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/moderation/not-a-uuid`, { headers: { Cookie: mod.session } })));
    });

    test("the database refuses a public profile that no moderator confirmed", async () => {
      const spec = await submitted();
      await assert.rejects(
        db.query("UPDATE specialist_profiles SET is_published = true WHERE id = $1", [spec.profileId]),
        (err) => err.code === "23514",
      );
    });

    test("each upload is a pending ticket in the moderators' queue; opening it is logged", async () => {
      const spec = await specialist();
      const id = (await upload(spec.session, pdf(), { name: "Диплом Тестова.pdf" })).json.id;
      assert.deepEqual(await docRow(id), { review_status: "pending", review_reason: "" });
      const created = await db.query("SELECT from_status, to_status FROM document_review_events WHERE document_id = $1", [id]);
      assert.deepEqual(created.rows, [{ from_status: null, to_status: "pending" }]);

      const mod = await moderator();
      const queue = await (await fetch(`${BASE}/ru/moderation/documents?status=pending&page=1`, { headers: { Cookie: mod.session } })).text();
      // Oldest first, so look through the pages until the new ticket shows up.
      let found = queue.includes(`/ru/moderation/documents/${id}`);
      for (let page = 2; !found && page <= 50; page++) {
        const html = await (await fetch(`${BASE}/ru/moderation/documents?status=pending&page=${page}`, { headers: { Cookie: mod.session } })).text();
        if (!html.includes("/ru/moderation/documents/")) break;
        found = html.includes(`/ru/moderation/documents/${id}`);
      }
      assert.ok(found, "the ticket is listed with a link to review it");
      assert.ok(queue.includes("Рассмотреть"));

      const html = await ticketHtml(id, mod.session);
      assert.ok(html.includes(spec.name) && html.includes("TSPU, 2015") && html.includes("Диплом Тестова.pdf"), "profile, questionnaire and document side by side");
      assert.ok(html.includes("Подтвердить"));
      assert.ok(!html.includes(spec.email), "no e-mail on the ticket");
      const opened = await db.query("SELECT actor_user_id FROM document_access_log WHERE document_id = $1 AND action = 'review_open'", [id]);
      assert.equal(opened.rowCount, 1);
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/moderation/documents/00000000-0000-4000-8000-000000000000`, { headers: { Cookie: mod.session } })));
      for (const who of [spec, await register()]) assert.ok(!(await ticketHtml(id, who.session)).includes('aria-labelledby="ticket-doc"'), "not for non-staff");
    });

    test("only staff decide on a document, never on their own; rejecting needs a reason; every decision is recorded", async () => {
      const spec = await specialist();
      const id = (await upload(spec.session, pdf())).json.id;
      const parent = await register();
      assert.equal((await decideDoc(id, { action: "approve" })).status, 401);
      assert.equal((await decideDoc(id, { action: "approve" }, parent.session)).status, 404);
      assert.equal((await decideDoc(id, { action: "approve" }, spec.session)).status, 404, "the owner cannot approve");
      const mod = await moderator();
      assert.equal((await decideDoc(id, { action: "approve" }, mod.session, "https://evil.example")).status, 403);
      assert.equal((await decideDoc(id, { action: "publish" }, mod.session)).status, 400);
      assert.equal((await decideDoc(id, { action: "reject", reason: "  " }, mod.session)).json?.error?.code, "reason_required");
      assert.equal((await decideDoc(id, { action: "reject", reason: "x".repeat(1001) }, mod.session)).status, 400);
      assert.equal((await decideDoc(id, { action: "revoke", reason: "x" }, mod.session)).status, 409, "nothing to revoke yet");
      assert.equal((await decideDoc("not-a-uuid", { action: "approve" }, mod.session)).status, 404);
      assert.equal((await docRow(id)).review_status, "pending");

      const ok = await decideDoc(id, { action: "approve", review_status: "rejected" }, mod.session);
      assert.equal(ok.status, 200, ok.text);
      assert.deepEqual(await docRow(id), { review_status: "approved", review_reason: "" });
      assert.equal((await decideDoc(id, { action: "approve" }, mod.session)).status, 409, "not twice");
      const modId = (await db.query("SELECT id FROM users WHERE email = $1", [mod.email])).rows[0].id;
      const ownerId = (await db.query("SELECT id FROM users WHERE email = $1", [spec.email])).rows[0].id;
      const audit = await db.query("SELECT actor_user_id, target_user_id, details FROM audit_events WHERE action = 'document.approve' AND details ->> 'documentId' = $1", [id]);
      assert.equal(audit.rowCount, 1);
      assert.deepEqual([audit.rows[0].actor_user_id, audit.rows[0].target_user_id, audit.rows[0].details.to], [modId, ownerId, "approved"]);
      const note = await db.query("SELECT status FROM notifications WHERE user_id = $1 AND kind = 'document_decision' AND entity_id = $2", [ownerId, id]);
      assert.deepEqual(note.rows, [{ status: "approved" }]);

      const reason = "Скан нечитаемый: загрузите <b>цветную</b> копию";
      assert.equal((await decideDoc(id, { action: "revoke", reason }, mod.session)).status, 200);
      assert.deepEqual(await docRow(id), { review_status: "rejected", review_reason: reason });
      const history = await db.query("SELECT from_status, to_status, actor_user_id FROM document_review_events WHERE document_id = $1 ORDER BY id", [id]);
      assert.deepEqual(history.rows.map((h) => `${h.from_status}>${h.to_status}`), ["null>pending", "pending>approved", "approved>rejected"]);
      const own = await (await fetch(`${BASE}/ru/verification`, { headers: { Cookie: spec.session } })).text();
      assert.ok(own.includes("Скан нечитаемый: загрузите &lt;b&gt;цветную&lt;/b&gt; копию"), "the owner reads the reason, escaped");

      // A specialist who later becomes a moderator cannot see or decide on their own document.
      const turncoat = await specialist();
      const own2 = (await upload(turncoat.session, pdf())).json.id;
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [turncoat.email]);
      assert.equal((await decideDoc(own2, { action: "approve" }, turncoat.session)).status, 404);
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/moderation/documents/${own2}`, { headers: { Cookie: turncoat.session } })));
      assert.ok(!(await ticketHtml(own2, turncoat.session)).includes('aria-labelledby="ticket-doc"'), "the ticket is not rendered for its owner");
      assert.ok((await ticketHtml(own2, mod.session)).includes('aria-labelledby="ticket-doc"'), "another moderator can");
    });

    test("only approved documents appear on the profile, with the verified badge and (by default) no download", async () => {
      const spec = await submitted();
      const mod = await moderator();
      assert.equal((await decide(spec.profileId, { action: "approve" }, mod.session)).status, 200);
      const [first] = (await db.query("SELECT id FROM verification_documents WHERE specialist_profile_id = $1", [spec.profileId])).rows;
      const second = (await upload(spec.session, pdf(), { name: "Сертификат АВА.pdf", kind: "certificate" })).json.id;
      const parent = await register();
      const profile = async () => (await fetch(`${BASE}/ru/specialists/${spec.profileId}`, { headers: { Cookie: parent.session } })).text();

      let html = await profile();
      assert.ok(!html.includes("Проверенные документы") && !html.includes("Сертификат АВА"), "nothing before a decision");
      assert.equal((await decideDoc(second, { action: "approve" }, mod.session)).status, 200);
      assert.equal((await decideDoc(first.id, { action: "reject", reason: "Не тот документ" }, mod.session)).status, 200);
      html = await profile();
      assert.ok(html.includes("Проверенные документы") && html.includes("Сертификат АВА") && html.includes("Проверено"));
      assert.ok(!html.includes(">diploma<"), "the rejected one stays hidden");
      if (process.env.PUBLIC_DOCUMENT_DOWNLOADS !== "true") {
        assert.ok(!html.includes(`/api/verification/documents/${second}`), "title and badge only: no download link");
        assert.equal((await download(second, parent.session)).status, 404);
      }
    });
  });

  describe("administration panel", () => {
    const letters = () => Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join("");
    // `role` is an account kind (moderator, organization) or a person role (parent, specialist); ADR 0013.
    async function withRole(role) {
      const r = await register();
      if (["moderator", "admin", "organization"].includes(role)) {
        await db.query("UPDATE users SET account_kind = $2::account_kind WHERE email = $1", [r.email, role]);
      } else {
        const id = (await db.query("SELECT id FROM users WHERE email = $1", [r.email])).rows[0].id;
        await db.query("DELETE FROM user_roles WHERE user_id = $1", [id]);
        await db.query("INSERT INTO user_roles (user_id, role) VALUES ($1, $2::person_role)", [id, role]);
      }
      return r;
    }
    const userId = async (email) => (await db.query("SELECT id FROM users WHERE email = $1", [email])).rows[0].id;
    const setStatus = (id, body, cookie, origin) => post(`/api/admin/users/${id}/status`, body, { cookie, origin });
    const looksMissing = async (res) => res.status === 404 || (res.status === 200 && (await res.text()).includes("This page could not be found"));

    /** A confirmed, published specialist (moderation itself is covered by its own tests). */
    async function publishedSpecialist() {
      const spec = await register(uniq(), { role: "specialist" });
      const name = `Zq ${letters()}`;
      const p = { displayName: name, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      return { ...spec, name, profileId: rows[0].id, p };
    }

    test("the administration API answers only administrators; everyone else gets 404", async () => {
      const target = await register();
      const id = await userId(target.email);
      for (const role of ["parent", "specialist", "organization", "moderator"]) {
        const r = await withRole(role);
        assert.equal((await setStatus(id, { action: "suspend", reason: "x" }, r.session)).status, 404, role);
        assert.equal((await post("/api/admin/categories", { slug: "x", name: { ru: "X" }, sortOrder: 1, isActive: true }, { cookie: r.session })).status, 404, role);
        assert.equal((await post(`/api/admin/categories/${await categorySlug()}`, { name: { ru: "Hacked" }, sortOrder: 1, isActive: false }, { cookie: r.session })).status, 404, role);
      }
      assert.equal((await setStatus(id, { action: "suspend", reason: "x" })).status, 401);
      const admin = await withRole("admin");
      assert.equal((await setStatus(id, { action: "suspend", reason: "x" }, admin.session, "https://evil.example")).status, 403);
      assert.equal((await db.query("SELECT status FROM users WHERE id = $1", [id])).rows[0].status, "active");
    });

    test("suspension ends sessions, refuses sign-in and hides the specialist; reactivation restores; both are audited", async () => {
      const spec = await publishedSpecialist();
      const admin = await withRole("admin");
      const viewer = await register();
      const id = await userId(spec.email);
      // The search box echoes the query, so look for the card's link, not the name.
      const listed = async () => (await (await fetch(`${BASE}/ru/specialists?q=${encodeURIComponent(spec.name)}&verified=0`, { headers: { Cookie: viewer.session } })).text()).includes(`/ru/specialists/${spec.profileId}`);
      assert.equal(await listed(), true);

      assert.equal((await setStatus(id, { action: "suspend", reason: "  " }, admin.session)).json?.error?.code, "reason_required");
      const done = await setStatus(id, { action: "suspend", reason: "Spam in requests", role: "admin" }, admin.session);
      assert.equal(done.status, 200, done.text);
      assert.equal((await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: spec.session } })).status, 401, "sessions end at once");
      const login = await post("/api/auth/login", { email: spec.email, password: PASSWORD });
      assert.equal(login.json?.error?.code, "account_suspended");
      assert.equal(await listed(), false, "a suspended specialist leaves the catalog");
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/specialists/${spec.profileId}`, { headers: { Cookie: viewer.session } })), "and the profile page");
      assert.equal((await db.query("SELECT role FROM users WHERE id = $1", [id])).rows[0].role, "specialist", "no mass assignment");
      assert.equal((await setStatus(id, { action: "suspend", reason: "again" }, admin.session)).status, 409);

      assert.equal((await setStatus(id, { action: "reactivate" }, admin.session)).status, 200);
      assert.equal(await listed(), true, "back in the catalog without a new moderation");
      const audit = await db.query("SELECT action, actor_user_id, details ->> 'reason' AS reason FROM audit_events WHERE target_user_id = $1 ORDER BY id", [id]);
      const adminId = await userId(admin.email);
      assert.deepEqual(audit.rows, [
        { action: "user.suspended", actor_user_id: adminId, reason: "Spam in requests" },
        { action: "user.reactivated", actor_user_id: adminId, reason: "" },
      ]);
    });

    test("administrators cannot suspend themselves or other administrators", async () => {
      const admin = await withRole("admin");
      const other = await withRole("admin");
      assert.equal((await setStatus(await userId(admin.email), { action: "suspend", reason: "x" }, admin.session)).status, 403);
      assert.equal((await setStatus(await userId(other.email), { action: "suspend", reason: "x" }, admin.session)).status, 403);
      for (const bad of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) assert.equal((await setStatus(bad, { action: "suspend", reason: "x" }, admin.session)).status, 404, bad);
      assert.equal((await setStatus(await userId(other.email), { action: "delete" }, admin.session)).status, 400);
    });

    test("account erasure: administrators only, suspended accounts only, reason required; profile and data go, the audit entry stays without personal data", async () => {
      const erase = (id, body, cookie, origin) => post(`/api/admin/users/${id}/erase`, body, { cookie, origin });
      const spec = await publishedSpecialist();
      const id = await userId(spec.email);
      const admin = await withRole("admin");
      const otherAdmin = await withRole("admin");

      for (const role of ["parent", "specialist", "moderator"]) {
        const r = await withRole(role);
        assert.equal((await erase(id, { reason: "x" }, r.session)).status, 404, role);
      }
      assert.equal((await erase(id, { reason: "x" })).status, 401);
      assert.equal((await erase(id, { reason: "x" }, admin.session, "https://evil.example")).status, 403);
      assert.equal((await erase(id, { reason: "x" }, admin.session)).status, 409, "an active account must be suspended first");
      assert.equal((await erase(await userId(admin.email), { reason: "x" }, admin.session)).status, 403, "not oneself");
      assert.equal((await erase(await userId(otherAdmin.email), { reason: "x" }, admin.session)).status, 403, "not another administrator");
      assert.equal((await erase("not-a-uuid", { reason: "x" }, admin.session)).status, 404);

      assert.equal((await setStatus(id, { action: "suspend", reason: "request of the person" }, admin.session)).status, 200);
      assert.equal((await erase(id, { reason: "  " }, admin.session)).json?.error?.code, "reason_required");
      assert.equal((await db.query("SELECT 1 FROM users WHERE id = $1", [id])).rowCount, 1, "nothing happened without a reason");

      const done = await erase(id, { reason: "Deletion requested by the person" }, admin.session);
      assert.equal(done.status, 200, done.text);
      assert.equal((await db.query("SELECT 1 FROM users WHERE id = $1", [id])).rowCount, 0);
      assert.equal((await db.query("SELECT 1 FROM specialist_profiles WHERE id = $1", [spec.profileId])).rowCount, 0, "the public profile is gone, not left ownerless");
      assert.equal((await post("/api/auth/login", { email: spec.email, password: PASSWORD })).status, 401);
      assert.equal((await erase(id, { reason: "again" }, admin.session)).status, 404);

      const audit = await db.query("SELECT action, actor_user_id, details FROM audit_events WHERE target_user_id = $1 AND action = 'user.erased'", [id]);
      assert.equal(audit.rowCount, 1);
      assert.equal(audit.rows[0].actor_user_id, await userId(admin.email));
      assert.deepEqual(audit.rows[0].details, { reason: "Deletion requested by the person", role: "specialist", files: 0 });
      assert.ok(!JSON.stringify(audit.rows[0]).includes(spec.email), "no e-mail address in the log");
    });

    test("categories: created and hidden by administrators; a hidden one is not offered anew but stays on profiles", async () => {
      const admin = await withRole("admin");
      const slug = `sectest_${letters()}`;
      const body = { slug, name: { ru: "Тестовая категория", en: "<b>Test</b>" }, sortOrder: 5000, isActive: true };
      assert.equal((await post("/api/admin/categories", body, { cookie: admin.session })).status, 201);
      assert.equal((await post("/api/admin/categories", body, { cookie: admin.session })).json?.error?.code, "already_exists");
      assert.equal((await post("/api/admin/categories", { ...body, slug: "Bad-Slug" }, { cookie: admin.session })).status, 400);
      assert.deepEqual((await db.query("SELECT name, is_active FROM specialist_categories WHERE slug = $1", [slug])).rows[0], { name: { ru: "Тестовая категория", en: "<b>Test</b>" }, is_active: true });

      // A specialist picks it while it is active, then it is hidden.
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: "Spec", category: slug, headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      assert.equal((await post(`/api/admin/categories/${slug}`, { name: { ru: "Скрытая" }, sortOrder: 5000, isActive: false }, { cookie: admin.session })).status, 200);
      assert.equal((await post(`/api/admin/categories/no_such_${letters()}`, { name: { ru: "X" }, sortOrder: 1, isActive: true }, { cookie: admin.session })).status, 404);

      assert.equal((await post("/api/profile/onboarding", { ...p, headline: "Still mine" }, { cookie: spec.session })).status, 200, "the profile keeps it");
      const newcomer = await register(uniq(), { role: "specialist" });
      assert.equal((await post("/api/profile/onboarding", p, { cookie: newcomer.session })).status, 400, "not offered to new profiles");
      const catalog = await (await fetch(`${BASE}/ru/specialists`, { headers: { Cookie: newcomer.session } })).text();
      assert.ok(!catalog.includes("Скрытая"), "not in the catalog filters");
      const audit = await db.query("SELECT action FROM audit_events WHERE details ->> 'slug' = $1 ORDER BY id", [slug]);
      assert.deepEqual(audit.rows.map((r) => r.action), ["category.created", "category.updated"]);
    });

    test("administration pages are for administrators only", async () => {
      for (const path of ["/ru/admin/users", "/ru/admin/categories", "/ru/admin/audit"]) {
        const anon = await fetch(BASE + path, { redirect: "manual" });
        assert.ok([303, 307, 308].includes(anon.status) || (anon.status === 200 && (await anon.text()).includes("/ru/login")), `${path} anon -> ${anon.status}`);
        for (const role of ["parent", "moderator"]) {
          const r = await withRole(role);
          assert.ok(await looksMissing(await fetch(BASE + path, { headers: { Cookie: r.session } })), `${path} ${role}`);
        }
      }
      const admin = await withRole("admin");
      const target = await register();
      const html = await (await fetch(`${BASE}/ru/admin/users?q=${encodeURIComponent(target.email)}`, { headers: { Cookie: admin.session } })).text();
      assert.ok(html.includes(target.email));
      for (const v of ["' OR 1=1--", "%", "\\", "a".repeat(500)]) {
        const res = await fetch(`${BASE}/ru/admin/users?q=${encodeURIComponent(v)}&role=${encodeURIComponent(v)}&page=${encodeURIComponent(v)}`, { headers: { Cookie: admin.session } });
        assert.ok(res.status < 500, v.slice(0, 10));
      }
    });

    test("the dashboard is the administrators' start page, for administrators only, with aggregates and no e-mail addresses", async () => {
      const paths = ["/ru/admin", "/ru/admin?period=90&status=pending&type=school&city=tashkent&page=2"];
      for (const path of paths) {
        const anon = await fetch(BASE + path, { redirect: "manual" });
        assert.ok([303, 307, 308].includes(anon.status) || (anon.status === 200 && (await anon.text()).includes("/ru/login")), `${path} anon -> ${anon.status}`);
        for (const role of ["parent", "specialist", "organization", "moderator"]) {
          const r = await withRole(role);
          assert.ok(await looksMissing(await fetch(BASE + path, { headers: { Cookie: r.session } })), `${path} ${role}`);
        }
      }

      const org = await register(uniq(), { role: "organization" });
      const name = `Dash ${letters()}`;
      const saved = await post("/api/organization", { name, orgType: "school", city: "tashkent", description: "We teach", phone: "+998 71 123 45 67" }, { cookie: org.session });
      assert.equal(saved.status, 200, saved.text);
      const orgId = (await db.query("SELECT o.id FROM organizations o JOIN users u ON u.id = o.owner_user_id WHERE u.email = $1", [org.email])).rows[0].id;

      const admin = await withRole("admin");
      const html = await (await fetch(`${BASE}/ru/admin?status=draft&type=school&city=tashkent`, { headers: { Cookie: admin.session } })).text();
      for (const heading of ["Общая статистика", "Профили", "Заполненность профилей", "Активность", "Организации"]) assert.ok(html.includes(heading), heading);
      assert.ok(html.includes(name) && html.includes(`/ru/moderation/organizations/${orgId}`), "the organization is listed with a link to its card");
      assert.ok(!html.includes(org.email) && !html.includes(admin.email), "no e-mail addresses on the dashboard");

      const home = await fetch(`${BASE}/ru`, { headers: { Cookie: admin.session }, redirect: "manual" });
      const location = home.headers.get("location") ?? "";
      assert.ok(location.endsWith("/ru/admin") || (home.status === 200 && (await home.text()).includes("/ru/admin")), `home -> ${home.status} ${location}`);

      for (const v of ["' OR 1=1--", "-1", "abc", "a".repeat(500), "TASHKENT"]) {
        const q = new URLSearchParams({ period: v, status: v, type: v, city: v, page: v });
        const res = await fetch(`${BASE}/ru/admin?${q}`, { headers: { Cookie: admin.session } });
        assert.equal(res.status, 200, v.slice(0, 10));
      }
    });
  });

  describe("notifications", () => {
    /** Letters Mailpit caught for one address (only when the dev server sends to Mailpit). */
    async function lettersTo(email) {
      const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json();
      return Promise.all((list.messages ?? []).map(async (msg) => (await fetch(`${MAILPIT}/api/v1/message/${msg.ID}`)).json()));
    }

    async function publishedSpecialist() {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      return { ...spec, profileId: rows[0].id };
    }
    const own = async (email) =>
      (await db.query("SELECT kind, status, read_at IS NOT NULL AS read FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = $1) ORDER BY created_at, id", [email])).rows;
    const requestBody = (specialistId) => ({ specialistId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: "tutor", preferredFormat: "online", contactTime: "", comment: "Secret comment 7781" });

    test("a child's card and the parent's switched-on contacts reach only the addressed specialist, with consent", async () => {
      const spec = await publishedSpecialist();
      const otherSpec = await publishedSpecialist();
      const parent = await register();
      const stranger = await register();
      const year = new Date().getUTCFullYear();
      const kid = await post("/api/children", { label: "Sunny", birthYear: year - 8, directions: [], city: "samarkand", interests: "Lego 5521", education: "2nd grade", needs: ["pace"] }, { cookie: parent.session });
      assert.equal(kid.status, 201, kid.text);
      const strangersKid = await post("/api/children", { label: "Other", birthYear: year - 5, directions: [] }, { cookie: stranger.session });
      // The parent questionnaire: the phone is switched on, the e-mail is not.
      const q = { city: "tashkent", firstName: "Dilnoza", lastName: "K", district: "Yunusabad", contactPhone: "+998907770011", contactEmail: "hidden.7781@example.test", showContactPhone: true, relation: "mother", gender: "female", goals: ["tutor"] };
      assert.equal((await post("/api/profile/onboarding", q, { cookie: parent.session })).status, 200);
      const body = { ...requestBody(spec.profileId), helpDirection: await categorySlug() };

      assert.equal((await post("/api/requests", { ...body, childId: kid.json.id }, { cookie: parent.session })).json?.error?.code, "consent_required", "no tick, no card");
      assert.equal((await post("/api/requests", { ...body, childId: strangersKid.json.id, shareChild: true }, { cookie: parent.session })).status, 400, "only an own child");
      const created = await post("/api/requests", { ...body, childId: kid.json.id, shareChild: true }, { cookie: parent.session });
      assert.equal(created.status, 201, created.text);
      const shared = (await db.query("SELECT child_id, child_shared_at IS NOT NULL AS consent FROM service_requests WHERE id = $1", [created.json.id])).rows[0];
      assert.deepEqual(shared, { child_id: kid.json.id, consent: true });

      const page = async (cookie) => {
        const res = await fetch(`${BASE}/ru/requests/${created.json.id}`, { headers: { Cookie: cookie } });
        return { status: res.status, text: await res.text() };
      };
      const seen = await page(spec.session);
      assert.ok(seen.text.includes("Lego 5521") && seen.text.includes("Sunny"), "the addressed specialist sees the card");
      assert.ok(seen.text.includes("+998907770011"), "and the switched-on phone");
      assert.ok(!seen.text.includes("hidden.7781@example.test"), "but not the e-mail left off");
      for (const cookie of [otherSpec.session, stranger.session]) {
        const other = await page(cookie);
        assert.ok(!other.text.includes("Lego 5521") && !other.text.includes("+998907770011"), "no one else sees the card or the contacts");
      }
      // A declined request stops the sharing.
      assert.equal((await post(`/api/requests/${created.json.id}/status`, { action: "decline", reason: "Busy" }, { cookie: spec.session })).status, 200);
      const after = await page(spec.session);
      assert.ok(!after.text.includes("Lego 5521") && !after.text.includes("+998907770011"), "nothing after declining");
    });

    test("a new request notifies the specialist; status changes notify the other side, never the actor", async () => {
      const spec = await publishedSpecialist();
      const parent = await register();
      const created = await post("/api/requests", { ...requestBody(spec.profileId), helpDirection: await categorySlug() }, { cookie: parent.session });
      assert.equal(created.status, 201, created.text);
      assert.deepEqual(await own(spec.email), [{ kind: "request_new", status: "sent", read: false }]);
      assert.deepEqual(await own(parent.email), [], "the parent is not notified of their own request");

      assert.equal((await post(`/api/requests/${created.json.id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);
      assert.deepEqual(await own(parent.email), [{ kind: "request_status", status: "accepted", read: false }]);
      assert.equal((await own(spec.email)).length, 1, "not about their own action");
      assert.equal((await post(`/api/requests/${created.json.id}/status`, { action: "cancel" }, { cookie: parent.session })).status, 200);
      assert.deepEqual((await own(spec.email)).at(-1), { kind: "request_status", status: "cancelled", read: false });

      if (mailpit) {
        // E-mail is sent after the response.
        assert.ok(await eventually(async () => (await lettersTo(spec.email)).length >= 1), "an e-mail copy reaches the specialist");
        const letters = await lettersTo(spec.email);
        for (const l of letters) {
          assert.ok(!l.Text.includes("+998901234567") && !l.Text.includes("Secret comment 7781") && !l.Text.includes("Anna"), "no personal data in e-mail");
          assert.match(l.Text, /\/ru\/requests/);
        }
      }
    });

    test("notifications are private, and marking read touches only one's own", async () => {
      const spec = await publishedSpecialist();
      const parent = await register();
      const other = await register();
      const created = await post("/api/requests", { ...requestBody(spec.profileId), helpDirection: await categorySlug() }, { cookie: parent.session });
      assert.equal(created.status, 201);
      const specNotice = (await db.query("SELECT id FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = $1)", [spec.email])).rows[0].id;

      const stranger = await post("/api/notifications/read", { ids: [specNotice] }, { cookie: other.session });
      assert.equal(stranger.status, 200);
      assert.equal(stranger.json.updated, 0);
      assert.equal((await own(spec.email))[0].read, false, "someone else cannot mark it read");
      assert.equal((await post("/api/notifications/read", { all: true })).status, 401);
      assert.equal((await post("/api/notifications/read", { all: true }, { cookie: spec.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await post("/api/notifications/read", { ids: ["x"] }, { cookie: spec.session })).status, 400);

      const page = await (await fetch(`${BASE}/ru/notifications`, { headers: { Cookie: other.session } })).text();
      assert.ok(!page.includes("Новая заявка от родителя"), "another user's page shows nothing of it");
      const mine = await (await fetch(`${BASE}/ru/notifications`, { headers: { Cookie: spec.session } })).text();
      assert.ok(mine.includes("Новая заявка от родителя"));
      assert.ok(!mine.includes("+998901234567") && !mine.includes("Secret comment 7781"));
      assert.equal((await post("/api/notifications/read", { all: true }, { cookie: spec.session })).json.updated, 1);
      assert.equal((await own(spec.email))[0].read, true);
    });

    test("a moderator's decision notifies the specialist", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: "Spec", category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      await post("/api/profile/onboarding", p, { cookie: spec.session });
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'awaiting_moderation' WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      const mod = await register();
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [mod.email]);
      assert.equal((await post(`/api/moderation/specialists/${rows[0].id}`, { action: "request_documents", reason: "Need the supplement" }, { cookie: mod.session })).status, 200);
      assert.deepEqual(await own(spec.email), [{ kind: "verification_decision", status: "needs_documents", read: false }]);
      assert.deepEqual(await own(mod.email), []);
    });

    test("e-mail copies can be switched off and their language chosen; only by the owner", async () => {
      const spec = await publishedSpecialist();
      assert.equal((await post("/api/profile/notifications", { notifyEmail: false, locale: "uz" }, { cookie: spec.session })).status, 200);
      const row = (await db.query("SELECT notify_email, locale FROM users WHERE email = $1", [spec.email])).rows[0];
      assert.deepEqual(row, { notify_email: false, locale: "uz" });
      for (const bad of [{ notifyEmail: "no", locale: "ru" }, { notifyEmail: true, locale: "de" }, { notifyEmail: true }]) {
        assert.equal((await post("/api/profile/notifications", bad, { cookie: spec.session })).status, 400, JSON.stringify(bad));
      }
      assert.equal((await post("/api/profile/notifications", { notifyEmail: true, locale: "ru" })).status, 401);

      const parent = await register();
      assert.equal((await post("/api/requests", { ...requestBody(spec.profileId), helpDirection: await categorySlug() }, { cookie: parent.session })).status, 201);
      assert.equal((await own(spec.email)).length, 1, "the notification on the site is still created");
      if (mailpit) {
        await new Promise((r) => setTimeout(r, 1500));
        assert.equal((await lettersTo(spec.email)).length, 0, "but no e-mail is sent");
      }
    });
  });

  describe("request chat", () => {
    after(async () => {
      // Chat files of test requests (rows go with the test profiles in the outer after()).
      const { rows } = await db.query(
        `SELECT a.id FROM request_message_attachments a JOIN service_requests r ON r.id = a.request_id
           JOIN users u ON u.id = r.parent_user_id WHERE u.email LIKE $1`,
        [`%@${DOMAIN}`],
      );
      const { rm } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const { fileURLToPath } = await import("node:url");
      const root = process.env.DOCUMENT_STORAGE_DIR?.trim() || fileURLToPath(new URL("../.data/documents/", import.meta.url));
      for (const r of rows) await rm(join(root, "chat", r.id), { force: true });
    });

    async function publishedSpecialist() {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      return { ...spec, profileId: rows[0].id };
    }
    async function staff(role = "moderator") {
      const r = await register();
      await db.query("UPDATE users SET account_kind = $2::account_kind WHERE email = $1", [r.email, role]);
      return r;
    }
    /** A request from a new parent to a new specialist; accepted unless told otherwise. */
    async function conversation({ accept = true } = {}) {
      const spec = await publishedSpecialist();
      const parent = await register();
      const body = { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: "", comment: "" };
      const created = await post("/api/requests", body, { cookie: parent.session });
      assert.equal(created.status, 201, created.text);
      const id = created.json.id;
      if (accept) assert.equal((await post(`/api/requests/${id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);
      return { spec, parent, id };
    }
    /** Any method, JSON or raw body, same origin by default. */
    async function call(method, path, { cookie, body, raw, origin = BASE, headers = {} } = {}) {
      const res = await fetch(BASE + path, {
        method,
        redirect: "manual",
        headers: {
          ...(origin ? { Origin: origin } : {}),
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // not JSON (a download)
      }
      return { status: res.status, json, text, headers: res.headers };
    }
    const send = (id, cookie, body) => call("POST", `/api/requests/${id}/messages`, { cookie, body });
    const poll = (id, cookie, after = 0) => call("GET", `/api/requests/${id}/messages?after=${after}`, { cookie });
    const uploadFile = (id, cookie, bytes, { name = "photo.png", origin = BASE } = {}) =>
      call("POST", `/api/requests/${id}/attachments`, { cookie, raw: bytes, origin, headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name) } });
    const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
    const chatNotices = async (email) =>
      (await db.query("SELECT kind, status, entity_id, read_at IS NOT NULL AS read FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = $1) AND kind = 'request_message' ORDER BY created_at, id", [email])).rows;

    test("the chat opens when the specialist accepts the request; both sides write, answer and read", async () => {
      const { spec, parent, id } = await conversation({ accept: false });
      assert.equal((await send(id, parent.session, { body: "Hello" })).status, 404, "no chat before acceptance");
      assert.equal((await poll(id, parent.session)).status, 404);
      assert.equal((await post(`/api/requests/${id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);

      const first = await send(id, parent.session, { body: "  Hello,\r\n\r\n\r\nspecialist  " });
      assert.equal(first.status, 201, first.text);
      assert.equal(first.json.message.body, "Hello,\n\nspecialist", "line breaks kept, extra blank lines and edges trimmed");
      assert.equal(first.json.message.side, "parent");

      const answer = await send(id, spec.session, { body: "Hi!", replyToId: first.json.message.id });
      assert.equal(answer.status, 201, answer.text);
      assert.equal(answer.json.message.replyTo.id, first.json.message.id);
      assert.equal(answer.json.message.replyTo.side, "parent");

      const seen = await poll(id, parent.session);
      assert.equal(seen.status, 200, seen.text);
      assert.deepEqual(seen.json.messages.map((m) => m.body), ["Hello,\n\nspecialist", "Hi!"]);
      assert.equal(seen.json.state.canWrite, true);
      assert.equal((await poll(id, parent.session, seen.json.state.lastSeq)).json.messages.length, 0, "nothing new after the cursor");
      assert.ok(!seen.text.includes("+998901234567"), "the parent's phone is not part of the chat");
      assert.equal((await call("POST", `/api/requests/${id}/messages/read`, { cookie: parent.session, body: { lastMessageId: answer.json.message.id } })).status, 200);
    });

    test("strangers, other specialists, staff and signed-out users can neither read nor write a chat (IDOR)", async () => {
      const { parent, id } = await conversation();
      const sent = await send(id, parent.session, { body: "Private 5521" });
      assert.equal(sent.status, 201);
      const msgId = sent.json.message.id;
      const up = await uploadFile(id, parent.session, png());
      assert.equal(up.status, 201, up.text);
      const withFile = await send(id, parent.session, { attachmentIds: [up.json.attachment.id] });
      assert.equal(withFile.status, 201, withFile.text);
      const fileId = up.json.attachment.id;

      const others = [await register(), await publishedSpecialist(), await staff("moderator"), await staff("admin")];
      for (const o of others) {
        const c = o.session;
        assert.equal((await poll(id, c)).status, 404, "poll");
        assert.equal((await call("GET", `/api/requests/${id}/messages?before=${msgId}`, { cookie: c })).status, 404, "older");
        assert.equal((await send(id, c, { body: "intrusion" })).status, 404, "send");
        assert.equal((await call("PATCH", `/api/requests/${id}/messages/${msgId}`, { cookie: c, body: { body: "changed" } })).status, 404, "edit");
        assert.equal((await call("DELETE", `/api/requests/${id}/messages/${msgId}`, { cookie: c })).status, 404, "delete");
        assert.equal((await call("POST", `/api/requests/${id}/messages/read`, { cookie: c, body: { lastMessageId: msgId } })).status, 404, "read");
        assert.equal((await uploadFile(id, c, png())).status, 404, "upload");
        const page = await fetch(`${BASE}/ru/requests/${id}`, { headers: { Cookie: c }, redirect: "manual" });
        const html = await page.text();
        assert.ok(page.status === 404 || html.includes("This page could not be found"), "request page");
        assert.ok(!html.includes("Private 5521"));
      }
      // A stranger also cannot fetch the file; staff can, but only with an audit entry (checked below).
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${fileId}`, { cookie: others[0].session })).status, 404);
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${fileId}`, { cookie: others[1].session })).status, 404);
      // Signed out, cross-site, malformed or unknown ids.
      assert.equal((await poll(id, null)).status, 401);
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${fileId}`, {})).status, 401);
      assert.equal((await call("POST", `/api/requests/${id}/messages`, { cookie: parent.session, body: { body: "x" }, origin: "https://evil.example" })).status, 403);
      assert.equal((await call("POST", `/api/requests/${id}/messages`, { cookie: parent.session, body: { body: "x" }, origin: null })).status, 403);
      assert.equal((await uploadFile(id, parent.session, png(), { origin: "https://evil.example" })).status, 403);
      assert.equal((await poll("00000000-0000-4000-8000-000000000000", parent.session)).status, 404);
      assert.equal((await poll("not-a-uuid", parent.session)).status, 404);
      assert.equal((await call("GET", `/api/requests/${id}/messages?after=-1`, { cookie: parent.session })).status, 400);
      const ids = (await db.query("SELECT count(*)::int AS n FROM request_messages WHERE request_id = $1", [id])).rows[0].n;
      assert.equal(ids, 2, "nothing was written by anyone else");
    });

    test("only the author edits or deletes a message; a deleted message keeps its place without text or files", async () => {
      const { spec, parent, id } = await conversation();
      const mine = (await send(id, parent.session, { body: "First version" })).json.message;
      const before = (await poll(id, spec.session)).json.state.lastSeq;

      assert.equal((await call("PATCH", `/api/requests/${id}/messages/${mine.id}`, { cookie: spec.session, body: { body: "hijack" } })).status, 403);
      assert.equal((await call("DELETE", `/api/requests/${id}/messages/${mine.id}`, { cookie: spec.session })).status, 403);
      const edited = await call("PATCH", `/api/requests/${id}/messages/${mine.id}`, { cookie: parent.session, body: { body: "Second version" } });
      assert.equal(edited.status, 200, edited.text);
      assert.equal(edited.json.message.body, "Second version");
      assert.ok(edited.json.message.editedAt);
      assert.equal((await call("PATCH", `/api/requests/${id}/messages/${mine.id}`, { cookie: parent.session, body: { body: "" } })).status, 400, "a text-only message cannot be emptied");

      const changes = await poll(id, spec.session, before);
      assert.deepEqual(changes.json.messages.map((m) => [m.id, m.body]), [[mine.id, "Second version"]], "the poll delivers edits");

      const up = await uploadFile(id, parent.session, png());
      const withFile = (await send(id, parent.session, { body: "with file", attachmentIds: [up.json.attachment.id] })).json.message;
      const reply = (await send(id, spec.session, { body: "answer", replyToId: withFile.id })).json.message;
      const removed = await call("DELETE", `/api/requests/${id}/messages/${withFile.id}`, { cookie: parent.session });
      assert.equal(removed.status, 200, removed.text);
      assert.equal(removed.json.message.deleted, true);
      assert.equal(removed.json.message.body, "");
      assert.deepEqual(removed.json.message.attachments, []);
      const row = (await db.query("SELECT body, deleted_at IS NOT NULL AS deleted FROM request_messages WHERE id = $1", [withFile.id])).rows[0];
      assert.deepEqual(row, { body: "", deleted: true }, "the text is gone from the database");
      assert.equal((await db.query("SELECT 1 FROM request_message_attachments WHERE id = $1", [up.json.attachment.id])).rowCount, 0, "and the file row");
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${up.json.attachment.id}`, { cookie: spec.session })).status, 404);
      assert.equal((await call("DELETE", `/api/requests/${id}/messages/${withFile.id}`, { cookie: parent.session })).status, 404, "already deleted");
      assert.equal((await call("PATCH", `/api/requests/${id}/messages/${withFile.id}`, { cookie: parent.session, body: { body: "revive" } })).status, 404);

      const all = (await poll(id, spec.session)).json.messages;
      const answer = all.find((m) => m.id === reply.id);
      assert.deepEqual([answer.replyTo.deleted, answer.replyTo.snippet], [true, ""], "an answer to a deleted message shows no text");
    });

    test("parallel writers do not make the poller skip messages", async () => {
      const { spec, parent, id } = await conversation();
      const seen = new Set();
      let cursor = "0";
      let stop = false;
      const poller = (async () => {
        while (!stop) {
          const r = await poll(id, parent.session, cursor);
          for (const m of r.json?.messages ?? []) seen.add(m.id);
          const last = r.json?.state?.lastSeq;
          if (last && BigInt(last) > BigInt(cursor)) cursor = last;
        }
      })();
      const writer = async (who, tag) => {
        for (let i = 0; i < 12; i++) assert.equal((await send(id, who.session, { body: `${tag}${i}` })).status, 201);
      };
      await Promise.all([writer(parent, "p"), writer(spec, "s")]);
      await new Promise((r) => setTimeout(r, 800));
      stop = true;
      await poller;
      const stored = (await db.query("SELECT id::text FROM request_messages WHERE request_id = $1", [id])).rows.map((r) => r.id);
      assert.equal(stored.length, 24);
      assert.deepEqual(stored.filter((m) => !seen.has(m)), [], "every stored message reached the poller");
    });

    test("erasing an account removes its requests, chats and stored chat files", async () => {
      const { spec, parent, id } = await conversation();
      const up = await uploadFile(id, parent.session, png());
      assert.equal(up.status, 201, up.text);
      const fileId = up.json.attachment.id;
      assert.equal((await send(id, parent.session, { body: "with a file", attachmentIds: [fileId] })).status, 201);
      const { access } = await import("node:fs/promises");
      const { join } = await import("node:path");
      const { fileURLToPath } = await import("node:url");
      const root = process.env.DOCUMENT_STORAGE_DIR?.trim() || fileURLToPath(new URL("../.data/documents/", import.meta.url));
      const exists = (p) => access(p).then(() => true, () => false);
      assert.equal(await exists(join(root, "chat", fileId)), true, "the file is stored");

      const admin = await staff("admin");
      const parentId = (await db.query("SELECT id FROM users WHERE email = $1", [parent.email])).rows[0].id;
      assert.equal((await post(`/api/admin/users/${parentId}/status`, { action: "suspend", reason: "erasure" }, { cookie: admin.session })).status, 200);
      const done = await post(`/api/admin/users/${parentId}/erase`, { reason: "erasure" }, { cookie: admin.session });
      assert.equal(done.status, 200, done.text);
      assert.equal(done.json.files, 1);
      assert.equal(done.json.filesNotRemoved, 0);

      assert.equal(await exists(join(root, "chat", fileId)), false, "the stored file is gone");
      for (const table of ["service_requests", "request_messages", "request_message_attachments"]) {
        const col = table === "service_requests" ? "id" : "request_id";
        assert.equal((await db.query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [id])).rowCount, 0, table);
      }
      assert.equal((await poll(id, spec.session)).status, 404, "the other side no longer sees the chat");
      assert.equal((await db.query("SELECT 1 FROM specialist_profiles WHERE id = $1", [spec.profileId])).rowCount, 1, "the specialist's own profile is untouched");
    });

    test("parallel uploads cannot exceed the number of files waiting to be sent", async () => {
      const { parent, id } = await conversation();
      const results = await Promise.all(Array.from({ length: 6 }, () => uploadFile(id, parent.session, png())));
      assert.equal(results.filter((r) => r.status === 201).length, 3, results.map((r) => r.status).join(","));
      const { rows } = await db.query("SELECT count(*)::int AS n FROM request_message_attachments WHERE request_id = $1 AND message_id IS NULL", [id]);
      assert.equal(rows[0].n, 3);
    });

    test("after completion or cancellation the chat is read-only", async () => {
      const { spec, parent, id } = await conversation();
      const msg = (await send(id, parent.session, { body: "Before closing" })).json.message;
      assert.equal((await post(`/api/requests/${id}/status`, { action: "complete" }, { cookie: spec.session })).status, 200);
      const closed = await send(id, parent.session, { body: "After closing" });
      assert.equal(closed.status, 409);
      assert.equal(closed.json.error.code, "chat_closed");
      assert.equal((await call("PATCH", `/api/requests/${id}/messages/${msg.id}`, { cookie: parent.session, body: { body: "edit" } })).status, 409);
      assert.equal((await call("DELETE", `/api/requests/${id}/messages/${msg.id}`, { cookie: parent.session })).status, 409);
      assert.equal((await uploadFile(id, parent.session, png())).status, 409);
      const read = await poll(id, spec.session);
      assert.equal(read.status, 200);
      assert.equal(read.json.state.canWrite, false);
      assert.deepEqual(read.json.messages.map((m) => m.body), ["Before closing"]);

      // Declined before acceptance: there never was a chat.
      const other = await conversation({ accept: false });
      assert.equal((await post(`/api/requests/${other.id}/status`, { action: "decline", reason: "" }, { cookie: other.spec.session })).status, 200);
      assert.equal((await poll(other.id, other.parent.session)).status, 404);
    });

    test("message input is validated: empty, too long, control characters, foreign answers and files", async () => {
      const { spec, parent, id } = await conversation();
      const other = await conversation();
      const foreign = (await send(other.id, other.parent.session, { body: "elsewhere" })).json.message;
      const foreignFile = (await uploadFile(id, spec.session, png())).json.attachment;

      for (const body of [{}, { body: "" }, { body: "   \n " }, { body: "a".repeat(2001) }, { body: "bad\u0000byte" }, { body: 42 }, { body: "x", attachmentIds: "nope" }, { body: "x", replyToId: "nope" }]) {
        assert.equal((await send(id, parent.session, body)).status, 400, JSON.stringify(body).slice(0, 60));
      }
      assert.equal((await send(id, parent.session, { body: "x", replyToId: foreign.id })).status, 400, "an answer to another request's message");
      assert.equal((await send(id, parent.session, { body: "x", attachmentIds: [foreignFile.id] })).status, 400, "someone else's upload");
      assert.equal((await send(id, parent.session, { body: "a".repeat(2000) })).status, 201, "exactly the limit");
      assert.equal((await call("POST", `/api/requests/${id}/messages`, { cookie: parent.session, raw: "{not json", headers: { "Content-Type": "application/json" } })).status, 400);
    });

    test("attachments: content-sniffed types, size limit, private until sent, downloads are sandboxed", async () => {
      const { spec, parent, id } = await conversation();
      assert.equal((await uploadFile(id, parent.session, Buffer.from("<html><script>alert(1)</script></html>"), { name: "x.html" })).status, 415);
      assert.equal((await uploadFile(id, parent.session, Buffer.from(`%PDF-1.4\n/JavaScript (app.alert(1))\n%%EOF`, "latin1"), { name: "x.pdf" })).status, 415);
      assert.equal((await uploadFile(id, parent.session, Buffer.alloc(0))).status, 400);
      assert.equal((await uploadFile(id, parent.session, Buffer.alloc(10 * 1024 * 1024 + 1, 0x89))).status, 413);

      const up = await uploadFile(id, parent.session, png(), { name: "../../etc/passwd\".png" });
      assert.equal(up.status, 201, up.text);
      const file = up.json.attachment;
      assert.ok(!file.fileName.includes("/") && !file.fileName.includes('"') && file.fileName.endsWith(".png"));
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${file.id}`, { cookie: spec.session })).status, 404, "not visible to the other side before sending");
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${file.id}`, { cookie: parent.session })).status, 200, "the uploader sees it");
      for (let i = 0; i < 2; i++) assert.equal((await uploadFile(id, parent.session, png())).status, 201);
      assert.equal((await uploadFile(id, parent.session, png())).status, 409, "at most 3 unsent files");

      const pending = (await db.query("SELECT id FROM request_message_attachments WHERE request_id = $1 AND message_id IS NULL ORDER BY created_at", [id])).rows.map((r) => r.id);
      assert.equal((await call("DELETE", `/api/requests/${id}/attachments/${pending[2]}`, { cookie: spec.session })).status, 404, "not someone else's");
      assert.equal((await call("DELETE", `/api/requests/${id}/attachments/${pending[2]}`, { cookie: parent.session })).status, 200);
      const sent = await send(id, parent.session, { attachmentIds: pending.slice(0, 2) });
      assert.equal(sent.status, 201, sent.text);
      assert.equal(sent.json.message.attachments.length, 2);
      assert.equal((await send(id, parent.session, { attachmentIds: [pending[0]] })).status, 400, "a file is sent once");

      const dl = await call("GET", `/api/requests/${id}/attachments/${file.id}`, { cookie: spec.session });
      assert.equal(dl.status, 200);
      assert.match(dl.headers.get("content-disposition") ?? "", /^attachment;/);
      assert.equal(dl.headers.get("x-content-type-options"), "nosniff");
      assert.match(dl.headers.get("content-security-policy") ?? "", /sandbox/);
      assert.equal(dl.headers.get("content-type"), "image/png");
      assert.equal((await call("GET", `/api/requests/${other(id)}/attachments/${file.id}`, { cookie: spec.session })).status, 404, "the file only under its own request");

      const mod = await staff("moderator");
      assert.equal((await call("GET", `/api/requests/${id}/attachments/${file.id}`, { cookie: mod.session })).status, 200);
      const audit = (await db.query("SELECT action, details FROM audit_events WHERE actor_user_id = (SELECT id FROM users WHERE email = $1)", [mod.email])).rows;
      assert.deepEqual(audit.map((a) => [a.action, a.details.attachmentId]), [["request_attachment.view", file.id]], "a staff download is audited");
    });
    const other = (id) => (id.startsWith("0") ? "1" : "0") + id.slice(1);

    test("a new message notifies the other side once until they read; no text in notifications", async () => {
      const { spec, parent, id } = await conversation();
      const m1 = (await send(id, parent.session, { body: "Secret text 9134" })).json.message;
      await send(id, parent.session, { body: "Second" });
      let notices = await chatNotices(spec.email);
      assert.deepEqual(notices.map((n) => [n.kind, n.status, n.entity_id, n.read]), [["request_message", null, id, false]], "one notification for a burst");
      assert.deepEqual(await chatNotices(parent.email), [], "never the sender");
      const leaked = await db.query("SELECT 1 FROM notifications WHERE status LIKE '%9134%' OR kind LIKE '%9134%'");
      assert.equal(leaked.rowCount, 0);

      assert.equal((await call("POST", `/api/requests/${id}/messages/read`, { cookie: spec.session, body: { lastMessageId: m1.id } })).status, 200);
      notices = await chatNotices(spec.email);
      assert.equal(notices[0].read, true, "reading the chat clears its notification");
      await send(id, parent.session, { body: "Third" });
      assert.equal((await chatNotices(spec.email)).length, 2, "the next message notifies again");

      const list = await fetch(`${BASE}/ru/notifications`, { headers: { Cookie: spec.session } });
      const html = await list.text();
      assert.ok(html.includes(`/ru/requests/${id}`), "the notification links to the chat");
      assert.ok(!html.includes("Secret text 9134"));
    });

    test("a suspended side blocks sending; the history stays readable", async () => {
      const { spec, parent, id } = await conversation();
      await send(id, parent.session, { body: "Hello" });
      await db.query("UPDATE users SET status = 'suspended' WHERE email = $1", [spec.email]);
      const res = await send(id, parent.session, { body: "Are you there?" });
      assert.equal(res.status, 409);
      assert.equal(res.json.error.code, "unavailable");
      const read = await poll(id, parent.session);
      assert.equal(read.status, 200);
      assert.equal(read.json.state.canWrite, false);
    });

    test("machine translation: only the two sides, cached per language, dropped when the message changes", async () => {
      const { spec, parent, id } = await conversation();
      const msg = (await send(id, spec.session, { body: "Salom, ertaga uchrashamizmi?" })).json.message;
      const tr = (cookie, lang = "ru", messageId = msg.id, origin = BASE) => call("POST", `/api/requests/${id}/messages/${messageId}/translate`, { cookie, body: { lang }, origin });

      // Access is checked before anything else, whether or not a provider is configured.
      for (const o of [await register(), await publishedSpecialist(), await staff("moderator")]) {
        assert.equal((await tr(o.session)).status, 404, "stranger");
      }
      assert.equal((await tr(null)).status, 401);
      assert.equal((await tr(parent.session, "ru", msg.id, "https://evil.example")).status, 403);
      assert.equal((await tr(parent.session, "de")).status, 400, "unknown language");
      assert.equal((await tr(parent.session, "ru", "00000000-0000-4000-8000-000000000000")).status, 404);

      const first = await tr(parent.session);
      if (first.status === 503) return; // no provider on this server (TRANSLATION_PROVIDER unset): access checks only
      assert.equal(first.status, 200, first.text);
      assert.equal(first.json.translation.fallback, false);
      assert.equal(first.json.translation.lang, "ru");
      const cached = async () => (await db.query("SELECT target_lang FROM request_message_translations WHERE message_id = $1 ORDER BY 1", [msg.id])).rows.map((r) => r.target_lang);
      assert.deepEqual(await cached(), ["ru"]);
      assert.equal((await tr(parent.session)).json.translation.text, first.json.translation.text, "served from the cache");

      const kaa = await tr(parent.session, "kaa");
      assert.deepEqual([kaa.json.translation.fallback, kaa.json.translation.lang], [true, "uz"], "Karakalpak readers get Uzbek");
      assert.equal((await tr(parent.session, "uz-cyrl")).status, 200);
      assert.deepEqual(await cached(), ["ru", "uz", "uzbcyr"]);

      assert.equal((await call("PATCH", `/api/requests/${id}/messages/${msg.id}`, { cookie: spec.session, body: { body: "Salom! Ertaga soat 15:00 da." } })).status, 200);
      assert.deepEqual(await cached(), [], "an edit drops translations of the old text");
      assert.equal((await call("DELETE", `/api/requests/${id}/messages/${msg.id}`, { cookie: spec.session })).status, 200);
      assert.equal((await tr(parent.session)).status, 404, "a deleted message is not translated");

      // Read-only chats can still be translated.
      const later = (await send(id, spec.session, { body: "Xayr" })).json.message;
      assert.equal((await post(`/api/requests/${id}/status`, { action: "complete" }, { cookie: spec.session })).status, 200);
      assert.equal((await tr(parent.session, "ru", later.id)).status, 200);
    });

    test("moderators read a chat only with a reason; every view is audited; nobody else can use the route", async () => {
      const { parent, spec, id } = await conversation();
      await send(id, parent.session, { body: "Complaint material 4410" });
      const mod = await staff("moderator");
      const route = `/api/moderation/requests/${id}/chat`;
      assert.equal((await post(route, {}, { cookie: mod.session })).status, 400, "no reason");
      assert.equal((await post(route, { reason: "abc" }, { cookie: mod.session })).status, 400, "too short");
      assert.equal((await post(route, { reason: "Complaint #12" }, { cookie: mod.session, origin: "https://evil.example" })).status, 403);
      for (const c of [parent.session, spec.session, (await register()).session]) {
        assert.equal((await post(route, { reason: "Complaint #12" }, { cookie: c })).status, 404);
      }
      assert.equal((await post(route, { reason: "Complaint #12" })).status, 401);
      assert.equal((await post("/api/moderation/requests/00000000-0000-4000-8000-000000000000/chat", { reason: "Complaint #12" }, { cookie: mod.session })).status, 404);

      const opened = await post(route, { reason: "Complaint #12" }, { cookie: mod.session });
      assert.equal(opened.status, 200, opened.text);
      assert.deepEqual(opened.json.messages.map((m) => m.body), ["Complaint material 4410"]);
      assert.ok(!opened.text.includes("+998901234567"), "no parent phone in the moderator view");
      const audit = (await db.query("SELECT action, details, target_user_id FROM audit_events WHERE actor_user_id = (SELECT id FROM users WHERE email = $1)", [mod.email])).rows;
      assert.equal(audit.length, 1);
      assert.equal(audit[0].action, "request_chat.view");
      assert.deepEqual(audit[0].details, { requestId: id, reason: "Complaint #12" });

      const listPage = await fetch(`${BASE}/ru/moderation/requests`, { headers: { Cookie: mod.session } });
      assert.equal(listPage.status, 200);
      assert.ok(!(await listPage.text()).includes("Complaint material 4410"), "the list shows no texts");
      const parentView = await fetch(`${BASE}/ru/moderation/requests`, { headers: { Cookie: parent.session }, redirect: "manual" });
      const parentHtml = await parentView.text();
      assert.ok(parentView.status === 404 || parentHtml.includes("This page could not be found"));
    });
  });

  describe("MVP cabinets: services, children, favourites, organizations", () => {
    const del = (path, cookie, origin = BASE) => fetch(BASE + path, { method: "DELETE", headers: { Origin: origin, ...(cookie ? { Cookie: cookie } : {}) } }).then((r) => r.status);
    const looksMissing = async (res) => res.status === 404 || (res.status === 200 && (await res.text()).includes("This page could not be found"));
    async function specialist(published = true) {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = $2, is_published = $3 WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email, published ? "confirmed" : "draft", published]);
      return { ...spec, profileId: rows[0].id };
    }
    const service = { title: "Speech session", description: "<b>45 min</b>", format: "online", price: 150000, durationMinutes: 45 };

    test("services belong to their specialist: others cannot change or delete them; they show on the profile", async () => {
      const spec = await specialist();
      const other = await specialist();
      const parent = await register();
      const created = await post("/api/profile/services", service, { cookie: spec.session });
      assert.equal(created.status, 201, created.text);
      const id = created.json.id;
      assert.equal((await post("/api/profile/services", service, { cookie: parent.session })).status, 403, "parents have no services");
      assert.equal((await post(`/api/profile/services/${id}`, { ...service, title: "Hijacked" }, { cookie: other.session })).status, 404);
      assert.equal(await del(`/api/profile/services/${id}`, other.session), 404);
      assert.equal(await del(`/api/profile/services/${id}`, spec.session, "https://evil.example"), 403);
      assert.equal((await post("/api/profile/services", { ...service, price: -5 }, { cookie: spec.session })).status, 400);
      const page = await (await fetch(`${BASE}/ru/specialists/${spec.profileId}`, { headers: { Cookie: parent.session } })).text();
      assert.ok(page.includes("Speech session") && !page.includes("<b>45 min</b>"), "shown and escaped");
      assert.equal((await db.query("SELECT title FROM specialist_services WHERE id = $1", [id])).rows[0].title, "Speech session");
      assert.equal(await del(`/api/profile/services/${id}`, spec.session), 200);
    });

    test("children are private to their parent and accept only minimal fields", async () => {
      const parent = await register();
      const other = await register();
      const spec = await specialist();
      const body = { label: "Elder", birthYear: new Date().getUTCFullYear() - 6, directions: [await categorySlug()], name: "Real Name", diagnosis: "x" };
      const created = await post("/api/children", body, { cookie: parent.session });
      assert.equal(created.status, 201, created.text);
      const row = (await db.query("SELECT * FROM child_profiles WHERE id = $1", [created.json.id])).rows[0];
      assert.equal(row.label, "Elder");
      assert.ok(!JSON.stringify(row).includes("Real Name"), "unknown fields are never stored");
      assert.equal((await post("/api/children", body, { cookie: spec.session })).status, 403, "only parents");
      assert.equal((await post(`/api/children/${created.json.id}`, { ...body, label: "Hijacked" }, { cookie: other.session })).status, 404);
      assert.equal(await del(`/api/children/${created.json.id}`, other.session), 404);
      assert.equal((await post("/api/children", { ...body, birthYear: 1990 }, { cookie: parent.session })).status, 400);
      const othersSettings = await (await fetch(`${BASE}/ru/settings`, { headers: { Cookie: other.session } })).text();
      assert.ok(!othersSettings.includes(created.json.id));
      assert.equal(await del(`/api/children/${created.json.id}`, parent.session), 200);
    });

    test("parent questionnaire: needs a child, stores own answers only, and children take city, interests and education", async () => {
      const parent = await register();
      const other = await register();
      const q = {
        city: "tashkent", firstName: "Dilnoza", lastName: "Karimova", district: "Yunusabad", contactPhone: "+998 90 123 45 67",
        contactEmail: "d@example.test", relation: "mother", gender: "female", goals: ["tutor"], opportunities: ["mentoring"], locale: "uz",
      };
      const first = await post("/api/profile/onboarding", q, { cookie: parent.session });
      assert.deepEqual([first.status, first.json?.error?.code], [400, "children_required"]);
      const child = await post("/api/children", { label: "Sun", birthYear: new Date().getUTCFullYear() - 8, directions: [], city: "samarkand", interests: "Lego", education: "School, 2nd grade" }, { cookie: parent.session });
      assert.equal(child.status, 201, child.text);
      const kid = (await db.query("SELECT city, interests, education FROM child_profiles WHERE id = $1", [child.json.id])).rows[0];
      assert.deepEqual(kid, { city: "samarkand", interests: "Lego", education: "School, 2nd grade" });
      assert.equal((await post("/api/children", { label: "X", birthYear: new Date().getUTCFullYear() - 8, directions: [], city: "atlantis" }, { cookie: parent.session })).status, 400);
      const bad = await post("/api/profile/onboarding", { ...q, relation: "uncle" }, { cookie: parent.session });
      assert.deepEqual([bad.status, bad.json?.error?.field], [400, "relation"]);
      const noGender = await post("/api/profile/onboarding", { ...q, gender: undefined }, { cookie: parent.session });
      assert.deepEqual([noGender.status, noGender.json?.error?.field], [400, "gender"]);
      const saved = await post("/api/profile/onboarding", q, { cookie: parent.session });
      assert.equal(saved.status, 200, saved.text);
      const row = (await db.query(
        "SELECT p.relation, p.goals, p.opportunities, p.contact_phone, p.district, u.display_name, u.locale, u.gender FROM parent_profiles p JOIN users u ON u.id = p.user_id WHERE u.email = $1",
        [parent.email],
      )).rows[0];
      assert.deepEqual(row, { relation: "mother", goals: ["tutor"], opportunities: ["mentoring"], contact_phone: "+998901234567", district: "Yunusabad", display_name: "Dilnoza Karimova", locale: "uz", gender: "female" });
      // Another parent's save never touches this row, and their own needs their own child.
      assert.equal((await post("/api/profile/onboarding", { ...q, firstName: "Other" }, { cookie: other.session })).json?.error?.code, "children_required");
      assert.equal((await db.query("SELECT count(*)::int AS n FROM parent_profiles p JOIN users u ON u.id = p.user_id WHERE u.email = $1", [other.email])).rows[0].n, 0);
      const page = await (await fetch(`${BASE}/ru/settings`, { headers: { Cookie: other.session } })).text();
      assert.ok(!page.includes("Yunusabad") && !page.includes("Lego"), "nothing of another family is shown");
      const own = await (await fetch(`${BASE}/ru/settings`, { headers: { Cookie: parent.session } })).text();
      assert.match(own, /<input type="radio"[^>]*aria-label="Женский" name="gender" checked=""/, "the parent form shows the saved gender");
      assert.ok(!own.includes(">Загрузка фото пока недоступна"), "no photo hint rendered in the parent form");
    });

    test("a child's weekly availability: the parent sets, changes and clears it; nobody else reads or changes it", async () => {
      const parent = await register();
      const other = await register();
      const spec = await specialist();
      const child = await post("/api/children", { label: "Avail", birthYear: new Date().getUTCFullYear() - 7, directions: [] }, { cookie: parent.session });
      assert.equal(child.status, 201, child.text);
      const url = `/api/children/${child.json.id}/availability`;
      const get = async (path, cookie) => {
        const res = await fetch(BASE + path, { headers: cookie ? { Cookie: cookie } : {} });
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      const stored = async () => (await db.query("SELECT availability, availability_tz FROM child_profiles WHERE id = $1", [child.json.id])).rows[0];
      const schedule = { timezone: "Asia/Tashkent", slots: [{ day: 3, start: "16:00", end: "17:00" }, { day: 1, start: "15:00", end: "16:00" }, { day: 3, start: "15:00", end: "16:00" }] };

      // Set: sorted and joined, kept on the child's own row.
      const set = await post(url, schedule, { cookie: parent.session });
      assert.equal(set.status, 200, set.text);
      const mine = await get(url, parent.session);
      assert.equal(mine.status, 200);
      assert.deepEqual(mine.json.availability, { timezone: "Asia/Tashkent", slots: [{ day: 1, start: 900, end: 960 }, { day: 3, start: 900, end: 1020 }] });
      const listed = await get("/api/children?lang=en", parent.session);
      assert.ok(listed.json.children.some((c) => c.id === child.json.id && c.summary === "Mon 15:00–16:00; Wed 15:00–17:00 (Tashkent)"), JSON.stringify(listed.json));
      // The parent may send a copy to a specialist: "convenient time" now fits a whole week (300 characters).
      const week = "Mon 15:00–16:00, 17:00–18:00; ".repeat(10).slice(0, 300);
      const request = { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: week, comment: "" };
      const sent = await post("/api/requests", request, { cookie: parent.session });
      assert.equal(sent.status, 201, sent.text);
      assert.equal((await db.query("SELECT contact_time FROM service_requests WHERE id = $1", [sent.json.id])).rows[0].contact_time, week.trim());
      assert.equal((await post("/api/requests", { ...request, contactTime: `${week}x` }, { cookie: other.session })).status, 400);

      // Another parent, a specialist and a visitor can neither read nor change it.
      const before = await stored();
      assert.equal((await get(url, other.session)).status, 404, "other parent: unknown id");
      assert.equal((await post(url, { timezone: "Europe/Moscow", slots: [] }, { cookie: other.session })).status, 404);
      assert.equal(await del(url, other.session), 404);
      assert.ok(!JSON.stringify((await get("/api/children?lang=ru", other.session)).json).includes(child.json.id));
      assert.equal((await get(url, spec.session)).status, 403, "specialists never see a child's schedule");
      assert.equal((await post(url, schedule, { cookie: spec.session })).status, 403);
      assert.equal((await get("/api/children", spec.session)).status, 403);
      assert.equal((await get(url)).status, 401);
      assert.equal((await post(url, schedule)).status, 401);
      assert.equal((await post(url, schedule, { cookie: parent.session, origin: "https://evil.example" })).status, 403, "CSRF");
      assert.equal(await del(url, parent.session, "https://evil.example"), 403);
      assert.equal((await get("/api/children/not-a-uuid/availability", parent.session)).status, 404);
      assert.deepEqual(await stored(), before, "nothing changed");

      // Invalid input is refused with the row to fix.
      const overlap = await post(url, { timezone: "Asia/Tashkent", slots: [{ day: 2, start: "10:00", end: "12:00" }, { day: 2, start: "11:00", end: "13:00" }] }, { cookie: parent.session });
      assert.equal(overlap.status, 400);
      assert.deepEqual(overlap.json.error.issue, { code: "overlap", index: 1 });
      for (const bad of [{ timezone: "Mars/Base", slots: [] }, { timezone: "Asia/Tashkent", slots: [{ day: 8, start: "10:00", end: "11:00" }] }, { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "10:10", end: "11:00" }] }, { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "12:00", end: "11:00" }] }]) {
        assert.equal((await post(url, bad, { cookie: parent.session })).status, 400, JSON.stringify(bad));
      }
      assert.deepEqual(await stored(), before, "refused input changes nothing");

      // Change, then clear.
      assert.equal((await post(url, { timezone: "Asia/Almaty", slots: [{ day: 6, start: "10:00", end: "12:30" }] }, { cookie: parent.session })).status, 200);
      assert.deepEqual(await stored(), { availability: [{ day: 6, start: 600, end: 750 }], availability_tz: "Asia/Almaty" });
      assert.equal(await del(url, parent.session), 200);
      assert.deepEqual((await stored()).availability, []);
      // Still listed (its card can go with a request), but with no schedule there is nothing to prefill.
      assert.equal((await get("/api/children?lang=ru", parent.session)).json.children.find((c) => c.id === child.json.id)?.summary, "", "no schedule, nothing to prefill");
      assert.equal(await del(`/api/children/${child.json.id}`, parent.session), 200);
    });

    test("favourites and viewing history are the parent's own; hidden profiles cannot be added", async () => {
      const parent = await register();
      const spec = await specialist();
      const hidden = await specialist(false);
      assert.equal((await post("/api/favorites", { specialistId: spec.profileId, favorite: true }, { cookie: parent.session })).status, 200);
      assert.equal((await post("/api/favorites", { specialistId: hidden.profileId, favorite: true }, { cookie: parent.session })).status, 404);
      assert.equal((await post("/api/favorites", { specialistId: spec.profileId, favorite: true }, { cookie: spec.session })).status, 403);
      await fetch(`${BASE}/ru/specialists/${spec.profileId}`, { headers: { Cookie: parent.session } });
      const parentId = (await db.query("SELECT id FROM users WHERE email = $1", [parent.email])).rows[0].id;
      assert.ok(await eventually(async () => (await db.query("SELECT 1 FROM profile_views WHERE user_id = $1", [parentId])).rowCount === 1), "the view is recorded");
      const account = await (await fetch(`${BASE}/ru/account`, { headers: { Cookie: parent.session } })).text();
      assert.ok(account.includes(`/ru/specialists/${spec.profileId}`));
      assert.equal((await post("/api/history/clear", {}, { cookie: parent.session })).status, 200);
      assert.equal((await db.query("SELECT 1 FROM profile_views WHERE user_id = $1", [parentId])).rowCount, 0);
    });

    test("an organization is public only after a moderator approves it; renaming sends it back to review", async () => {
      const org = await register(uniq(), { role: "organization" });
      const name = `Org ${randomBytes(3).toString("hex")}`;
      const body = { name, orgType: "school", city: "tashkent", description: "We teach", phone: "+998 71 123 45 67", website: "https://example.org", publicEmail: "info@example.org", status: "approved" };
      const saved = await post("/api/organization", body, { cookie: org.session });
      assert.equal(saved.status, 200, saved.text);
      assert.equal(saved.json.status, "draft", "the status never comes from the body");
      assert.equal((await post("/api/organization", { ...body, website: "javascript:alert(1)" }, { cookie: org.session })).status, 400);
      const parent = await register();
      assert.equal((await post("/api/organization", body, { cookie: parent.session })).status, 403);
      const orgId = (await db.query("SELECT id FROM organizations WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [org.email])).rows[0].id;
      const catalog = async () => (await (await fetch(`${BASE}/ru/organizations?q=${encodeURIComponent(name)}`, { headers: { Cookie: parent.session } })).text()).includes(`/ru/organizations/${orgId}`);
      assert.equal(await catalog(), false, "a draft is not listed");
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/organizations/${orgId}`, { headers: { Cookie: parent.session } })), "nor shown");

      assert.equal((await post("/api/organization/submit", {}, { cookie: org.session })).status, 200);
      const mod = await register();
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [mod.email]);
      assert.equal((await post(`/api/moderation/organizations/${orgId}`, { action: "approve" }, { cookie: parent.session })).status, 404);
      assert.equal((await post(`/api/moderation/organizations/${orgId}`, { action: "reject", reason: " " }, { cookie: mod.session })).status, 400);
      assert.equal((await post(`/api/moderation/organizations/${orgId}`, { action: "approve" }, { cookie: mod.session })).status, 200);
      assert.equal(await catalog(), true, "approved organizations are listed");
      const notice = await db.query("SELECT kind, status FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = $1)", [org.email]);
      assert.deepEqual(notice.rows, [{ kind: "organization_decision", status: "approved" }]);

      // Renaming through the cabinet or the onboarding form both go back to review.
      assert.equal((await post("/api/organization", { ...body, description: "Updated" }, { cookie: org.session })).json.status, "approved", "other edits go live");
      assert.equal((await post("/api/profile/onboarding", { name: `${name} Renamed`, orgType: "school", city: "tashkent" }, { cookie: org.session })).status, 200);
      assert.equal((await db.query("SELECT status FROM organizations WHERE id = $1", [orgId])).rows[0].status, "pending");
      assert.equal(await catalog(), false);

      assert.equal((await post(`/api/moderation/organizations/${orgId}`, { action: "block", reason: "Fake" }, { cookie: mod.session })).status, 200);
      assert.equal((await post("/api/organization", body, { cookie: org.session })).status, 403, "a blocked profile is locked");
      assert.equal((await post("/api/profile/onboarding", { name, orgType: "school", city: "tashkent" }, { cookie: org.session })).status, 409);
      const audit = await db.query("SELECT action FROM audit_events WHERE details ->> 'organization_id' = $1 ORDER BY id", [orgId]);
      assert.deepEqual(audit.rows.map((r) => r.action), ["organization.approved", "organization.blocked"]);
    });

    test("organization pages need a session; moderation pages are for staff", async () => {
      for (const path of ["/ru/organizations", "/ru/organization", "/ru/moderation/organizations"]) {
        const res = await fetch(BASE + path, { redirect: "manual" });
        assert.ok([303, 307, 308].includes(res.status) || (res.status === 200 && (await res.text()).includes("/ru/login")), `${path} -> ${res.status}`);
      }
      const parent = await register();
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/moderation/organizations`, { headers: { Cookie: parent.session } })));
      for (const v of ["' OR 1=1--", "%", "a".repeat(500)]) {
        const res = await fetch(`${BASE}/ru/organizations?q=${encodeURIComponent(v)}&city=${encodeURIComponent(v)}&type=${encodeURIComponent(v)}&page=${encodeURIComponent(v)}`, { headers: { Cookie: parent.session } });
        assert.ok(res.status < 500, v.slice(0, 10));
      }
    });
  });

  describe("regular lessons and the diary", () => {
    /** Any method, JSON body, same origin; never follows redirects. */
    async function call(method, path, { cookie, body } = {}) {
      const res = await fetch(BASE + path, {
        method,
        redirect: "manual",
        headers: { Origin: BASE, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // a page
      }
      return { status: res.status, json, text };
    }
    const MON_15_18 = { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "15:00", end: "18:00" }] };
    const MON_16_19 = { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "16:00", end: "19:00" }] };
    const notices = async (email, kind) =>
      (await db.query("SELECT entity_id FROM notifications WHERE user_id = (SELECT id FROM users WHERE email = $1) AND kind = $2", [email, kind])).rows;

    async function specialistWithTime() {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      const set = await post("/api/profile/availability", MON_15_18, { cookie: spec.session });
      assert.equal(set.status, 200, set.text);
      return { ...spec, profileId: rows[0].id };
    }
    async function parentWithChild(schedule = MON_16_19) {
      const parent = await register();
      const child = await post("/api/children", { label: "Sun", birthYear: new Date().getUTCFullYear() - 6, directions: [] }, { cookie: parent.session });
      assert.equal(child.status, 201, child.text);
      assert.equal((await post(`/api/children/${child.json.id}/availability`, schedule, { cookie: parent.session })).status, 200);
      return { ...parent, childId: child.json.id };
    }
    async function acceptedRequest(spec, parent, { accept = true } = {}) {
      const body = { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: "", comment: "" };
      const created = await post("/api/requests", body, { cookie: parent.session });
      assert.equal(created.status, 201, created.text);
      if (accept) assert.equal((await post(`/api/requests/${created.json.id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);
      return created.json.id;
    }
    const book = (requestId, cookie, childId, start = "16:00", end = "17:00") =>
      post(`/api/requests/${requestId}/lessons`, { childId, subject: "Speech sounds", slots: [{ day: 1, start, end }] }, { cookie });

    test("only a specialist sets their own free time", async () => {
      const spec = await specialistWithTime();
      const mine = await call("GET", "/api/profile/availability", { cookie: spec.session });
      assert.equal(mine.status, 200);
      assert.deepEqual(mine.json.availability, { timezone: "Asia/Tashkent", slots: [{ day: 1, start: 900, end: 1080 }] });
      const parent = await register();
      assert.equal((await post("/api/profile/availability", MON_15_18, { cookie: parent.session })).status, 403);
      assert.equal((await post("/api/profile/availability", MON_15_18)).status, 401);
      assert.equal((await post("/api/profile/availability", MON_15_18, { cookie: spec.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await post("/api/profile/availability", { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "15:15", end: "16:00" }] }, { cookie: spec.session })).status, 400);
    });

    test("booking: only the requesting parent, only after acceptance, only inside the common free time, never twice", async () => {
      const spec = await specialistWithTime();
      const parent = await parentWithChild();
      const stranger = await parentWithChild();
      const requestId = await acceptedRequest(spec, parent, { accept: false });

      assert.equal((await call("GET", `/api/requests/${requestId}/lessons`, { cookie: parent.session })).status, 404, "not before acceptance");
      assert.equal((await book(requestId, parent.session, parent.childId)).status, 409, "not before acceptance");
      assert.equal((await post(`/api/requests/${requestId}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);

      const ctx = await call("GET", `/api/requests/${requestId}/lessons`, { cookie: parent.session });
      assert.equal(ctx.status, 200, ctx.text);
      assert.deepEqual(ctx.json.children[0].windows, [{ day: 1, start: 960, end: 1080 }], "Mon 16:00–18:00 is common");
      assert.equal((await call("GET", `/api/requests/${requestId}/lessons`, { cookie: stranger.session })).status, 404);
      assert.equal((await call("GET", `/api/requests/${requestId}/lessons`, { cookie: spec.session })).status, 403);

      assert.equal((await book(requestId, stranger.session, stranger.childId)).status, 404, "another parent cannot book on this request");
      assert.equal((await book(requestId, parent.session, stranger.childId)).status, 404, "nor for another family's child");
      assert.equal((await book(requestId, spec.session, parent.childId)).status, 403);
      assert.equal((await book(requestId, parent.session, parent.childId, "15:00", "16:00")).status, 409, "15:00 is outside the child's time");
      assert.equal((await book(requestId, parent.session, parent.childId, "16:00", "16:15")).status, 400);

      const ok = await book(requestId, parent.session, parent.childId);
      assert.equal(ok.status, 201, ok.text);
      assert.equal((await book(requestId, parent.session, parent.childId, "17:00", "18:00")).status, 409, "one active series per request");
      assert.deepEqual((await notices(spec.email, "lesson_booked")).map((n) => n.entity_id), [ok.json.id]);

      // Another family wants the same specialist at the same hour: the booked hour is no longer offered or bookable.
      const other = await parentWithChild();
      const otherRequest = await acceptedRequest(spec, other);
      const otherCtx = await call("GET", `/api/requests/${otherRequest}/lessons`, { cookie: other.session });
      assert.deepEqual(otherCtx.json.children[0].windows, [{ day: 1, start: 1020, end: 1080 }]);
      assert.equal((await book(otherRequest, other.session, other.childId)).status, 409);
      const held = await db.query("SELECT count(*)::int AS n FROM lesson_slot_holds WHERE specialist_profile_id = $1", [spec.profileId]);
      assert.equal(held.rows[0].n, 2, "two 30-minute cells held");

      // Concurrent attempts for the last free hour: exactly one wins.
      const [a, b] = await Promise.all([book(otherRequest, other.session, other.childId, "17:00", "18:00"), book(otherRequest, other.session, other.childId, "17:00", "18:00")]);
      assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    });

    test("lesson pages and the diary are visible to the two sides only; only the specialist writes", async () => {
      const spec = await specialistWithTime();
      const parent = await parentWithChild();
      const strangerParent = await parentWithChild();
      const strangerSpec = await specialistWithTime();
      const requestId = await acceptedRequest(spec, parent);
      const series = (await book(requestId, parent.session, parent.childId)).json.id;

      for (const who of [parent, spec]) assert.equal((await call("GET", `/ru/lessons/${series}`, { cookie: who.session })).status, 200);
      for (const who of [strangerParent, strangerSpec]) {
        // A streamed page answers 200 with the not-found page once rendering started (as for request pages).
        for (const page of [`/ru/lessons/${series}`, `/ru/diary/${series}`]) {
          const res = await call("GET", page, { cookie: who.session });
          assert.ok(res.status === 404 || (res.status === 200 && res.text.includes("This page could not be found")), `${page}: ${res.status}`);
          assert.ok(!res.text.includes("Speech sounds"), "nothing of the series leaks");
        }
        assert.equal((await call("GET", `/api/diary/${series}`, { cookie: who.session })).status, 404);
      }
      const card = await call("GET", `/ru/lessons/${series}`, { cookie: spec.session });
      assert.ok(!card.text.includes("+998901234567"), "no phone on the student card");

      const entry = { lessonDate: new Date().toISOString().slice(0, 10), topic: "Sound R", homework: "Practice 5 minutes", grade: 5, comment: "Great effort" };
      assert.equal((await post(`/api/diary/${series}`, entry, { cookie: parent.session })).status, 403, "the parent reads, does not write");
      assert.equal((await post(`/api/diary/${series}`, entry, { cookie: strangerSpec.session })).status, 404);
      assert.equal((await post(`/api/diary/${series}`, entry, { cookie: strangerParent.session })).status, 404);
      assert.equal((await post(`/api/diary/${series}`, entry)).status, 401);
      const created = await post(`/api/diary/${series}`, entry, { cookie: spec.session });
      assert.equal(created.status, 201, created.text);
      assert.equal((await post(`/api/diary/${series}`, { ...entry, topic: "Sound R, again" }, { cookie: spec.session })).status, 200, "same date edits");
      assert.equal((await post(`/api/diary/${series}`, { ...entry, grade: 7 }, { cookie: spec.session })).status, 400);

      const read = await call("GET", `/api/diary/${series}`, { cookie: parent.session });
      assert.equal(read.status, 200);
      assert.deepEqual(read.json.entries.map((e) => [e.topic, e.grade]), [["Sound R, again", 5]]);
      assert.equal((await notices(parent.email, "diary_entry")).length, 1, "the parent hears about a new entry once");

      const del = (cookie) => call("DELETE", `/api/diary/${series}/entries/${created.json.id}`, { cookie });
      assert.equal((await del(parent.session)).status, 403);
      assert.equal((await del(strangerSpec.session)).status, 404);
      assert.equal((await del(spec.session)).status, 200);
      assert.equal((await del(spec.session)).status, 404);
    });

    test("cancelling: either side, never a stranger; the time is freed; the diary becomes read-only", async () => {
      const spec = await specialistWithTime();
      const parent = await parentWithChild();
      const stranger = await parentWithChild();
      const requestId = await acceptedRequest(spec, parent);
      const series = (await book(requestId, parent.session, parent.childId)).json.id;

      assert.equal((await post(`/api/lessons/${series}/cancel`, {}, { cookie: stranger.session })).status, 404);
      assert.equal((await post(`/api/lessons/${series}/cancel`, {}, { cookie: spec.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await post(`/api/lessons/${series}/cancel`, {}, { cookie: parent.session })).status, 200);
      assert.equal((await post(`/api/lessons/${series}/cancel`, {}, { cookie: spec.session })).status, 409, "already cancelled");
      assert.deepEqual((await notices(spec.email, "lesson_cancelled")).map((n) => n.entity_id), [series]);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM lesson_slot_holds WHERE series_id = $1", [series])).rows[0].n, 0);
      const entry = { lessonDate: new Date().toISOString().slice(0, 10), topic: "t" };
      assert.equal((await post(`/api/diary/${series}`, entry, { cookie: spec.session })).status, 409);

      // The freed hour can be booked again; ending the request ends the lessons too.
      const again = await book(requestId, parent.session, parent.childId);
      assert.equal(again.status, 201, again.text);
      assert.equal((await post(`/api/requests/${requestId}/status`, { action: "cancel" }, { cookie: parent.session })).status, 200);
      const { rows } = await db.query("SELECT status FROM lesson_series WHERE id = $1", [again.json.id]);
      assert.equal(rows[0].status, "cancelled");
      assert.equal((await db.query("SELECT count(*)::int AS n FROM lesson_slot_holds WHERE series_id = $1", [again.json.id])).rows[0].n, 0);
    });

    test("start pages: the specialist sees the week of lessons, the parent sees the lessons above the catalog", async () => {
      const spec = await specialistWithTime();
      const parent = await parentWithChild();
      const requestId = await acceptedRequest(spec, parent);
      const series = (await book(requestId, parent.session, parent.childId)).json.id;
      const specHome = await call("GET", "/ru", { cookie: spec.session });
      assert.equal(specHome.status, 200);
      assert.ok(specHome.text.includes(`/ru/lessons/${series}`), "the lesson links to the student card");
      assert.ok(specHome.text.includes(`/ru/requests/${requestId}#chat`), "and to the chat");
      const parentHome = await call("GET", "/ru", { cookie: parent.session });
      assert.equal(parentHome.status, 200);
      assert.ok(parentHome.text.includes(`/ru/lessons/${series}`));
      const stranger = await specialistWithTime();
      assert.ok(!(await call("GET", "/ru", { cookie: stranger.session })).text.includes(series), "nobody else's lessons");
    });
  });

  describe("specialist accounts and the catalog", () => {
    test("specialists are sent to their cabinet instead of the specialist catalog", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      for (const path of ["/ru", "/ru/specialists", "/ru/specialists?category=tutor&page=2"]) {
        const res = await fetch(BASE + path, { redirect: "manual", headers: { Cookie: spec.session } });
        const body = res.status === 200 ? await res.text() : "";
        assert.ok(
          ([303, 307, 308].includes(res.status) && (res.headers.get("location") ?? "").includes("/ru/account")) || body.includes("/ru/account\""),
          `${path} -> ${res.status}`,
        );
        assert.ok(!body.includes("Найдено:"), `${path}: no catalog results`);
      }
      const parent = await register();
      const res = await fetch(`${BASE}/ru/specialists`, { redirect: "manual", headers: { Cookie: parent.session } });
      assert.equal(res.status, 200, "parents still see the catalog");
    });
  });

  describe("search, 404 pages and abuse limits", () => {
    test("a query matches every word, in either script, and puts the name match first", async () => {
      const spec = await register(uniq(), { role: "specialist" });
      const tail = randomBytes(4).toString("hex");
      const p = { displayName: `Алия Zq${tail}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      const parent = await register();
      const find = async (q) => {
        const html = await (await fetch(`${BASE}/ru/specialists?q=${encodeURIComponent(q)}&verified=0`, { headers: { Cookie: parent.session } })).text();
        return html.includes(`/ru/specialists/${rows[0].id}`);
      };
      assert.equal(await find(`Алия Zq${tail}`), true, "both words, same script");
      assert.equal(await find(`zq${tail} алия`), true, "word order does not matter");
      assert.equal(await find(`aliya zq${tail}`), true, "Latin spelling of a Cyrillic name");
      assert.equal(await find(`Алия Zq${tail} несуществующее`), false, "every word must match");
      for (const hostile of ["' OR 1=1--", "%", "_", "\\", "a b c d e f g h i j k l"]) {
        const res = await fetch(`${BASE}/ru/specialists?q=${encodeURIComponent(hostile)}`, { headers: { Cookie: parent.session } });
        assert.ok(res.status < 500, hostile);
      }
    });

    test("catalog addresses with empty or unknown parameters are replaced once by the short one, without loops", async () => {
      const parent = await register();
      const go = async (qs) => (await fetch(`${BASE}/ru/specialists${qs}`, { headers: { Cookie: parent.session } })).text();
      const target = (html) => html.match(/NEXT_REDIRECT;replace;([^;]*);/)?.[1] ?? null;
      assert.equal(target(await go("?q=&city=&age=&verified=0&verified=1&sort=popular&utm_source=x")), "/ru/specialists");
      assert.equal(target(await go("?category=tutor&city=&format=")), "/ru/specialists?category=tutor");
      assert.equal(target(await go("?q=a++b")), "/ru/specialists?q=a+b", "spaces are normalised");
      for (const clean of ["", "?category=tutor", "?q=%D0%BB%D0%BE%D0%B3%D0%BE%D0%BF%D0%B5%D0%B4+%D0%90%D0%BB%D0%B8%D1%8F&sort=rating&page=2", "?verified=0"]) {
        assert.equal(target(await go(clean)), null, `${clean} is already short`);
      }
    });

    test("an unknown address under a language answers 404 and is not indexed", async () => {
      const res = await fetch(`${BASE}/uz/no-such-page-${randomBytes(3).toString("hex")}`);
      assert.equal(res.status, 404);
      assert.match(await res.text(), /noindex/);
    });

    test("catalog searches are limited per user", async () => {
      const parent = await register();
      const id = (await db.query("SELECT id FROM users WHERE email = $1", [parent.email])).rows[0].id;
      const fetchPage = async () => (await fetch(`${BASE}/ru/specialists?q=logoped`, { headers: { Cookie: parent.session } })).text();
      assert.ok((await fetchPage()).includes("Найдено"), "normal use works");
      await db.query("INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 120, now() + interval '1 minute') ON CONFLICT (key) DO UPDATE SET count = 120, reset_at = now() + interval '1 minute'", [`catalog:user:${id}`]);
      const limited = await fetchPage();
      assert.ok(limited.includes("Не удалось загрузить каталог") && !limited.includes("Найдено"), "over the limit the list is not served");
      await db.query("DELETE FROM rate_limits WHERE key = $1", [`catalog:user:${id}`]);
      assert.ok((await fetchPage()).includes("Найдено"), "and recovers when the window is over");
    });

    test("saving a profile name is rate limited", async () => {
      const r = await register();
      const id = (await db.query("SELECT id FROM users WHERE email = $1", [r.email])).rows[0].id;
      await db.query("INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 60, now() + interval '1 hour')", [`account-name:user:${id}`]);
      assert.equal((await post("/api/profile/account", { displayName: "Name" }, { cookie: r.session })).status, 429);
    });
  });

  describe("account settings", () => {
    test("the name can be changed for the own account only; other fields are ignored", async () => {
      const r = await register();
      const other = await register();
      const res = await post("/api/profile/account", { displayName: "  New   Name ", role: "admin", email: other.email, id: "x" }, { cookie: r.session });
      assert.equal(res.status, 200);
      const { rows } = await db.query("SELECT display_name, role, email FROM users WHERE email = ANY($1) ORDER BY email = $2 DESC", [[r.email, other.email], r.email]);
      assert.deepEqual(rows[0], { display_name: "New Name", role: "parent", email: r.email });
      assert.equal(rows[1].display_name, "Test", "another account is untouched");
      assert.equal((await post("/api/profile/account", { displayName: "a\u0000b" }, { cookie: r.session })).status, 400);
      assert.equal((await post("/api/profile/account", { displayName: "x".repeat(81) }, { cookie: r.session })).status, 400);
      assert.equal((await post("/api/profile/account", { displayName: "x" })).status, 401);
    });

    test("changing the password needs the current one and signs out every other device", async () => {
      const r = await register();
      const second = await post("/api/auth/login", { email: r.email, password: PASSWORD });
      assert.ok(second.session);
      const NEW = "another long passphrase here";
      const wrong = await post("/api/auth/password/change", { currentPassword: "not the password", newPassword: NEW }, { cookie: r.session });
      assert.equal(wrong.status, 403);
      assert.equal(wrong.json?.error?.code, "invalid_credentials");
      assert.equal((await post("/api/auth/password/change", { currentPassword: PASSWORD, newPassword: "1234567890" }, { cookie: r.session })).json?.error?.code, "common_password");
      assert.equal((await post("/api/auth/password/change", { currentPassword: PASSWORD, newPassword: NEW })).status, 401, "a session is required");

      const ok = await post("/api/auth/password/change", { currentPassword: PASSWORD, newPassword: NEW }, { cookie: r.session });
      assert.equal(ok.status, 200, ok.text);
      assert.ok(ok.session && ok.session !== r.session, "this browser gets a fresh session");
      const me = (cookie) => fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookie } }).then((x) => x.status);
      assert.equal(await me(second.session), 401, "other devices are signed out");
      assert.equal(await me(r.session), 401, "the old session id is gone too");
      assert.equal(await me(ok.session), 200);
      assert.equal((await post("/api/auth/login", { email: r.email, password: PASSWORD })).status, 401);
      assert.equal((await post("/api/auth/login", { email: r.email, password: NEW })).status, 200);
    });

    test("password-change guesses are rate limited per account", async () => {
      await resetLimits();
      const r = await register();
      const codes = [];
      for (let i = 0; i < 7; i++) codes.push((await post("/api/auth/password/change", { currentPassword: `wrong guess ${i}`, newPassword: "irrelevant passphrase" }, { cookie: r.session })).status);
      assert.ok(codes.includes(429), codes.join(","));
    });

    test("settings and profile pages require a session", async () => {
      for (const p of ["/ru/settings"]) {
        const res = await fetch(BASE + p, { redirect: "manual" });
        assert.ok([303, 307, 308].includes(res.status) || (res.status === 200 && (await res.text()).includes("/ru/login")), `${p} -> ${res.status}`);
      }
    });
  });

  describe("search parameters", () => {
    test("hostile filter values never produce a server error or leak SQL", async () => {
      const r = await register();
      const hostile = ["' OR 1=1--", "%", "_", "\\", "%27%20UNION%20SELECT%20password_hash%20FROM%20users--", "a".repeat(5000), "../../etc/passwd", "\u0000", "{{7*7}}", "${7*7}"];
      for (const v of hostile) {
        const res = await fetch(`${BASE}/ru/specialists?q=${encodeURIComponent(v)}&city=${encodeURIComponent(v)}&category=${encodeURIComponent(v)}&page=${encodeURIComponent(v)}&sort=${encodeURIComponent(v)}`, { headers: { Cookie: r.session } });
        assert.ok(res.status < 500, `${v.slice(0, 20)} -> ${res.status}`);
        const html = await res.text();
        assert.ok(!/scrypt\$|syntax error|pg_catalog|stack trace/i.test(html), v.slice(0, 20));
      }
    });
  });

  describe("OAuth and Telegram", () => {
    test("Google: a link cannot record consent; only a same-origin form POST can", async () => {
      const readPending = (res) => {
        const raw = (res.headers.getSetCookie?.() ?? []).find((c) => /^(__Host-)?google_oauth=./.test(c));
        return raw ? JSON.parse(decodeURIComponent(raw.split(";")[0].replace(/^(__Host-)?google_oauth=/, ""))) : null;
      };
      const viaLink = await fetch(`${BASE}/api/auth/google?lang=ru&role=specialist&consent=1`, { redirect: "manual" });
      const linkState = readPending(viaLink);
      if (linkState) assert.equal(linkState.consent, false, "GET must never carry consent");

      const form = (origin) =>
        fetch(`${BASE}/api/auth/google`, {
          method: "POST",
          redirect: "manual",
          headers: { "Content-Type": "application/x-www-form-urlencoded", ...(origin ? { Origin: origin } : {}) },
          body: new URLSearchParams({ lang: "ru", role: "specialist", consent: "1", next: "/ru/onboarding" }),
        });
      for (const origin of [null, "https://evil.example"]) {
        const res = await form(origin);
        assert.equal(res.status, 303);
        assert.match(res.headers.get("location") ?? "", /\/register\?error=forbidden_origin/);
        assert.equal(readPending(res), null, "no OAuth state for a cross-site post");
      }
      const accepted = await form(BASE);
      assert.equal(accepted.status, 303);
      const state = readPending(accepted);
      if (state) assert.equal(state.consent, true);
    });

    test("Google start never carries an off-site redirect target", async () => {
      const res = await fetch(`${BASE}/api/auth/google?lang=ru&role=parent&next=${encodeURIComponent("//evil.example/x")}`, { redirect: "manual" });
      assert.ok([302, 307].includes(res.status));
      const loc = res.headers.get("location") ?? "";
      assert.ok(!loc.includes("evil.example"));
      const cookie = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("google_oauth="));
      if (cookie) {
        const json = JSON.parse(decodeURIComponent(cookie.split(";")[0].slice("google_oauth=".length)));
        assert.ok(!String(json.next).includes("evil.example"));
        assert.match(cookie, /HttpOnly/i);
        assert.ok(json.state.length >= 20 && json.verifier.length >= 40);
        assert.match(loc, /code_challenge_method=S256/);
      }
    });

    test("Google callback rejects a missing or wrong state", async () => {
      for (const q of ["", "?code=x&state=y", "?error=access_denied"]) {
        const res = await fetch(`${BASE}/api/auth/google/callback${q}`, { redirect: "manual" });
        assert.ok([302, 307].includes(res.status));
        const loc = res.headers.get("location") ?? "";
        assert.match(loc, /\/login\?error=/);
        assert.equal((res.headers.getSetCookie?.() ?? []).some((c) => /^(__Host-)?session=[^;]+/.test(c) && !/session=;/.test(c)), false);
      }
    });

    test("forged and replayed Telegram payloads are rejected", async () => {
      await resetLimits();
      const forged = { id: 1, first_name: "Evil", auth_date: Math.floor(Date.now() / 1000), hash: "0".repeat(64) };
      const r = await post("/api/auth/telegram", { auth: forged, consent: true });
      assert.ok([401, 501].includes(r.status), String(r.status));
      assert.equal(r.session, undefined);
      const extra = await post("/api/auth/telegram", { auth: { ...forged, is_admin: true }, consent: true });
      assert.ok([401, 501].includes(extra.status));
    });
  });

  describe("individual role (ADR 0011)", () => {
    /** Any method, JSON body, same origin unless told otherwise; never follows redirects. */
    async function call(method, path, { cookie, body, origin = BASE } = {}) {
      const res = await fetch(BASE + path, {
        method,
        redirect: "manual",
        headers: { Origin: origin, ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        // a page
      }
      return { status: res.status, json, text };
    }
    const MON_15_18 = { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "15:00", end: "18:00" }] };
    const individual = () => register(uniq(), { role: "individual" });
    const looksMissing = async (res) => res.status === 404 || (res.status === 200 && (await res.text()).includes("This page could not be found"));

    async function specialistWithTime() {
      const spec = await register(uniq(), { role: "specialist" });
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      assert.equal((await post("/api/profile/availability", MON_15_18, { cookie: spec.session })).status, 200);
      return { ...spec, profileId: rows[0].id };
    }
    async function sendRequest(spec, client) {
      const body = { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: "", comment: "" };
      const created = await post("/api/requests", body, { cookie: client.session });
      assert.equal(created.status, 201, created.text);
      return created.json.id;
    }
    const accept = async (spec, id) => assert.equal((await post(`/api/requests/${id}/status`, { action: "accept" }, { cookie: spec.session })).status, 200);
    const book = (id, cookie, childId, start = "16:00", end = "17:00") => post(`/api/requests/${id}/lessons`, { childId, subject: "Reading", slots: [{ day: 1, start, end }] }, { cookie });

    test("sign-up as an individual works; staff roles stay unassignable; onboarding stores only a city", async () => {
      const r = await individual();
      assert.equal(r.status, 201, r.text);
      assert.ok(r.session);
      assert.equal((await db.query("SELECT role FROM users WHERE email = $1", [r.email])).rows[0].role, "individual");
      for (const role of ["moderator", "admin", "Individual", "individual "]) {
        assert.equal((await startSignup(uniq(), { role })).status, 400, role);
      }
      const onb = await post("/api/profile/onboarding", { city: "tashkent", diagnosis: "x", role: "admin" }, { cookie: r.session });
      assert.equal(onb.status, 200, onb.text);
      const row = (await db.query("SELECT role, city, onboarding_completed_at IS NOT NULL AS done FROM users WHERE email = $1", [r.email])).rows[0];
      assert.deepEqual(row, { role: "individual", city: "tashkent", done: true }, "the role in the body is ignored");
    });

    test("an individual has no child records and no staff pages", async () => {
      const r = await individual();
      assert.equal((await call("GET", "/api/children", { cookie: r.session })).status, 403);
      assert.equal((await post("/api/children", { label: "X", birthYear: new Date().getUTCFullYear() - 6, directions: [] }, { cookie: r.session })).status, 403);
      assert.equal((await post("/api/profile/availability", MON_15_18, { cookie: r.session })).status, 403, "not a specialist");
      assert.equal((await post("/api/profile/child-needs", { needs: [] }, { cookie: r.session })).status, 403);
      for (const page of ["/ru/admin/users", "/ru/moderation/organizations", "/ru/moderation/complaints"]) {
        assert.ok(await looksMissing(await fetch(`${BASE}${page}`, { headers: { Cookie: r.session }, redirect: "manual" })), page);
      }
    });

    test("requests, favourites and complaints work for an individual, only on their own objects", async () => {
      const spec = await specialistWithTime();
      const me = await individual();
      const stranger = await individual();
      const id = await sendRequest(spec, me);
      const myId = (await db.query("SELECT id FROM users WHERE email = $1", [me.email])).rows[0].id;
      assert.equal((await db.query("SELECT parent_user_id FROM service_requests WHERE id = $1", [id])).rows[0].parent_user_id, myId);
      // Horizontal: another individual cannot act on, read or chat in someone else's request.
      assert.equal((await post(`/api/requests/${id}/status`, { action: "cancel" }, { cookie: stranger.session })).status, 404);
      assert.ok(await looksMissing(await fetch(`${BASE}/ru/requests/${id}`, { headers: { Cookie: stranger.session } })));
      await accept(spec, id);
      assert.equal((await call("GET", `/api/requests/${id}/messages`, { cookie: stranger.session })).status, 404);
      assert.equal((await call("GET", `/api/requests/${id}/lessons`, { cookie: stranger.session })).status, 404);
      const sent = await post(`/api/requests/${id}/messages`, { body: "Hello" }, { cookie: me.session });
      assert.ok([200, 201].includes(sent.status), sent.text);
      // The specialist sees a neutral "for themself" label, nothing else about the person.
      const page = await (await fetch(`${BASE}/ru/requests/${id}`, { headers: { Cookie: spec.session } })).text();
      assert.ok(page.includes("Для себя (взрослый)"), "label for the specialist");
      assert.ok(!page.includes("Мне трудно говорить"), "no notes about needs");

      assert.equal((await post("/api/favorites", { specialistId: spec.profileId, favorite: true }, { cookie: me.session })).status, 200);
      assert.equal((await post("/api/history/clear", {}, { cookie: me.session })).status, 200);
      const complaint = { target: "specialist_profile", targetId: spec.profileId, reason: "spam", body: "" };
      assert.equal((await post("/api/complaints", complaint, { cookie: me.session })).status, 201);
    });

    test("lessons for themself: no child id, inside the specialist's time, never twice at the same time", async () => {
      const spec = await specialistWithTime();
      const spec2 = await specialistWithTime();
      const me = await individual();
      const parent = await register();
      const a = await sendRequest(spec, me);
      const b = await sendRequest(spec2, me);
      const p = await sendRequest(spec2, parent);
      await accept(spec, a);
      await accept(spec2, b);
      await accept(spec2, p);

      const ctx = await call("GET", `/api/requests/${a}/lessons`, { cookie: me.session });
      assert.equal(ctx.status, 200, ctx.text);
      assert.equal(ctx.json.children.length, 1);
      assert.equal(ctx.json.children[0].id, "self");
      assert.deepEqual(ctx.json.children[0].windows, [{ day: 1, start: 900, end: 1080 }], "the specialist's free time");

      assert.equal((await book(a, me.session, "00000000-0000-4000-8000-000000000000")).status, 400, "an individual cannot book for a child id");
      assert.equal((await book(p, parent.session, "self")).status, 400, "a parent cannot book for 'self'");
      assert.equal((await book(a, me.session, "self", "18:00", "19:00")).status, 409, "outside the specialist's time");
      const ok = await book(a, me.session, "self");
      assert.equal(ok.status, 201, ok.text);
      const series = (await db.query("SELECT child_id FROM lesson_series WHERE id = $1", [ok.json.id])).rows[0];
      assert.equal(series.child_id, null);
      assert.equal((await book(b, me.session, "self")).status, 409, "the person is already booked at that time");
      assert.equal((await book(b, me.session, "self", "17:00", "18:00")).status, 201, "another time is fine");

      // Horizontal: the series and the diary belong to the two sides only.
      const stranger = await individual();
      assert.equal((await post(`/api/lessons/${ok.json.id}/cancel`, {}, { cookie: stranger.session })).status, 404);
      assert.equal((await call("GET", `/api/diary/${ok.json.id}`, { cookie: stranger.session })).status, 404);
      assert.equal((await call("GET", `/api/diary/${ok.json.id}`, { cookie: me.session })).status, 200);
      assert.equal((await post(`/api/lessons/${ok.json.id}/cancel`, {}, { cookie: me.session })).status, 200);
    });

    test("notes about needs: own only, consent required, deletable, invisible to everyone else", async () => {
      const me = await individual();
      const parent = await register();
      const spec = await register(uniq(), { role: "specialist" });
      const org = await register(uniq(), { role: "organization" });
      const url = "/api/profile/self-needs";
      assert.deepEqual((await call("GET", url, { cookie: me.session })).json.needs, []);
      assert.equal((await call("GET", url)).status, 401);
      // Every person may keep own notes (ADR 0013); an organization account has none.
      assert.equal((await call("GET", url, { cookie: org.session })).status, 403);
      assert.equal((await post(url, { needs: ["pace"], consent: true }, { cookie: org.session })).status, 403);
      for (const other of [parent, spec]) {
        assert.deepEqual((await call("GET", url, { cookie: other.session })).json.needs, [], "nobody sees someone else's notes");
      }
      assert.equal((await post(url, { needs: ["pace"] }, { cookie: me.session })).status, 400, "no consent");
      assert.equal((await post(url, { needs: ["other"], consent: true }, { cookie: me.session })).status, 400, "no free text");
      assert.equal((await post(url, { needs: ["pace"], consent: true }, { cookie: me.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await post(url, { needs: ["speech", "pace"], consent: true }, { cookie: me.session })).status, 200);
      for (const other of [parent, spec]) assert.deepEqual((await call("GET", url, { cookie: other.session })).json.needs, [], "still own notes only");
      const row = (await db.query("SELECT needs, needs_consent_version, needs_consent_at IS NOT NULL AS consented FROM individual_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [me.email])).rows[0];
      assert.deepEqual(row, { needs: ["speech", "pace"], needs_consent_version: "2026-12-draft", consented: true });
      // The database itself refuses notes without a consent.
      await assert.rejects(db.query("UPDATE individual_profiles SET needs_consent_at = NULL WHERE user_id = (SELECT id FROM users WHERE email = $1)", [me.email]));
      assert.equal((await call("DELETE", url, { cookie: me.session })).status, 200);
      assert.equal((await db.query("SELECT 1 FROM individual_profiles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [me.email])).rows.length, 0, "deleted with the consent");
    });

    test("accessibility settings follow the account; visitors and other origins cannot write them", async () => {
      const me = await individual();
      const url = "/api/profile/a11y";
      assert.deepEqual((await call("GET", url)).json, { ok: true, signedIn: false, prefs: null });
      const prefs = { text: "xlarge", contrast: "dark", motion: true, links: true };
      assert.equal((await post(url, prefs)).status, 401);
      assert.equal((await post(url, prefs, { cookie: me.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await post(url, { ...prefs, text: "huge" }, { cookie: me.session })).status, 400);
      assert.equal((await post(url, { ...prefs, extra: "<script>" }, { cookie: me.session })).status, 400);
      assert.equal((await post(url, prefs, { cookie: me.session })).status, 200);
      assert.deepEqual((await call("GET", url, { cookie: me.session })).json, { ok: true, signedIn: true, prefs });
      const other = await register();
      assert.deepEqual((await call("GET", url, { cookie: other.session })).json.prefs, null, "another account's settings are its own");
    });
  });

  describe("multiple roles (ADR 0013)", () => {
    const idOf = async (email) => (await db.query("SELECT id FROM users WHERE email = $1", [email])).rows[0].id;
    const rolesOf = async (email) => (await db.query("SELECT array_agg(role::text ORDER BY role) AS r FROM user_roles WHERE user_id = (SELECT id FROM users WHERE email = $1)", [email])).rows[0].r ?? [];
    const kindOf = async (email) => (await db.query("SELECT account_kind::text AS k, role::text AS legacy FROM users WHERE email = $1", [email])).rows[0];
    const setRoles = (roles, cookie, extra = {}) => post("/api/profile/roles", { roles, ...extra }, { cookie });
    const person = (roles) => register(uniq(), { role: undefined, roles });

    async function published(roles = ["specialist"]) {
      const spec = await person(roles);
      assert.equal(spec.status, 201, spec.text);
      const p = { displayName: `Spec ${randomBytes(3).toString("hex")}`, category: await categorySlug(), headline: "Hello", city: "tashkent", formats: ["online"], experienceYears: 3, priceFrom: 100000, priceTo: 200000, ageMin: 3, ageMax: 12 };
      assert.equal((await post("/api/profile/onboarding", p, { cookie: spec.session })).status, 200);
      const { rows } = await db.query("UPDATE specialist_profiles SET verification_status = 'confirmed', is_published = true WHERE user_id = (SELECT id FROM users WHERE email = $1) RETURNING id", [spec.email]);
      return { ...spec, profileId: rows[0].id };
    }
    const request = async (spec, who, extra = {}) =>
      post("/api/requests", { specialistId: spec.profileId, contactName: "Anna", contactPhone: "+998901234567", helpDirection: await categorySlug(), preferredFormat: "online", contactTime: "", comment: "", ...extra }, { cookie: who.session });

    test("sign-up with several roles; staff kinds and unknown roles are refused", async () => {
      const r = await person(["expert", "learner", "client", "expert"]);
      assert.equal(r.status, 201, r.text);
      assert.deepEqual(await rolesOf(r.email), ["learner", "client", "expert"], "in the fixed role order");
      assert.deepEqual(await kindOf(r.email), { k: "person", legacy: "specialist" }, "users.role follows for rollback");
      const me = await (await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: r.session } })).json();
      assert.equal(me.user?.accountKind ?? me.accountKind, "person");
      for (const roles of [[], ["admin"], ["moderator"], ["learner", "root"], "learner", null]) {
        const bad = await person(roles);
        assert.equal(bad.status, 400, JSON.stringify(roles));
      }
      const empty = await person([]);
      assert.equal(empty.json?.error?.code, "roles_required");
      for (const accountKind of ["admin", "moderator", "ADMIN"]) {
        const sneaky = await register(uniq(), { role: undefined, accountKind, roles: ["learner"] });
        assert.equal(sneaky.status, 400, `a staff kind can never be chosen: ${accountKind}`);
        assert.equal(await kindOf(sneaky.email), undefined, "and no account is made");
      }
      const org = await register(uniq(), { role: undefined, accountKind: "organization" });
      assert.equal(org.status, 201, org.text);
      assert.deepEqual([(await kindOf(org.email)).k, await rolesOf(org.email)], ["organization", []]);
    });

    test("combined roles open both cabinets; a client and parent says whom a request is for", async () => {
      const spec = await published();
      const both = await published(["client", "parent", "mentor"]);
      // Professional side: own availability; client side: children and requests.
      assert.equal((await post("/api/profile/availability", { timezone: "Asia/Tashkent", slots: [{ day: 1, start: "15:00", end: "18:00" }] }, { cookie: both.session })).status, 200);
      assert.equal((await fetch(`${BASE}/api/children`, { headers: { Cookie: both.session } })).status, 200);
      assert.equal((await request(spec, both)).status, 400, "both client and parent: the form must say");
      assert.equal((await request(spec, both, { forWhom: "someone" })).status, 400);
      const self = await request(spec, both, { forWhom: "self" });
      assert.equal(self.status, 201, self.text);
      assert.equal((await db.query("SELECT for_self FROM service_requests WHERE id = $1", [self.json.id])).rows[0].for_self, true);
      assert.equal((await request(both, both, { forWhom: "self" })).status, 404, "never to the own profile");

      const learner = await person(["learner"]);
      assert.equal((await request(spec, learner)).status, 403, "a learner alone does not send requests");
      const parent = await person(["parent"]);
      assert.equal((await request(spec, parent, { forWhom: "self" })).status, 400, "a parent alone asks for a child");
    });

    test("own roles: the caller's only, at least one, no staff roles, other origins refused, audited", async () => {
      const r = await person(["learner"]);
      const other = await person(["parent"]);
      assert.equal((await post("/api/profile/roles", { roles: ["client"] })).status, 401);
      assert.equal((await post("/api/profile/roles", { roles: ["client"] }, { cookie: r.session, origin: "https://evil.example" })).status, 403);
      assert.equal((await setRoles([], r.session)).json?.error?.code, "roles_required");
      for (const roles of [["admin"], ["moderator"], ["learner", "x"], "client"]) assert.equal((await setRoles(roles, r.session)).status, 400, JSON.stringify(roles));
      const done = await setRoles(["learner", "tutor"], r.session, { userId: await idOf(other.email), accountKind: "admin" });
      assert.equal(done.status, 200, done.text);
      assert.deepEqual(await rolesOf(r.email), ["learner", "tutor"]);
      assert.deepEqual(await rolesOf(other.email), ["parent"], "never another account");
      assert.equal((await kindOf(r.email)).k, "person");
      const audit = await db.query("SELECT details FROM audit_events WHERE action = 'user.roles_changed' AND target_user_id = $1", [await idOf(r.email)]);
      assert.deepEqual(audit.rows.map((a) => a.details), [{ before: ["learner"], after: ["learner", "tutor"] }]);
      const org = await register(uniq(), { role: undefined, accountKind: "organization" });
      assert.equal((await setRoles(["learner"], org.session)).status, 403, "an organization has no person roles");
    });

    test("a role with open requests cannot be removed; losing the last professional role hides the profile", async () => {
      const spec = await published(["specialist", "client"]);
      const client = await person(["client"]);
      const sent = await request(spec, client);
      assert.equal(sent.status, 201, sent.text);
      assert.equal((await setRoles(["client"], spec.session)).json?.error?.code, "open_requests");
      assert.equal((await setRoles(["learner"], client.session)).json?.error?.code, "open_client_requests");
      assert.equal((await setRoles(["client", "tutor"], spec.session)).status, 200, "another professional role keeps the profile");
      assert.equal((await post(`/api/requests/${sent.json.id}/status`, { action: "cancel", reason: "Changed plans" }, { cookie: client.session })).status, 200);
      assert.equal((await setRoles(["client"], spec.session)).status, 200);
      assert.equal((await db.query("SELECT is_published FROM specialist_profiles WHERE id = $1", [spec.profileId])).rows[0].is_published, false);
      assert.equal((await setRoles(["client", "expert"], spec.session)).status, 200);
      assert.equal((await db.query("SELECT is_published FROM specialist_profiles WHERE id = $1", [spec.profileId])).rows[0].is_published, true, "a confirmed profile comes back");
    });

    test("who an organization works with: set at onboarding and in the cabinet, public only once approved", async () => {
      const org = await register(uniq(), { role: undefined, accountKind: "organization" });
      const audOf = async () => (await db.query("SELECT audiences FROM organizations WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [org.email])).rows[0]?.audiences;
      const onb = { city: "tashkent", name: `Org ${randomBytes(3).toString("hex")}`, orgType: "ngo" };
      assert.equal((await post("/api/profile/onboarding", { ...onb, audiences: ["blind"] }, { cookie: org.session })).status, 400);
      assert.equal((await post("/api/profile/onboarding", { ...onb, audiences: ["vision", "hearing"] }, { cookie: org.session })).status, 200);
      assert.deepEqual(await audOf(), ["hearing", "vision"]);
      assert.equal((await post("/api/profile/onboarding", onb, { cookie: org.session })).status, 200);
      assert.deepEqual(await audOf(), ["hearing", "vision"], "not sent: kept");
      assert.equal((await post("/api/organization", { ...onb, audiences: ["autism", "x"] }, { cookie: org.session })).status, 400);
      assert.equal((await post("/api/organization", { ...onb, audiences: ["autism"] }, { cookie: org.session })).status, 200);
      assert.deepEqual(await audOf(), ["autism"]);
      // A person cannot write an organization's audiences, and the database refuses unknown groups.
      const someone = await person(["learner"]);
      assert.equal((await post("/api/organization", { ...onb, audiences: ["autism"] }, { cookie: someone.session })).status, 403);
      await assert.rejects(db.query("UPDATE organizations SET audiences = ARRAY['blind'] WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [org.email]));

      const orgId = (await db.query("SELECT id FROM organizations WHERE owner_user_id = (SELECT id FROM users WHERE email = $1)", [org.email])).rows[0].id;
      const page = async () => (await fetch(`${BASE}/ru/organizations/${orgId}`, { headers: { Cookie: someone.session } })).text();
      assert.ok(!(await page()).includes("Аутизм"), "a draft is not public");
      await db.query("UPDATE organizations SET status = 'approved' WHERE id = $1", [orgId]);
      const html = await page();
      assert.ok(html.includes("С кем работаем") && html.includes("Аутизм"));
    });

    test("administrators change a person's roles with a reason; nobody else can", async () => {
      const target = await person(["learner"]);
      const id = await idOf(target.email);
      const admin = await register();
      await db.query("UPDATE users SET account_kind = 'admin' WHERE email = $1", [admin.email]);
      const mod = await register();
      await db.query("UPDATE users SET account_kind = 'moderator' WHERE email = $1", [mod.email]);
      const url = `/api/admin/users/${id}/roles`;
      for (const who of [target, mod]) assert.equal((await post(url, { roles: ["specialist"], reason: "x" }, { cookie: who.session })).status, 404);
      assert.equal((await post(url, { roles: ["specialist"], reason: "  " }, { cookie: admin.session })).json?.error?.code, "reason_required");
      assert.equal((await post(url, { roles: ["admin"], reason: "x" }, { cookie: admin.session })).status, 400);
      const done = await post(url, { roles: ["learner", "specialist"], reason: "Asked by phone" }, { cookie: admin.session });
      assert.equal(done.status, 200, done.text);
      assert.deepEqual(await rolesOf(target.email), ["learner", "specialist"]);
      const audit = await db.query("SELECT actor_user_id, details FROM audit_events WHERE action = 'user.roles_changed_by_admin' AND target_user_id = $1", [id]);
      assert.deepEqual(audit.rows, [{ actor_user_id: await idOf(admin.email), details: { before: ["learner"], after: ["learner", "specialist"], reason: "Asked by phone" } }]);
      assert.equal((await post(`/api/admin/users/${await idOf(mod.email)}/roles`, { roles: ["learner"], reason: "x" }, { cookie: admin.session })).status, 403, "staff kinds are not changed here");
    });
  });
});
