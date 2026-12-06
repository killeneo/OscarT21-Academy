# Plan: multiple roles, phase 1

Implements [ADR 0013](../adr/0013-multiple-roles.md) (approved 2026-12-05). Status: **implemented on branch `feature/multi-role`, not merged** (2026-12-05). See "Verification done" below.

## Goal and acceptance criteria

Phase 1 delivers the role model itself. It does not cover the 16-item accessibility list, the competences questionnaire
or the six-step wizard (phase 2 and 3).

Done when:

1. At sign-up (e-mail, Google, Telegram) a person ticks one or more roles under «Как вы хотите использовать платформу
   AYRA?», or chooses an organization account. Nothing about disability is asked to choose a role.
2. A person can be learner, client and expert at the same time, and sees the cabinet sections of all three.
3. In settings («Мои роли») a person adds and removes roles; the last role and a role with open requests or lessons
   cannot be removed, with a plain explanation.
4. A person with a professional role (specialist, tutor, expert, mentor) fills the same profile, passes the same document
   check and appears in the one catalog, with their roles shown.
5. An administrator sees and changes a person's roles with a reason; the change is in the audit log.
6. Home page and sign-up form use the same role names; «Ищу помощь для себя» is gone.
7. Every existing account keeps working with the same rights after the migration.
8. Every role control is keyboard- and screen-reader-usable (checkbox group with `fieldset`/`legend`, error linked with
   `aria-describedby`, focus moved to the error summary).

## Steps

| # | Step | Main files | Size |
|---|---|---|---|
| 1 | Migration `0031_user_roles.sql`: `person_role`, `user_roles`, `users.account_kind`, `service_requests.for_self`, backfill, compatible `users.role` | `web/db/migrations/` | S |
| 2 | Role helpers and session: `roles: PersonRole[]` and `accountKind` in `SessionUser`, `hasRole / isClient / isProfessional / isOrganization / isStaff`, predicate guards, one function that writes roles and the compatible `users.role` | `lib/auth/roles.ts`, `session.ts`, `config.ts`, `lib/cabinet/route.ts`, `lib/admin/route-guard.ts` | M |
| 3 | Rewrite server checks to the helpers; SQL `u.role = 'specialist'` → professional role, `role = 'individual'` → `for_self` | 40 route handlers under `app/api/**`, `lib/requests/*`, `lib/lessons/service.ts`, `lib/profile/badges-service.ts`, `lib/verification/service.ts`, `lib/complaints/service.ts`, `lib/admin/*` | L |
| 4 | Sign-up: `roles[]` (old `role` still accepted for one release), account kind, checkbox group; Google/Telegram same | `app/api/auth/register*`, `google*`, `telegram`, `lib/auth/signup.ts`, `users.ts`, `components/signup-complete-*`, `auth-page.tsx`, `telegram-page.tsx` | M |
| 5 | Onboarding composed from the chosen roles (city for everyone, professional questionnaire if any professional role); request form asks "for myself / for my child" when both apply | `app/api/profile/onboarding`, `lib/profile/validate.ts`, `components/onboarding-*`, `request-form.tsx`, `app/api/requests/route.ts` | M |
| 6 | Cabinet and navigation by roles; settings section «Мои роли» + `PUT /api/profile/roles` with the removal rules | `app/[lang]/account/page.tsx`, `components/app-header.tsx`, `settings-page.tsx`, new route | M |
| 7 | Catalog shows professional roles; badge editor loses the roles group | `lib/search/specialists.ts`, `components/catalog-view.tsx`, `specialist-profile.tsx`, `badges-editor.tsx`, `lib/profile/badges.ts` | S |
| 8 | Admin: roles on the user card, filter by role, change with reason; operator script sets `account_kind` | `lib/admin/*`, `components/admin-*`, `scripts/user-role.mjs`, `scripts/seed-dev-accounts.mjs` | S |
| 9 | Texts: new role names on the home page, form and cabinet in `ru` first, `uz`, `uz-cyrl`, `kaa`, `en` drafts | `lib/i18n/*`, `components/home-sections.tsx` | S |
| 10 | Tests and checks | `tests/*`, `npm run typecheck`, `lint`, `npm test` against a local server | M |

