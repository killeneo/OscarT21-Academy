# ADR 0013: One account, several roles

Status: **approved** 2026-12-05 by the product owner, with the recommended answer to every question at the end.
Phase 1 is implemented on branch `feature/multi-role` (not merged yet; see the phase-1 plan for what was verified). Source: the product owner's brief "Переработка регистрации и профиля пользователя с инвалидностью"
(2026-12-05).

## Context

Today every account has exactly one role (`users.role`: `parent | individual | specialist | organization | moderator |
admin`, ADR 0011 decision 2). Disability and role are mixed up: the adult self-service role `individual` is shown on the
home page as «Ищу помощь для себя» and in the sign-up form as «Ученик», and an adult with a disability who is also a
teacher, psychologist or lawyer cannot be both a learner and a professional in one account. ADR 0012 added "professional
roles" only as self-declared badges (`profile_badges.roles`); they open nothing in the cabinet.

The brief asks for:

- **one account, several functional roles**, chosen at sign-up and changeable later in the cabinet;
- roles: learner, looking for a specialist, specialist, tutor, expert, mentor, looking for work / cooperation,
  organization representative;
- disability and accessibility needs as a **separate, optional** block that never decides or limits a role;
- competences (education, experience, skills, documents) checked by moderators **by the same criteria for everyone**;
- one catalog of specialists, no separate "specialists with a disability" category; the person decides what is public.

What the code relies on today (found 2026-12-05):

- `SessionUser.role` (one value) is read by about 218 checks in ~45 files: `cabinetRequest/cabinetRead(req, roles, …)`,
  `isClient`, `isSelfServiceRole`, `role === "specialist"`, `AppHeader`, the account page, onboarding
  (`parseOnboarding(user.role, …)`), admin filters and the operator script `scripts/user-role.mjs`.
- SQL filters on the role: the catalog and request creation require `u.role = 'specialist'`; "for themself" on requests,
  lessons and shown badges is derived from `u.role = 'individual'` (`lib/requests/service.ts`, `lib/lessons/service.ts`,
  `lib/profile/badges-service.ts`). `service_requests` has no link to a child, so "for whom" is known only from the role.
- Request, chat, lesson and diary **sides are decided by ownership** (`parent_user_id = me` / `specialist_profiles.user_id
  = me`), not by the role, and a specialist cannot send a request to their own profile. This part already works for a
  person who is both a client and a specialist.
- Role-owned data: `specialist_profiles` (one per user), `organizations` (one per owner), `child_profiles` (parent),
  `individual_profiles` (individual), `profile_badges`.
- There is no courses module and no vacancies module yet.

## Options considered

**A. Account kind + table of functional roles (recommended).**
`users.account_kind` says *what the account is* (`person | organization | moderator | admin`); a new table `user_roles`
says *what a person does on the platform* (several rows). Server checks ask "does this user have role X" or "is this an
organization account". A row can carry its own timestamps and be audited.

**B. Array column `users.roles user_role[]`.**
Less code than a table, but per-role timestamps, audit of who added/removed a role, and later per-role states are awkward;
a CHECK on the array is the only integrity tool. Fine for flags, weak for a moderated profile.

**C. Keep one role, keep badges as "secondary roles".**
Smallest change, but badges open no cabinet sections and do not change what the server allows. Does not meet the brief.

## Decisions (proposed)

1. **Account kind is separate from roles.** New column `users.account_kind`: `person`, `organization`, `moderator`,
   `admin`. Organizations and staff stay single-purpose accounts: tenant isolation of organizations and the rule "no web
   endpoint assigns moderator or admin" stay as they are.
