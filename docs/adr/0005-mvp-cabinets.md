# ADR 0005: MVP cabinets — services, parent cabinet, organizations

Status: implemented 2026-11-26 to close the remaining MVP items of TZ v2.0 (section 15 "Обязательно для MVP",
stage 2 items 3–5) that need no external decision.

## Specialist services (module 3)

`specialist_services`: up to 20 per profile, each with a title, description, format (online / in person / either),
price in UZS and an optional duration. Edited in `/settings`, live at once (like prices), shown on the profile page.
A blocked profile cannot change them; nobody else's service can be edited or deleted (404).

## Parent cabinet (module 4)

- **Children** (`child_profiles`): an optional short label (explicitly not a name), a birth year for ages 0–18 and up
  to 10 help directions. Nothing else is accepted or stored; the form says not to enter names or diagnoses. Visible to
  the parent only, never shared with specialists or shown publicly. **Before release a lawyer must confirm the legal
  basis for keeping these data** (CLAUDE.md, section 5).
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
