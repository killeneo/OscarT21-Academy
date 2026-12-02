-- Complaints (ADR 0009): a parent reports a specialist profile; either side of a request chat reports the other side
-- or one of their messages. Moderators and administrators handle them through an explicit state machine
-- (new -> in_review -> resolved | rejected); every decision is kept in complaint_events and audit_events, and the
-- reporter is notified of the decision (status code only). Additive only.
--
-- Rollback (loses all complaints):
--   DROP TABLE complaint_events, complaints;
--   DELETE FROM notifications WHERE kind = 'complaint_decision';
--   and recreate notifications_kind_check without 'complaint_decision'.

CREATE TABLE complaints (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  target_type           text NOT NULL CHECK (target_type IN ('specialist_profile', 'request_user', 'request_message')),
  specialist_profile_id uuid REFERENCES specialist_profiles (id) ON DELETE SET NULL,
  request_id            uuid REFERENCES service_requests (id) ON DELETE SET NULL,
  message_id            uuid REFERENCES request_messages (id) ON DELETE SET NULL,
  -- Who the complaint is about (NULL for a demo profile without an account, or after the account is deleted).
  reported_user_id      uuid REFERENCES users (id) ON DELETE SET NULL,
  reason                text NOT NULL CHECK (reason IN ('spam', 'fraud', 'abuse', 'inappropriate', 'fake_profile', 'safety', 'other')),
  body                  text NOT NULL DEFAULT '' CHECK (char_length(body) <= 1000),
  -- The reported message as it was when the complaint was filed (its author may edit or delete it later).
  -- Shown to moderators and administrators only; never written to logs.
  message_snapshot      text NOT NULL DEFAULT '' CHECK (char_length(message_snapshot) <= 2000),
  status                text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_review', 'resolved', 'rejected')),
  -- The staff member's decision reason; staff-only (the reporter sees the status).
  resolution            text NOT NULL DEFAULT '' CHECK (char_length(resolution) <= 1000),
  handled_by            uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  closed_at             timestamptz,
  -- A closed complaint always has a decision reason and a closing time.
  CHECK ((status IN ('resolved', 'rejected')) = (closed_at IS NOT NULL)),
  CHECK (status NOT IN ('resolved', 'rejected') OR resolution <> '')
);
CREATE INDEX complaints_queue_idx ON complaints (status, created_at DESC, id);
CREATE INDEX complaints_reporter_idx ON complaints (reporter_user_id, created_at DESC);
CREATE INDEX complaints_reported_idx ON complaints (reported_user_id, created_at DESC);
-- One open complaint per reporter and target (a profile, a request's other side, or a message).
CREATE UNIQUE INDEX complaints_open_unique ON complaints
  (reporter_user_id, target_type, (coalesce(message_id, request_id, specialist_profile_id)))
  WHERE status IN ('new', 'in_review');

CREATE TABLE complaint_events (
  id            bigserial PRIMARY KEY,
  complaint_id  uuid NOT NULL REFERENCES complaints (id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  from_status   text,
  to_status     text NOT NULL,
  reason        text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX complaint_events_complaint_idx ON complaint_events (complaint_id, id);

-- New notification kind. The constraint is extended in place, so kinds added by other migrations are kept.
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c WHERE c.conname = 'notifications_kind_check' AND c.conrelid = 'notifications'::regclass;
  IF def IS NULL THEN
    RAISE EXCEPTION 'notifications_kind_check not found';
  END IF;
  IF position('complaint_decision' IN def) = 0 THEN
    IF position(']' IN def) = 0 THEN
      RAISE EXCEPTION 'unexpected notifications_kind_check: %', def;
    END IF;
    ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
    EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check '
         || regexp_replace(def, '\]', ', ''complaint_decision''::text]');
  END IF;
END $$;
