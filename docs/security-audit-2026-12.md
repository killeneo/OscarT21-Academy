# Security audit report — 2026-12-02

Scope: the local development stand only (`http://localhost:3000`, local PostgreSQL, Mailpit) plus a production build
(`next build` + `next start`) run locally on port 3100 and then stopped. Authorized by the project owner. Only synthetic
accounts (`@uicheck.invalid`) were used; they were deleted afterwards. No external hosts were touched.

Method labels: **[tested]** = executed against the running stand; **[code]** = found by reading source only.
CVSS 4.0 vectors are not given: the real deployment (Caddy, network, data volume) was not available, so scores
would be guesses. Severity below is a qualitative estimate.

Not covered (be aware): the real VPS / Caddy / Let's Encrypt chain, request smuggling, live Google and Telegram sign-in
flows, a real screen reader session, hands-free modes, load / DoS behaviour, and an external vulnerability database
lookup (none was consulted; dependency data comes from `npm audit` at the time of running).

## Executive summary

Two real defects were **confirmed by testing and fixed** in this audit, both in the request chat. No authorization,
injection, CSRF, session or data-exposure defect was found in the areas tested. A few hardening items remain.

| ID | Title | Class | Severity (est.) | Status |
|----|-------|-------|-----------------|--------|
| SA-01 | Chat attachment limits bypassed by parallel uploads | Confirmed | Medium | Fixed, regression test |
| SA-02 | Chat poller can permanently miss messages written at the same time | Confirmed | Medium (integrity of a core feature) | Fixed, regression test |
| SA-03 | CSP allows `'unsafe-inline'` scripts | Potential / hardening | Low | Open |
| SA-04 | Deleting a user leaves their chat files on disk | Confirmed (observed) | Low–Medium (privacy) | Open |
| SA-05 | No second factor for moderator / admin accounts | Informational | Medium if staff accounts are phished | Open |
| SA-06 | 2 moderate `npm audit` findings (dev tooling) | Informational | Low | Open |
| SA-07 | Container images referenced by tag, not digest; one DB role for app and migrations | Informational | Low | Open |

## Confirmed vulnerabilities

### SA-01 — Chat attachment limits bypassed by parallel uploads
- **Category:** race condition / TOCTOU (OWASP API4:2023 unrestricted resource consumption), **CWE-367**.
- **Component:** `web/lib/requests/chat-service.ts` `uploadAttachment`.
- **Description:** limits (3 pending files per message, 100 files and 200 MiB per request) were checked and then
  inserted in one transaction, but the check read a shared lock (`FOR SHARE`), so concurrent uploads each saw a count
  below the limit.
- **Evidence [tested]:** probe `R4` sent parallel uploads for one request and stored more than the allowed number.
- **Preconditions:** a signed-in participant of an accepted request.
- **Impact:** storage growth beyond the intended caps by one participant.
- **False-positive considerations:** none; reproduced, the count in the table exceeded the cap.
- **Remediation (applied):** per-request `pg_advisory_xact_lock` taken at the start of the upload transaction, so
  check and insert are serialized. A byte cap was added earlier.
- **Retest [tested]:** probe R4 passes; new test "parallel uploads cannot exceed the number of files waiting to be
  sent" (6 parallel uploads → exactly 3 accepted).
- **Confidence:** high.

### SA-02 — Chat poller can permanently miss messages
- **Category:** race condition / lost update (CWE-362), business-logic integrity.
- **Component:** `chat-service.ts` `sendMessage`, `editMessage`, `deleteMessage`, `listChanges`, `loadChat`.
- **Description:** two independent causes.
  1. Message counters (`seq`) come from one shared sequence at insert time but become visible at commit. Two writers
     in one chat could commit out of order, so a client that had already advanced past the higher counter never saw
     the lower one.
  2. `listChanges` returned the messages and then ran a *separate* "newest counter" query as the next cursor; a
     message committed between the two queries was skipped.
- **Evidence [tested]:** two writers × 8 rounds × 15 messages with one fast poller. Before: 6 and then 11 of 240
  messages never reached the poller. After the first fix only (write ordering): 11 of 240 still missed, which exposed
  cause 2. After both fixes: 0 of 240 in two consecutive runs.