Steps 2–3 must land together: a half-converted set of checks is the main security risk.

## Risks

- **Privilege mistakes while rewriting ~218 checks.** Mitigation: helpers in one place, no raw `user.role` reads left
  (a grep in CI-style unit test), new security tests for combined roles: a client+specialist cannot accept their own
  request, cannot open another specialist's documents; a parent's child records stay closed to a client without
  `parent`; a removed professional role closes the professional API at once.
- **Backfill errors.** Mitigation: migration is additive, counts checked before/after on a copy of the development
  database; `users.role` stays correct for rollback.
- **People with two client roles and requests** ("for whom"). Mitigation: `for_self` is stored per request.
- **Phase 1 roles with nothing behind them** (`learner`, `job_seeker`) may confuse users. Depends on open question 4.
- Uncommitted banner changes on branch `fix/auth-email-links` are not part of this work; this work goes on its own
  branch from `main`.

## Test plan

- Unit: role helpers, roles parser (unknown codes, empty list, duplicates, staff codes refused), removal rules,
  compatible `users.role` mapping.
- Security suite (local server): sign-up with several roles; each API family with a role combination that must pass and
  one that must fail; IDOR checks unchanged; admin role change audited and staff kinds not grantable.
- Migration: run on a database with seeded accounts of every old role and compare rights before/after.
- Manual: sign-up and «Мои роли» with keyboard only and with NVDA; 200% zoom and 320 px width.

## Verification done (2026-12-05, local dev database)

- Migration 0031 applied after a `pg_dump` backup. Backfill checked: every old role maps to the expected kind and roles
  (parent → parent; individual → learner + client; specialist → specialist; admin → admin kind), the computed
  compatible role equals the stored `users.role` for every row, and the individual's request got `for_self = true`.
  The triggers were exercised inside a rolled-back transaction.
- `npm run typecheck`, `npm run lint`: clean. `npm test` against the local dev server: 272 of 272 pass, including the
  new `tests/roles.test.mjs` and the security block "multiple roles (ADR 0013)".
- In the browser (keyboard): sign-up with no role shows the error, links it to the group and moves focus to the first
  role; switching to an organization with the arrow keys clears it. «Мои роли» refuses an empty list the same way, saves
  a new set, announces "Роли сохранены." in a live region, and the change is in the audit log.
- Not done: NVDA/VoiceOver pass, 200% zoom and 320 px width, admin role form in the browser (covered by the API
  tests only), Google and Telegram sign-up end to end (need real provider credentials), migration on a copy of
  production data.

## Change after review (2026-12-05): sign-up cards and optional groups

The product owner asked for the earlier card list back. The sign-up form now shows one group "Я регистрируюсь как"
with cards Parent, Specialist/teacher, Learner and "For myself" (several can be ticked), the other roles behind
"Другие роли", and "I represent an organization" (ticking it disables the personal roles).

- Under "For myself": optional own features (the eight badge groups). Ticking any asks for the separate badge consent;
  without it the form is not sent. Saved as the person's own badges (`profile_badges`, hidden from the profile).
- Under "Organization": optional "who the organization works with", the same eight groups. Stored in the new column
  `organizations.audiences` (migration 0032), editable in onboarding and the organization cabinet, shown on the public
  page once approved and in moderation.
- Neither list travels in the e-mail link, the OAuth cookie or the Telegram URL, and the server keeps nothing before
  the account exists: they wait in the browser's localStorage (at most a day, features only with their consent) and
  are saved by the first page after sign-in (`components/signup-details.ts`), then removed. Only an account created
  within the last day takes them; anything else is discarded.
- Verified: unit and security tests (276 pass), and in the browser both paths end to end (person with a feature;
  organization with an audience).

## Rollback

Deploy the previous release (it reads `users.role`, kept compatible), then run the `DROP` statements written in the
migration. Roles added after the release that have no old equivalent fall back to the compatible single role.

## Not in phase 1

Unified 16-item accessibility list with "Other" (phase 2, own ADR), competences questionnaire, certificates and
portfolio, expert and mentor sections, interaction formats (phase 2); six-step wizard with saved draft, catalog filters by
role (phase 3); courses, vacancies, sign language and extended communication (later).