2. **A person has one or more functional roles** in `user_roles (user_id, role, created_at)`, primary key
   `(user_id, role)`. At least one role is required at sign-up and the last one cannot be removed. Codes and UI names:

   | Code | UI (ru) | What it opens in phase 1 |
   |---|---|---|
   | `learner` | Я ученик | Accessibility settings, badges; courses when the courses module exists |
   | `client` | Я ищу специалиста | Requests for themself, chat, lessons, diary, favourites, history, complaints (today's `individual` rights) |
   | `parent` | Я родитель / законный представитель | Everything of `client` plus child records (today's `parent` rights) |
   | `specialist` | Я специалист | Professional profile, documents and verification, services, schedule, incoming requests |
   | `tutor` | Я тьютор | Same professional cabinet as `specialist` |
   | `expert` | Я эксперт | Same professional cabinet as `specialist` |
   | `mentor` | Я наставник | Same professional cabinet as `specialist` |
   | `job_seeker` | Я ищу работу / сотрудничество | Stored and shown on the profile; vacancies when that module exists |

   `parent` is kept although the brief does not list it: child records depend on it. «Я представитель организации» is
   offered at sign-up as the choice of an **organization account**, not as a role of a person (see open question 2).
3. **Professional roles share one professional profile.** `specialist`, `tutor`, `expert` and `mentor` use the existing
   `specialist_profiles` row and the existing verification (ADR 0002). The catalog shows a profile when it is published
   and the owner has at least one professional role; it shows which of the four roles the person has. Same documents,
   same moderator criteria, no disability-based path. Separate expert/mentor questionnaires come in phase 2.
4. **Server checks use role helpers, never a single role.** `lib/auth/roles.ts` gets `hasRole(user, r)`,
   `hasAnyRole(user, rs)`, `isProfessional(user)` (any of the four), `isClient(user)` (`client` or `parent`),
   `isOrganization(user)`, `isStaff(user)`. `cabinetRequest/cabinetRead` take a predicate instead of a role list.
   `getSessionUser` loads the roles in the same query (`array(SELECT role FROM user_roles …)`), so a change applies on
   the next request without signing out.
5. **"For whom" is stored, not derived from the role.** New column `service_requests.for_self boolean`, set when the
   request is created (a person with both `client` and `parent` chooses "for myself" or "for my child"). Backfilled from
   today's sender role. Lessons and badges read it instead of `u.role = 'individual'`.
6. **Changing own roles** (`PUT /api/profile/roles`, settings page "Мои роли"):
   - adding a role is immediate; a professional role starts with an unpublished profile draft;
   - removing a role keeps its data (the profile, children, services) but closes the sections; removing the last
     professional role unpublishes the professional profile;
   - removal is refused (409, with a plain explanation) while the role has open obligations: accepted requests or
     planned lessons on that side;
   - every change is written to `audit_events` (actor, previous and new set; no other data).
7. **Administrators can change a person's roles** with a reason (ADR 0003 audit rules). They cannot grant staff kinds
   through the web; `scripts/user-role.mjs` stays the only way and is changed to set `account_kind`.
8. **Badges' "professional roles" group is replaced by real roles.** The group is removed from the badge editor;
   existing `tutor`, `expert`, `mentor`, `specialist` badge values are copied into `user_roles` by the migration;
   `volunteer` stays a badge until phase 2 turns it into an "interaction format". The column is kept for rollback.
9. **Disability information stays outside roles.** Nothing in this ADR reads features, needs or badges to decide a role,
   a permission or catalog placement. Phase 2 merges `individual_profiles.needs` and `profile_badges.features` into one
   list (the brief's 16 options) with its own ADR.

## Permission matrix (changes)

| Resource | Action | Who | Scope |
|---|---|---|---|
| Own roles | read, add, remove | person account | own only; last role and roles with open obligations cannot be removed |
| A person's roles | read, change with reason | admin | any person account; never staff kinds |
| Requests, chat, lessons, diary, favourites, history, complaints (client side) | as today | `client` or `parent` | own only (unchanged ownership checks) |
| Child records | any | `parent` | own children only; others 403 |
| Professional profile, documents, services, schedule, incoming requests | as today | `specialist`, `tutor`, `expert` or `mentor` | own profile only; cannot verify themself |
| Organization cabinet | as today | organization account | own organization only |
| Moderation, admin | as today | moderator / admin account | unchanged |

Unchanged everywhere: someone else's id → 404, missing permission → 403, no session → 401, foreign Origin → 403.

## Data and migration

`web/db/migrations/0031_user_roles.sql`, additive:

- type `person_role` and table `user_roles`; column `users.account_kind` (NOT NULL after backfill); column
  `service_requests.for_self`.
- Backfill: `parent → parent`; `individual → learner + client`; `specialist → specialist`; `organization`, `moderator`,
  `admin → account_kind` with no person roles; `for_self = (sender role = 'individual')`; badge roles as in decision 8.
- `users.role` is **kept and still written** with a compatible value (organization/staff kind as is; for a person
  `specialist` if they have a professional role, else `parent` if they have `parent`, else `individual`), so the
  previous release keeps working if the code is rolled back. It is dropped in a later migration after one stable
  release.

Rollback: deploy the previous code (it reads `users.role`, which stayed correct), then
`DROP TABLE user_roles; DROP TYPE person_role; ALTER TABLE users DROP COLUMN account_kind;
ALTER TABLE service_requests DROP COLUMN for_self;`. Roles added after the migration that have no old equivalent
(for example a parent who also became a specialist) fall back to the single compatible value above.

## Consequences

- Positive: one account can learn, look for help and work; roles open sections without touching disability data; new
  roles later (volunteer, organization staff member) are a new enum value and a predicate, not a redesign.
- Cost: every role check is rewritten (~45 files) and the security test suite is extended for combined roles; this is
  the main risk and is done in one change with tests, not gradually.
- The sign-up form, onboarding and settings change; the full six-step wizard with a saved draft is phase 3.

## Questions decided by the product owner (2026-12-05)

1. **Parent role**: kept as a separate role «Я родитель / законный представитель».
2. **Organization representative**: organizations stay separate accounts. Membership of a person in an organization
   needs its own ADR later.
3. **Moderator check**: `tutor`, `expert` and `mentor` pass the same document check as `specialist` before they appear
   in the catalog (one profile, one check).
4. **Roles with no module yet**: `learner` and `job_seeker` are offered now; they are stored and shown and open their
   sections once the courses and vacancies modules exist.
Still open: the **legal review** of the consent texts from ADR 0011/0012; this ADR adds no new health data.