- **Impact:** a participant could silently not see a message (including a specialist's reply or an urgent notice)
  until reload. Not a confidentiality issue.
- **Remediation (applied):** writers of one chat take turns via `pg_advisory_xact_lock('chat-seq:<id>')` held until
  commit, so counters become visible in order; the cursor is now the last counter actually returned (or the old
  cursor when nothing was returned); `loadChat` reads the counter before the message page.
- **Retest [tested]:** new test "parallel writers do not make the poller skip messages"; full suite 244/244.
- **Residual risk:** writes in one chat are now serialized (fine for two participants).
- **Confidence:** high.

### SA-04 — Deleting a user leaves chat files on disk
- **Category:** data retention / erasure gap (CWE-459 incomplete cleanup).
- **Evidence [tested]:** after deleting 61 synthetic users (database cascade), 13 files remained in
  `web/.data/documents/chat/` with no database row. The cleanup was blocked by the tool's safety check and is left to
  the owner: delete the contents of that folder (all rows are gone, so all 13 are orphans).
- **Impact:** files of a removed account stay readable on the server disk, which conflicts with a deletion request.
  Not reachable through the app (no row, no URL).
- **Remediation:** when an account or request is deleted, remove stored files first (the chat already does this for a
  single message in `deleteMessage`), or run a periodic job that deletes files with no row.
- **Confidence:** high for the observation; the production deletion path was not exercised.

## Potential issues and hardening

- **SA-03 — CSP `script-src 'self' 'unsafe-inline'`** [tested, response headers in production build]. Needed today for
  Next.js inline bootstrap scripts; weakens XSS defence in depth. No XSS was found (12 injection points tried).
  Fix: nonce-based CSP via Next.js proxy/middleware once the rendering mode allows it.
- **SA-05 — No 2FA for staff** [code]. Moderator/admin roles are granted only by the operator script, which is good,
  but one stolen password gives access to verification documents. Recommend TOTP for staff before launch.
- **SA-06 — `npm audit`** [tested]: the critical `cross-spawn` finding was fixed with `npm audit fix`; 2 moderate
  remain (eslint → minimatch, dev tooling, needs a major eslint upgrade). Not in the runtime image.
- **SA-07 — Docker/Compose** [code]: `postgres:17`, `caddy:2`, `node:24-bookworm-slim` are tags (supply-chain drift);
  the app and the migration job use the same DB owner role. Consider digests and a separate low-privilege runtime role.
- **Informational [tested]:** protected pages answer HTTP 200 with an in-stream redirect instead of 307 (Next.js
  streaming); the body contains no private data. `TRACE`/`PUT`/`DELETE` on page URLs return 200 and are ignored
  (not echoed). In dev mode 404 pages disclose more than in production; production showed no paths or stack traces.

## Verified safe [tested unless noted]

- Authorization matrix across roles and 5 locales; IDOR on requests, chat, attachments, complaints: stranger gets 404.
- Excess data exposure: a stranger, another parent, the specialist and an anonymous visitor could not obtain the
  parent's e-mail, phone, request comment, user ids, session token or hash markers from catalog, profile, home and
  sitemap pages; stranger request API returns 404 without the phone.
- CSRF: foreign or missing `Origin` on state-changing API calls → 403 (also in the production build).
- Production build: `__Host-session` cookie authenticates and the dev cookie name does not; private pages carry
  `Cache-Control: private, no-cache, no-store`; API `no-store`; no source maps; `/.env`, `/.git`, `package.json`,
  swagger and openapi paths are 404; Host and `X-Forwarded-Host` are not reflected (sitemap uses the configured URL);
  `_next/image` rejects remote and traversal URLs; no CORS headers on the API.
- Race conditions: duplicate requests, status transitions, slot double booking, verification submit, password reset and
  sign-up tokens (single use under 8 parallel attempts), organization decisions (probes R1–R3, R5–R8; R5's "fail" was
  a wrong expectation in the probe, reject-then-block is the intended behaviour).
- Crypto [code]: scrypt N=2^15 r=8 p=3 with 16-byte salt and `timingSafeEqual`; tokens are 256-bit random, stored as
  SHA-256, single use with expiry.
- Reverse proxy [code]: Caddy overwrites `X-Real-IP`, caps the body at 20 MB, redacts query strings and cookies from
  logs; only Caddy publishes ports; the app image runs as non-root.
- About 1,400 page loads across roles and locales: no 5xx.

## Critical architectural flaws

None found in the tested scope.

## Priority work plan

1. Delete the 13 orphan files; add file removal to account/request deletion (SA-04).
2. Staff 2FA (SA-05) and nonce-based CSP (SA-03) before public launch.
3. Pin image digests and add a separate runtime DB role (SA-07).
4. Upgrade eslint when convenient (SA-06).
5. Run the checklist below against the real VPS.

## Re-audit plan

- On the real domain: TLS and HSTS preload, Caddy header handling (spoofed `X-Real-IP`, `X-Forwarded-*`), open ports,
  `/_next` caching, backup restore, rate limits behind the proxy.
- Live Google / Telegram sign-in: state, PKCE, account linking by e-mail, replay.
- Upload deep checks: polyglot files, oversized images, storage folder permissions on the server.
- Manual screen reader and keyboard pass; staff workflows with real data volumes.

## Changes made during the audit

`web/lib/requests/chat-service.ts` (locks, cursor), `web/tests/security.test.mjs` (2 new regression tests),
earlier in this audit: search, rate limits, 404 pages, `package-lock.json`. Checks run: `tsc --noEmit` clean, `eslint`
clean, `npm test` 244 passed, 0 failed.

## Re-run on 2026-12-03 (functionality, display modes, security)

Stand: dev server, local PostgreSQL and Mailpit; synthetic accounts removed afterwards.

**Functionality [tested].** 1,400 page loads (39 pages × 7 roles × 5 locales): no 5xx once the dev server was warm.
The first minutes after a cold start produced 19 `500` responses for anonymous users (`SyntaxError: Unexpected end
of JSON input`, no application frame in the stack) and 4 failed tests in the first full test run; none reproduced
(57 repeat requests, isolated test run, and a clean full run of 246/246). Treated as dev-server cold-start noise, not
an application defect. Request chat sending verified through the UI (message appears, field cleared, live region
announces "message sent").

**Display modes [tested in the browser pane].** An automated DOM audit (names of controls, image alt text, one `main`
and one `h1`, horizontal overflow, text contrast against WCAG AA) ran on about 30 pages across roles in five modes
(normal, large text, high contrast, dark yellow-on-black, reduced motion with underlined links), on desktop and at
375 px, in `ru`, `kaa`, `uz`, `uz-cyrl` and `en`. One defect found and fixed:

- **A11Y-01 — notice boxes unreadable in high-contrast and dark modes.** `--warning-ink` is the text colour for
  `--warning-fill`, but four rules (diary beta notice, comparison tray and notice, complaint status badge) used it on
  `--warning-bg`, giving white on white / black on black (contrast 1.0:1). Fixed with a new `--warning-text` token
  (`app/globals.css`) used in `diary.module.css`, `compare.module.css` and `complaints.module.css`. Retested: all
  modes pass on all audited pages.
- Not defects: star glyphs at 3.9:1 (graphics need 3:1); a transient grey language button caused by frozen CSS
  transitions in the test pane.
- Pages cannot be framed (`frame-ancestors 'none'`, `X-Frame-Options: DENY`), which is the intended clickjacking
  protection. Real screen-reader and hands-free sessions were not run.

**Security [tested].** Abuse matrix (every API route × 7 roles): no 5xx, no unexpected success; floods are limited
(registration, password reset, chat, catalog return 429); unsafe uploads (SVG, HTML as PDF, EXE, ZIP, PDF with
JavaScript, 11 MB PDF) are rejected; stored XSS probes found nothing. Full suite: 246/246.

### SA-08 — No account-deletion flow; a deleted user's public profile stays published
- **Category:** data lifecycle / erasure gap (CWE-459). **Confidence:** high (observed).
- **Evidence [tested]:** after deleting synthetic users directly in the database, their `specialist_profiles` rows
  stayed `is_published = true` with `user_id = NULL` (foreign key `ON DELETE SET NULL`) and kept appearing in the
  catalog until removed by hand. Chat files also stayed on disk (see SA-04, 14 files now). The code base has no
  account-deletion function; the privacy text promises deletion on request.
- **Impact:** a person who asks to be erased could remain publicly listed and keep stored files.
- **Remediation:** one audited deletion procedure (admin action first, self-service later) that, in one transaction,
  unpublishes and removes profile, services, children, requests and chat data, deletes stored files, and writes an
  audit entry without personal data. Retention periods need the legal review already listed in the ADRs.
- **Retest:** create a specialist with a profile, a request, a chat attachment and a verification document, run the
  procedure, assert no row and no file remains and the catalog no longer lists the profile.

**SA-08 status: fixed (admin procedure) on 2026-12-03.** `web/lib/admin/erase.ts` and
`POST /api/admin/users/{id}/erase` (administrators only, same-origin, rate limited). Rules: the account must be
suspended first, a reason is required, never one's own account or an administrator's. In one transaction it deletes
the owned specialist profile explicitly (the foreign key would only null the owner and leave it public), then the
account, which cascades sessions, notifications, children, requests sent and received with their chats, lessons,
diary entries and the organization; stored qualification documents and chat files are removed after the commit
(`filesNotRemoved` is returned if a file could not be removed). The audit log keeps `user.erased` with the reason,
role and file count only. Complaints keep a "deleted account" marker so moderation decisions stay traceable.
Button on the admin user card (shown for suspended accounts), strings in all five locales, two black-box tests
(rules and audit; chat files removed from disk). Still open: a self-service "delete my account" flow, orphan
files from before this change, and the retention periods and scope, which need the legal review (a request's other
party loses that request and its chat too).
