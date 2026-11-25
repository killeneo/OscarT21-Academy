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
