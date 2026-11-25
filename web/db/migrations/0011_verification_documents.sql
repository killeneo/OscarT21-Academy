-- Qualification documents and moderation (TZ section 6).
-- A specialist uploads documents and sends the questionnaire for review; an automated pre-check writes a report;
-- only a moderator confirms, asks for more documents, rejects or blocks. Every status change is recorded.
--
-- Rollback (loses uploaded document metadata and moderation history; files in DOCUMENT_STORAGE_DIR stay on disk):
--   DROP TABLE audit_events, document_access_log, verification_events, verification_documents;
--   DROP TYPE document_kind;
--   ALTER TABLE specialist_profiles DROP COLUMN education, DROP COLUMN workplace, DROP COLUMN qualification,
--     DROP CONSTRAINT specialist_profiles_published_confirmed,
--     ADD CONSTRAINT specialist_profiles_check1
--       CHECK (NOT is_published OR verification_status IN ('awaiting_moderation', 'confirmed'));

-- Questionnaire fields from TZ 6, stage 1. What verification is based on; locked once the profile is in review.
ALTER TABLE specialist_profiles
  ADD COLUMN education     text NOT NULL DEFAULT '' CHECK (char_length(education) <= 500),
  ADD COLUMN workplace     text NOT NULL DEFAULT '' CHECK (char_length(workplace) <= 200),
  ADD COLUMN qualification text NOT NULL DEFAULT '' CHECK (char_length(qualification) <= 1000);

-- Only a profile a moderator confirmed may be public (before: also while awaiting moderation).
-- Profiles published without confirmation (development seed data only) are hidden, not deleted.
UPDATE specialist_profiles SET is_published = false WHERE is_published AND verification_status <> 'confirmed';
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'specialist_profiles'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%is_published%awaiting_moderation%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE specialist_profiles DROP CONSTRAINT %I', c);
  END IF;
END $$;
ALTER TABLE specialist_profiles
  ADD CONSTRAINT specialist_profiles_published_confirmed CHECK (NOT is_published OR verification_status = 'confirmed');

CREATE TYPE document_kind AS ENUM ('diploma', 'certificate', 'training', 'qualification');

-- Metadata only. The file lives in private storage under the row id (see lib/verification/storage.ts) and is
-- served only through an authorised route. No file name or content is ever logged.
CREATE TABLE verification_documents (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  kind                  document_kind NOT NULL,
  file_name             text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  mime_type             text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes            integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256                bytea NOT NULL CHECK (octet_length(sha256) = 32),
  created_at            timestamptz NOT NULL DEFAULT now(),
  -- The same file twice in one profile is refused; the same file in different profiles is a duplicate warning.
  UNIQUE (specialist_profile_id, sha256)
);
CREATE INDEX verification_documents_profile_idx ON verification_documents (specialist_profile_id, created_at);
CREATE INDEX verification_documents_sha256_idx ON verification_documents (sha256);

-- Verification history: who (NULL = the system), when, from which status to which, and why.
-- `details` holds the automated check report (check codes and results only, no personal data).
CREATE TABLE verification_events (
  id                    bigserial PRIMARY KEY,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  actor_user_id         uuid REFERENCES users (id) ON DELETE SET NULL,
  from_status           verification_status,
  to_status             verification_status NOT NULL,
  reason                text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  details               jsonb,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_events_profile_idx ON verification_events (specialist_profile_id, id);

-- Every upload, download and deletion of a document. No foreign keys, so entries outlive deleted documents.
CREATE TABLE document_access_log (
  id                    bigserial PRIMARY KEY,
  document_id           uuid NOT NULL,
  specialist_profile_id uuid NOT NULL,
  actor_user_id         uuid,
  action                text NOT NULL CHECK (action IN ('upload', 'view', 'delete')),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_access_log_document_idx ON document_access_log (document_id, id);

-- Privileged actions outside the verification workflow (for now: role changes from the operator command).
-- actor_user_id NULL = operator command run with database access.
CREATE TABLE audit_events (
  id             bigserial PRIMARY KEY,
  actor_user_id  uuid,
  action         text NOT NULL CHECK (action ~ '^[a-z_.]{1,60}$'),
  target_user_id uuid,
  details        jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_target_idx ON audit_events (target_user_id, id);
