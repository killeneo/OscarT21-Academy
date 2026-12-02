# ADR 0009: Complaints and the administrator's user card

Status: implemented 2026-12-01, not committed.

## Context

Users need a way to report a specialist profile or behaviour in a request chat, and staff need one place to review
reports. Administrators also asked for a card of a single parent or specialist; until now `admin/users` was only a list.

## Decisions (approved by the product owner)

1. **Where a complaint can be filed.**
   - On a specialist's public profile: **parents only**, about a published profile they can open.
   - In a request chat: **either side**, about the other side (`request_user`) or one of the other side's messages
     (`request_message`). Only while the chat exists (the request was accepted at some point); also after the request is
     completed or cancelled, because a problem may come to light later.
   - The server checks access on every filing; an unknown target and one the user cannot see both answer `404`.
2. **What a complaint holds.** A reason from a fixed list (`spam`, `fraud`, `abuse`, `inappropriate`, `fake_profile`,
   `safety`, `other`) and an optional text of up to 1000 characters (at least 10 characters for `other`). For a message, a
   copy of the message is stored when the complaint is filed, so editing or deleting the message later does not remove
   the evidence. The person reported is not notified.
3. **Spam protection.** One open complaint per reporter and target (a database unique index), at most 5 complaints per
   account in 24 hours (an advisory lock makes the count race-free), and a per-hour request rate limit.
4. **Who reviews complaints: moderators and administrators.** The section lives in moderation
   (`/[lang]/moderation/complaints`), and the administration panel links to it. Staff cannot open or decide a complaint
   they are a party to.
5. **State machine.** `new → in_review | resolved | rejected`, `in_review → resolved | rejected`. Decisions are final; a wrong
   decision is corrected by a new complaint, so the history never changes. `resolved` and `rejected` require a reason
   (5–1000 characters) that is visible to staff only; the reporter sees the status.
6. **Audit.** Opening a complaint card (`complaint.view`, since it can quote a chat message) and every decision
   (`complaint.in_review`, `complaint.resolved`, `complaint.rejected`, with the reason) go to `audit_events`, with the
   reported user as the target. Transitions are also kept in `complaint_events`.
7. **Reporter notification.** A final decision creates a `complaint_decision` notification (and an e-mail copy if enabled)
   that carries only the status. The reporter's own list is `/[lang]/complaints`.
8. **Going to the conversation.** The complaint card links to the existing audited staff view of the chat
   (`/[lang]/moderation/requests/[id]?complaint=…`). The reason field is pre-filled with the complaint number, and opening the
   chat still requires submitting a reason, which is audited (ADR 0006).
9. **The administrator's user card** (`/[lang]/admin/users/[id]`, administrators only). It shows the account and, by role:
   - a parent: how many child records and requests they have (no children's data);
   - a specialist: the public profile fields, counters and verification status, with no documents (those stay in
     moderation);
   - an organization: its name and status.

   It also shows complaints by and about the user. Every view is audited as `user.profile_view`.

## Data

Migration `0025_complaints.sql` (additive): the tables `complaints` and `complaint_events`. The notification kind
`complaint_decision` is added by extending `notifications_kind_check` in place, so kinds added by other migrations are kept.

## Rollback

See the migration header: drop the two tables, delete `complaint_decision` notifications and recreate the kind check
without it. The new routes (`/api/complaints`, `/api/moderation/complaints/*`, `/[lang]/complaints`,
`/[lang]/moderation/complaints/*`, `/[lang]/admin/users/[id]`) can be removed without touching older ones.

## Not in this step

Sanctions from the card itself (suspension stays in `admin/users`), complaints about organizations or reviews, and
attachments to complaints.
