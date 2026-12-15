-- 2026-12-15: every qualification document is its own moderation ticket (ADR 0015).
--
-- An upload creates a `pending` document; a moderator or administrator approves it or rejects it with a reason; an
-- approved document can be withdrawn (rejected with a reason). Only approved documents appear on the public profile,
-- with a "verified" badge. The profile-level verification workflow (ADR 0002) is unchanged.
-- Documents uploaded before this migration start as `pending`: nothing becomes "verified" without a decision.
--
-- Rollback (loses document decisions and their history):
--   DROP TABLE document_review_events;
--   ALTER TABLE verification_documents DROP CONSTRAINT verification_documents_review_reason,
--     DROP COLUMN review_status, DROP COLUMN reviewed_by, DROP COLUMN reviewed_at, DROP COLUMN review_reason;
--   DROP TYPE document_review_status;
--   DELETE FROM document_access_log WHERE action = 'review_open';
--   ALTER TABLE document_access_log DROP CONSTRAINT document_access_log_action_check,
--     ADD CONSTRAINT document_access_log_action_check CHECK (action IN ('upload', 'view', 'delete'));
--   DELETE FROM notifications WHERE kind = 'document_decision';  (then restore notifications_kind_check without it)

CREATE TYPE document_review_status AS ENUM ('pending', 'approved', 'rejected');

ALTER TABLE verification_documents
  ADD COLUMN review_status document_review_status NOT NULL DEFAULT 'pending',
  ADD COLUMN reviewed_by   uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN reviewed_at   timestamptz,
  ADD COLUMN review_reason text NOT NULL DEFAULT '' CHECK (char_length(review_reason) <= 1000),
  -- A rejection always says why; a pending or approved document carries no reason.
  ADD CONSTRAINT verification_documents_review_reason
    CHECK ((review_status = 'rejected') = (btrim(review_reason) <> ''));

-- The ticket queue: one status, oldest first.
CREATE INDEX verification_documents_review_idx ON verification_documents (review_status, created_at, id);

-- Decision history of a document ticket. No foreign keys, so it outlives deleted documents and accounts.
-- Ids and status codes only: never a file name or file content.
CREATE TABLE document_review_events (
  id                    bigserial PRIMARY KEY,
  document_id           uuid NOT NULL,
  specialist_profile_id uuid NOT NULL,
  actor_user_id         uuid,
  from_status           document_review_status,
  to_status             document_review_status NOT NULL,
  reason                text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_review_events_document_idx ON document_review_events (document_id, id);

-- Staff opening a ticket (the user's profile data next to the document) is an access of its own.
ALTER TABLE document_access_log DROP CONSTRAINT document_access_log_action_check,
  ADD CONSTRAINT document_access_log_action_check CHECK (action IN ('upload', 'view', 'delete', 'review_open'));

-- New notification kind. The constraint is extended in place, so kinds added by other migrations are kept.
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c WHERE c.conname = 'notifications_kind_check' AND c.conrelid = 'notifications'::regclass;
  IF def IS NULL THEN
    RAISE EXCEPTION 'notifications_kind_check not found';
  END IF;
  IF position('document_decision' IN def) = 0 THEN
    IF position(']' IN def) = 0 THEN
      RAISE EXCEPTION 'unexpected notifications_kind_check: %', def;
    END IF;
    ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
    EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
         || regexp_replace(def, '\]', ', ''document_decision''::text]');
  END IF;
END $$;
