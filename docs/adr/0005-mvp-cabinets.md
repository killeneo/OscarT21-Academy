# ADR 0005: MVP cabinets — services, parent cabinet, organizations

Status: implemented 2026-11-26 to close the remaining MVP items of TZ v2.0 (section 15 "Обязательно для MVP",
stage 2 items 3–5) that need no external decision.

## Specialist services (module 3)

`specialist_services`: up to 20 per profile, each with a title, description, format (online / in person / either),
price in UZS and an optional duration. Edited in `/settings`, live at once (like prices), shown on the profile page.
A blocked profile cannot change them; nobody else's service can be edited or deleted (404).

## Parent cabinet (module 4)

- **Children** (`child_profiles`): an optional first name (changed 2026-12-01 on the product owner's decision; it was a label that explicitly was not a name; the form asks for the first name only, without surname or diagnosis), a birth year for ages 0–18 and up
  to 10 help directions. Nothing else is accepted or stored; the form says not to enter diagnoses or medical details. Visible to
  the parent only, never shared with specialists or shown publicly. **Before release a lawyer must confirm the legal
  basis for keeping these data** (CLAUDE.md, section 5).
- **What is important to know about a child** (added 2026-12-01, migration `0026`): ticked notes from a fixed list of
  practical, non-diagnostic items (speech, sensitivity to noise or light, calm pace, visual cues, adult nearby,
  hearing, vision, mobility, attention, routine), stored as slugs in `child_profiles.needs`. No free text and no
  diagnoses. Same visibility as the rest of the child record: the parent only, not shared with specialists. This is
  disability-related information about a child, so the legal review above applies to it with extra weight; the list
  can be shortened without a data migration.
  An "Other" item (migration `0027`, `child_profiles.needs_other`) reveals a one-line text field of up to 200
  characters, added on the product owner's request; it is the only free text here, so it is also parent-only and the
  form asks not to enter diagnoses, surnames or contacts.
- **Which child needs a specialist works with** (added 2026-12-01, migration `0028`, `specialist_profiles.child_needs`):
  the same fixed list without "other", ticked in the specialist's settings (`/api/profile/child-needs`, any non-locked
  state: it is a service detail, not part of the verified questionnaire) and shown on the public profile. In the
  catalog a parent can tick "only those who work with my child's needs" per child (`needs` in the URL, own children
  only): a specialist stays only if they ticked every listed need of at least one ticked child; a specialist who ticked
  nothing disappears for such parents. The filter is opt-in, and the child's needs never leave the server or reach the
  specialist: only the resulting list is shown. A child's "other" note is not matched (free text).
- **When a child can have sessions** (added 2026-11-29, migration `0017`): per child, in `/settings`. Weekdays with
  up to 6 intervals each on a 30-minute grid (`00:00`–`24:00`), in one of the offered time zones (wall-clock time, no
  UTC conversion); overlapping intervals are refused, back-to-back ones joined (`lib/cabinet/availability.ts`). Stored
  as `child_profiles.availability` (jsonb) and `availability_tz`; read, replaced and cleared only by the parent through
  `/api/children/[id]/availability` (anyone else's id is a 404, other roles 403). Decided by the product owner: the
  specialist sees it **only as a copy the parent sends** — the request form prefills "convenient time" with the
  schedule of a chosen child (editable, or "don't fill in"); the field now holds 300 characters. Specialists never read
  the child record itself.
- **Favourites** (`favorite_specialists`) and **viewing history** (`profile_views`, the latest 50, written after the
  page is sent, clearable): own rows only, listed on `/account`; hidden or suspended profiles drop out of the lists.

## Organizations (module 7)

- The owner edits the profile at `/[lang]/organization`: name, type, city, description, services, programmes,
  address and public contacts (phone normalised to `+digits`, `https://` website only, e-mail). A confirmed e-mail is
  required, as before.
- `organization_status`: `draft → pending` (owner) `→ approved | rejected` (moderator), `blocked` from any review
  state; a rejected profile can be fixed and sent again; a blocked one is locked. Renaming or changing the type of an
  approved profile sends it back to `pending` — both in the cabinet and through the older onboarding form.
- Only approved organizations of active owners appear in `/[lang]/organizations` and their page; owners and staff see
  a preview. Signed-in users only, like the specialist catalog.
- Moderators decide at `/[lang]/moderation/organizations` (reason required except for approval; nobody decides on
  their own). Decisions go to `audit_events` and notify the owner (`organization_decision`).

## Catalog access

Decided by the product owner on 2026-11-26: the specialist and organization catalogs and their profile pages are for
signed-in users only (the server redirects visitors to sign in). The public landing page shows sample cards, not real
profiles, and the catalogs are not in the sitemap.

## Not in this step

- Organization staff accounts and a linked "team" of specialists (needs the tenancy decision), requests to
  organizations, corporate training.
- Photos and video presentations of specialists (need public file storage / a video provider).
- "Ask a question" button (needs a decision between messaging and a request type).
- Payments, reviews tied to paid orders, subscriptions, promotion, courses (commercial stage 3 of the TZ).

## Rollback

Migration `0014` is additive and lists its rollback in the header.

## Parent questionnaire (2026-12-06, migration `0036`)

- `parent_profiles` (one row per parent account, own rows only through `/api/profile/onboarding`): first and last name
  (also written to `users.display_name`), district (free text; the city stays in `users.city`), contact phone and
  e-mail with a "show" switch each, the relation to the child (`mother`, `father`, `guardian`, `trustee`, `legal_rep`,
  `other_rep`), family goals (fixed list, at least one) and opportunities (fixed list, optional: "none" is a valid
  answer). The preferred language is the interface language (`users.locale`). Saving needs at least one child.
- `child_profiles` gains the child's city, interests and abilities, and education / current occupation (short free
  text; the form asks for no surname, diagnosis or contacts). The name field is now "name or nickname".
- No photo upload for parents (photo upload is switched off for now); the drawn figure follows the relation (mother,
  father, neutral otherwise).
- **Passing a child's card with a request** (decided by the product owner, built 2026-12-06, migration `0037`): in the
  request form a parent picks one of their own children and ticks a separate consent ("pass the card"); without the
  tick nothing about the child is sent, and the server refuses a child id without it (`consent_required`) or one that
  is not the sender's own (`invalid_input`). `service_requests.child_id` and `child_shared_at` (when the consent was
  given) record it. The addressed specialist then sees, on the request page only, the child's current name or
  nickname, age, city, interests, education and "important to know" notes, and the parent's relation to the child
  with only the contacts the parent switched on in their questionnaire. Both disappear once the request is declined or
  cancelled, and deleting the child ends the sharing. Nothing is copied into the request; other specialists, other
  parents and anyone else see none of it. The parent sees which child's card went with the request. The legal review
  noted above (child and disability-related data, guardian consent wording) is still required before launch.
