# ADR 0002: Qualification documents and moderation

Status: accepted by the product owner (2026-11-23) for the MVP; revisit with the hosting ADR and before launch.
Amended by ADR 0015 (2026-12-15): every document is its own moderation ticket, approved documents appear on the
profile, and staff download through short-lived signed links.

## Context

TZ v2.0, section 6: a specialist fills in a questionnaire, uploads documents, an automated pre-check prepares the
case, and a moderator decides. The automated check must never confirm anyone on its own. Before this change a
specialist profile could not reach the catalog at all: there was no upload and no moderator. Documents (diplomas,
certificates) are personal data; the hosting and data-residency review for Uzbekistan is still open.

## Decisions

1. **Storage behind an interface** (`web/lib/verification/storage.ts`). Driver for now: a private directory
   (`DOCUMENT_STORAGE_DIR`, development default `web/.data/documents`, git-ignored), files named by database id only,
   mode `0600`, never overwritten. Production needs the variable set (otherwise uploads answer `503`). A private
   S3-compatible bucket in a legally acceptable region replaces it after the hosting decision. **No documents on
   Vercel.** No new dependency.
2. **Automated pre-check without OCR** (`auto-check.ts`): required questionnaire fields, at least one diploma, file
   types, the same file in another specialist's profile (SHA-256), other profiles with the same name. Text recognition
   is shown as "not performed yet". `fail` items block sending; `warn` items go to the moderator. OCR needs either a
   heavy local dependency or an external service that would receive diploma scans: a separate decision.
3. **Moderators are appointed by an operator command** (`npm run user:role`), which needs database access, records
   `audit_events` and ends the user's sessions. No web endpoint can assign `moderator` or `admin`.
4. **Only confirmed profiles are public** (constraint `specialist_profiles_published_confirmed`, migration `0011`).
   The public card shows the badge and the education the specialist stated; scans are never public.

## Workflow

`draft` / `needs_documents` → (specialist: send) `submitted` → `auto_check` → `awaiting_moderation` → (moderator)
`confirmed` | `needs_documents` | `rejected` | `blocked`; `confirmed` → `needs_documents` | `blocked`. Every step is a
row in `verification_events` (actor, from, to, reason, the check report). Every decision except approval needs a
reason, which the specialist sees. Nobody decides on their own profile. While a profile is in review or decided, the
questionnaire basis (name, specialization, experience, education, workplace, qualification) and the documents are
locked; service details (prices, formats, about) stay editable.

## Upload and download rules

- One file per request, raw body; kind and percent-encoded name in headers (never in the URL); same-origin check,
  session, specialist role, 30 uploads per hour.
- At most 10 MB (checked from `Content-Length` and while streaming), at most 10 documents, the same file once.
- Type from the content only: PDF, JPEG, PNG. No SVG, HTML, Office or archives. PDFs with `/JavaScript`, `/Launch`,
  `/EmbeddedFile`, `/RichMedia` or `/XFA` are refused (a heuristic: names inside compressed object streams are not
  seen).
- Download only for the owner and moderators / administrators; everyone else gets `404`. Always
  `Content-Disposition: attachment`, `nosniff`, `CSP: sandbox`, `no-store`. Every upload, download and deletion is in
  `document_access_log`, which has no foreign keys so it outlives deleted documents.
- File names and contents are never logged.

## Accepted risks until production

- Files are not re-encoded and not scanned for malware (needs new dependencies or a service). The risk falls on the
  moderator who opens a file; the moderation page tells them to open files in a viewer without network access.
- Retention and deletion periods for documents are not set; they need the legal review. Deleting a document removes
  the row first and the file after the commit, so a failure leaves an orphan file, never a row without a file.
  Account deletion does not exist yet.
- Disk storage has no encryption of its own: the disk must be encrypted and backed up by the host.

## Rollback

Migration `0011` documents its own rollback in the file header. The routes are new (`/api/verification/*`,
`/api/moderation/*`, `/[lang]/verification`, `/[lang]/moderation`) and can be removed without touching older ones.
`POST /api/profile/onboarding` no longer sends a profile for review (`submit` is ignored); that moved to
`POST /api/verification/submit`.
