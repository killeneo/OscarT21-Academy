# ADR 0015: Every qualification document is a moderation ticket

Status: plan approved by the product owner (2026-12-15); implemented on branch `feature/document-tickets`.
One question is still open: whether other users may download approved documents (see "Open question").

## Context

ADR 0002 moderates a specialist profile as a whole: documents are attachments to that case, locked while the
profile is in review or confirmed, and never public. The product owner asked for something more granular:

- each uploaded document is a ticket for staff in the «Модерация» section, with a «Рассмотреть» button;
- a ticket shows the user's profile and questionnaire on the left, the document (downloadable) on the right, with
  «Подтвердить» or a rejection with a reason (what is wrong, what to fix);
- an approved document appears on the person's profile with a «проверено» badge; until then neither the document nor
  the badge is shown at all.

## Decisions

1. **Ticket status on the document** (migration `0039_document_review.sql`): `verification_documents.review_status`
   `pending | approved | rejected`, with `reviewed_by`, `reviewed_at` and `review_reason`. A database check requires a
   reason exactly when the document is rejected. Documents uploaded earlier start as `pending`.
2. **State machine** (`lib/verification/document-review.ts`, unit-tested):
   `pending → approved` (approve), `pending → rejected` (reject, reason), `approved → rejected` (revoke, reason).
   A rejected document stays rejected; the owner uploads a corrected file, which is a new ticket.
3. **Independent of the profile workflow.** Approving or rejecting a document does not change the profile's
   verification status, and the profile decision does not change documents. Uploads are open in every profile status
   except `blocked` (before: only `draft` and `needs_documents`). The owner may delete pending and rejected documents
   at any time, approved ones only while the profile is editable. Rejected documents do not count towards the limit
   of 10 nor towards the automated pre-check.
4. **Staff pages**: tab «Документы» in the moderation sections, `/[lang]/moderation/documents` (queue by status, oldest
   pending first) and `/[lang]/moderation/documents/{id}` (two columns, one column on narrow screens). Decisions go to
   `POST /api/moderation/documents/{id}` `{action: approve | reject | revoke, reason}`: same-origin, session, staff
   role, the shared moderation rate limit.
5. **Nobody reviews their own document.** For a moderator who owns the profile, the ticket page, the queue entry and
   the API answer exactly as for an unknown id.
6. **Short-lived signed download links for staff** (`lib/verification/download-token.ts`): HMAC-SHA256 over document
   id, viewer id and an expiry 5 minutes ahead, keyed by `DOCUMENT_URL_SECRET` (required in production; a random
   per-process secret in development). The route still requires the session and checks the role again: a link alone,
   another viewer's link, an expired or altered link all get `404`. The owner downloads their own documents by session,
   as before. Tokens are never logged.
7. **Audit**: opening a ticket is logged in `document_access_log` (`review_open`), every download as before
   (`view`); every decision in `document_review_events` (no foreign keys, so it outlives the document) and in
   `audit_events` (`document.approve | document.reject | document.revoke`, ids and statuses only). File names and
   contents never reach a log.
8. **The owner learns about a decision** through the notification `document_decision` (in-app and the e-mail copy,
   which carries no reason) and reads each document's status and the rejection reason on the documents page.
9. **Profile display**: a card «Проверенные документы» lists approved documents only: the title (the file name
   without its extension), the document type and the badge. Pending and rejected documents are never shown. The
   profile itself is shown to signed-in users only, as the catalog.

## Open question: may other users download approved documents?

To be answered by the product owner ("уточнить у мамы"). Until then the privacy-safe default applies: **title and
badge only**. The switch is the environment variable `PUBLIC_DOCUMENT_DOWNLOADS`:

- unset or anything but `true` (default): no download link on the profile; the download route refuses other users;
- `true`: a signed-in user who can open the profile gets a download link signed for them (5 minutes); only approved
  documents of a published profile; every download is logged.

If the answer is "yes", the texts that promise "only you and the moderators see the files"
(`verification.privacy`, `verification.review.ownerNote`) must change with the switch, and the legal review of
publishing diploma scans (personal data of the specialist) must come first.

## Permission matrix (rows added)

| Resource | Action | Role | Ownership / scope |
|---|---|---|---|
| Document ticket queue | read | moderator, admin | all tickets except their own |
| Document ticket | read (profile, questionnaire, document metadata) | moderator, admin | not their own; logged |
| Document ticket | approve, reject, revoke | moderator, admin | not their own; reason for reject / revoke |
| Document file | download | owner | session |
| Document file | download | moderator, admin | session + link signed for them, 5 minutes |
| Document file | download | any signed-in user | only with `PUBLIC_DOCUMENT_DOWNLOADS=true`, approved, published profile, signed link |
| Approved document title and badge | read | any signed-in user who can open the profile | approved only |

## Rollback

Revert the branch and run the SQL in the header of migration `0039`. Stored files are not touched. Without the
migration rollback the old code still works: it ignores the new columns, but would again require staff downloads by
session only.
