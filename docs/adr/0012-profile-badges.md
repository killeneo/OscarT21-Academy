# ADR 0012: Profile badges

Status: implemented 2026-12-03, not committed. Requested by the product owner on 2026-12-03 (icon set "Рекомендуемый
набор иконок для профиля").

## Context

People with a disability want to show, with icons, their features and needs, how they prefer to communicate, and that
they can also be tutors, experts, mentors, specialists or volunteers. ADR 0011 kept an individual's needs private and
non-diagnostic; this ADR adds a separate, opt-in badge set that the owner may choose to show.

## Decisions

1. **Three fixed groups** (`lib/profile/badges.ts`), no free text:
   - features and needs: `mobility, hearing, vision, intellectual, autism, cerebral_palsy, speech, invisible`;
   - way of communicating: `oral, sign, captions, braille, aac`;
   - professional roles: `tutor, expert, mentor, specialist, volunteer`.
   The product owner chose the categories of the icon set, including diagnoses (autism, cerebral palsy, Down syndrome
   under "intellectual").
2. **Who picks**: an individual and a specialist for themself (all three groups, `/api/profile/badges`); a parent for
   each own child (features and communication only, `/api/children/{id}/badges`).
3. **Separate consent** for features and ways of communicating (`consent_version`, `consent_at`; a database check
   refuses them without it). Roles need none. Nothing ticked, or "Delete badges", deletes the row with the consent.
4. **One checkbox "Show badges in my profile", off by default**, under the icons. Off: only the owner sees the badges.
   On:
   - a specialist's badges appear on their catalog profile (signed-in users only, as the catalog);
   - an individual's badges appear to the specialist of each of their requests;
   - a child's badges appear to the specialist of a request in which the child is booked for lessons.
   Moderators, the admin user card and the public pages never show them.
5. **Icons** are own line drawings (`components/badge-icons.tsx`), always decorative next to visible text. "Invisible
   disability" uses a neutral dashed figure, not the trademarked Hidden Disabilities Sunflower.

## Permission matrix (rows added)

| Resource | Action | Role | Ownership / scope |
|---|---|---|---|
| Own badges | read, replace, delete | individual, specialist | own row only (session user) |
| Child's badges | replace, delete | parent | own children only; anyone else's child id → 404 |
| Specialist's shown badges | read | any signed-in user who can open the profile | `show_in_profile` only |
| Client's / child's shown badges | read | specialist | own request; child only if booked in that request's lessons; `show_in_profile` only |
| Any badges | read | moderator, admin | **not shown** |

## Data and migration

`web/db/migrations/0030_profile_badges.sql`: table `profile_badges` (one row per owner or per child), additive. Rollback:
`DROP TABLE profile_badges;`.

## Open points

- **Legal review before release**: showing disability-related data, especially about children, needs a lawful basis
  and consent text confirmed for each launch country. The consent version `2026-12-draft` is a placeholder.
- Uzbek, Karakalpak and English texts are first drafts and need a native-speaker review.
- The privacy page should mention badges after the legal review.
