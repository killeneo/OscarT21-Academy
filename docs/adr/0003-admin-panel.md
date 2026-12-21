# ADR 0003: Basic administration panel

Status: implemented 2026-11-25 as the next MVP item (TZ v2.0 section 8, stage 2 item 12); revisit when payments,
tariffs and organizations arrive.

## Scope of this step

- **Users** (`/[lang]/admin/users`): search by e-mail or name, filter by role and status, paginated (25). Suspend
  (reason required) and reactivate.
- **Specialist categories** (`/[lang]/admin/categories`): create, rename in `ru` / `uz` / `uz-cyrl` / `kaa` / `en`,
  reorder, hide and show. The TZ requires categories to be editable in the admin panel.
- **Action log** (`/[lang]/admin/audit`): administrators' actions and role changes (`audit_events`) together with
  moderators' verification decisions (`verification_events`), newest first.

Not in this step (need their own decisions or modules): orders, payments, refunds, tariffs, subscriptions, promotion,
courses, reviews, organizations, analytics.

## Decisions

1. **Administrators only.** Every page and API route checks `role = 'admin'` on the server; everyone else, moderators
   included, gets the same `404` as for a missing page. Moderators keep `/[lang]/moderation`.
2. **No role changes on the web.** Assigning `moderator` / `admin` stays with the operator command
   (`npm run user:role`, ADR 0002). An administrator cannot suspend their own account or another administrator, so a
   stolen administrator session cannot lock out the others.
3. **Suspension** sets `users.status = 'suspended'`, ends every session, refuses sign-in (existing behaviour of all
   sign-in routes) and hides the user's specialist profile from the catalog, the profile page and the "near you"
   list (queries check the owner's status). Reactivation brings the profile back without a new moderation, because the
   qualification check itself did not change. Verification status is not touched.
4. **Categories are never deleted** (profiles and requests reference them). A hidden category (`is_active = false`,
   migration `0012`) is not offered for new profiles, new requests or catalog filters; profiles that already use it
   keep it and can still be saved. The slug is permanent.
5. **Everything is logged** in `audit_events` with the acting administrator: `user.suspended` (with reason),
   `user.reactivated`, `category.created`, `category.updated`. The log page shows names and the target's e-mail to
   administrators only; it never shows documents.

## Rollback

Migration `0012` is additive and documents its rollback in the file header. The new routes (`/api/admin/*`,
`/[lang]/admin/*`) can be removed without touching older ones.

## Dashboard (2026-12-10)

`/[lang]/admin` is now the dashboard and the administrator's start page: `/[lang]` sends administrators there, and
the "Admin" link in the header opens it. Everything is on this one page, in five sections with an in-page contents
list: overall statistics, profiles, profile completeness, activity over a period and the organization list.

- **Administrators only**, checked on the server exactly like the other admin pages (`adminOnly`): signed-out
  visitors go to log in, everyone else gets 404.
- **Aggregates only.** Counts per value of one attribute at a time (no cross-tabulation), without names, e-mails or
  contacts. Children appear as one total count, never by age, needs or directions; `individual_profiles.needs` is
  not read. Demo profiles are counted apart. The organization list shows the organization's own name, type, city,
  status and completeness and links to the existing moderation card and the owner's account card, so viewing it is
  not logged separately.
- **Sign-ins are not kept as history** (sessions are deleted on sign-out and expiry), so "activity" counts live
  sessions and the people behind them by `last_seen_at`; adding a sign-in log needs its own decision.
- **Completeness** is the share of fixed profile items filled in (listed in `lib/admin/dashboard-rules.ts` and on
  the page), shown in four bands and as an average.
- **Activity** is grouped by day in `Asia/Tashkent` for 7, 30 or 90 days. Courses have no tables yet; the dashboard
  says so instead of showing a number.
- No migration: each query groups its table once. Indexes on `created_at` can be added when profiling shows a need.

## Layout (2026-12-15)

The dashboard was one long page, so the administration is now split, with one menu on every admin page (a side
column from 1024px, a sideways strip on phones):

- **Home** (`/[lang]/admin`): what waits for a staff decision (specialists awaiting moderation, pending
  organizations, open complaints; each links to its moderation queue), four key figures and the activity totals
  (the day-by-day table is folded away).
- **Statistics** (`/[lang]/admin/stats`): the aggregates, sessions, profile breakdowns and completeness, unchanged.
- **Organizations** (`/[lang]/admin/organizations`): the organization table and its filters, moved from the dashboard.
- **Users**: a compact table; suspending and erasing moved to the user card (a separate "Suspension and deletion"
  block), so the list has no destructive buttons.
- The menu also links the moderation queues with how many cases wait (`getAttention` in `lib/admin/dashboard.ts`,
  totals only). The moderation section keeps its own tabs.
- Charts (2026-12-15): activity is a column chart of one measure at a time (tiles with the period totals switch
  it, `?metric=`), breakdowns are bar lists and completeness a stacked bar of the four bands. Every chart is
  `aria-hidden`: a written summary, the legend and the folded day-by-day table carry the same numbers.
