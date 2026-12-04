# ADR 0011: Role "individual" — an adult who looks for help for themself

Status: implemented 2026-12-01, not committed. Approved by the product owner on 2026-12-01 with the defaults below.

## Context

Until now only a parent could look for help: requests, lessons and the diary all assume a child. Adults with a
disability who learn and look for specialists for themselves had to sign up as "parent" and invent a child record. The
product owner asked for a separate role.

## Decisions

1. **New self-service role `individual`.** Shown in the UI as "Looking for help for myself" (ru: «Ищу помощь для
   себя»), without medical wording. Selectable at sign-up (e-mail, Google, Telegram) like `parent`, `specialist` and
   `organization`; `moderator` and `admin` stay unassignable through public endpoints.
2. **One role per account.** An individual cannot also be a parent in the same account (no role combination for MVP; it
   would need a redesign of RBAC).
3. **Same client rights as a parent, no child records.** `lib/auth/roles.ts` groups `parent` and `individual` as
   *clients* (`isClient`). Every server check for requests, request chat, lessons, diary, favourites, viewing history and
   complaints about a profile uses that group. Child records (`/api/children/*`, the "my child's needs" catalog filter,
   child schedules) stay **parent-only**.
4. **Lessons for themself.** An individual books lessons with `childId: "self"`; the series has no child
   (`child_id IS NULL`). The free windows are the specialist's free time minus everything already booked for the
   specialist or for this person (there is no separate free-time record for an individual). A unique index on
   `lesson_slot_holds (learner_user_id, cell)` stops double booking, like the child index does for children.
5. **What a specialist sees.** A neutral label on the request and the lesson series: "For themself (adult)" / "For a
   child", derived from the sender's role. Nothing about the person's health or needs.
6. **Optional notes about needs.** An individual may tick notes from the same fixed, non-diagnostic list a specialist
   uses (`SELF_NEEDS`: no "other", so no free text). Stored in `individual_profiles` only together with a **separate
   consent** (`needs_consent_version`, `needs_consent_at`; a database check refuses notes without it). Visible to the
   owner only: not to specialists, moderators, the admin user card or the public. "Delete notes" (or saving an empty
   list) deletes the row with the consent; deleting the account deletes it by cascade. Contents are never logged.
   No catalog filter uses them yet: specialists' `child_needs` are about children; a "works with adults" list is a
   later decision.
7. **Accessibility settings follow the account.** For every signed-in user (any role) the panel's four settings (text
   size, contrast, motion, link underlining) are also saved in `users.a11y_prefs`, so they apply on other devices.
   Visitors without an account keep using `localStorage` only. The account's settings win over the browser's; an
   account without saved settings takes the browser's.

## Permission matrix (rows added)

| Resource | Action | Role | Ownership / scope |
|---|---|---|---|
| Request, request chat | create, read, cancel, write | individual | own only (`service_requests.parent_user_id = user.id`) |
| Lesson series, diary | book, read, cancel | individual | series of own accepted requests; `child_id IS NULL` |
| Favourites, viewing history | read, add, clear | individual | own only |
| Complaint | file about a published profile / a chat side | individual | profiles they can open; requests they are a side of |
| Notes about needs | read, replace, delete | individual | own row only; nobody else, staff included |
| Child records | any | individual | **denied** (403) |
| Accessibility settings | read, replace | any signed-in role | own only |

Anyone else's id answers 404 (no existence leak), a wrong role 403, no session 401, a foreign Origin 403.

## Data and migration

`web/db/migrations/0029_individual_role.sql`: enum value `individual`, table `individual_profiles`, column
`lesson_slot_holds.learner_user_id` with a partial unique index, column `users.a11y_prefs`. The rollback is written in
the migration; PostgreSQL cannot drop an enum value, so rolling back means moving individual accounts to another role
(or suspending them) and rebuilding the type.

## Open points (not decided here)

- **Legal review before release**: the lawful basis, consent text and retention period for notes about health-related
  needs must be confirmed for each launch country. The consent version `2026-12-draft` is a placeholder; nothing here
  claims compliance with any law.
- The privacy page text still describes parents and children only; it should mention the optional notes after the
  legal review.
- A "works with adults" list for specialists and a catalog filter for individuals.
