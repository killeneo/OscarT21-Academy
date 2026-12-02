-- Regular lessons: after a specialist accepts a request, the parent books fixed weekly slots (e.g. Mon and Thu
-- 16:00–17:00) for one of their children, inside the specialist's free time and the child's time. Additive only.
--
-- lesson_series.slots: [{ "day": 1..7, "start": minutes, "end": minutes }] in the specialist's zone `timezone` at
-- booking time (checked by lib/lessons/schedule.ts).
--
-- lesson_slot_holds: one row per booked 30-minute cell of the week in UTC (0 = Monday 00:00 UTC … 335). The unique
-- indexes make double booking of a specialist or of a child impossible even for concurrent requests, and stay right if
-- someone later changes their time zone. Rows live only while the series is active (deleted on cancellation).
--
-- Rollback:
--   DROP TABLE lesson_slot_holds, lesson_series;
--   DELETE FROM notifications WHERE kind IN ('lesson_booked', 'lesson_cancelled', 'diary_entry');
--   (and restore the notifications kind check from 0015)

CREATE TABLE lesson_series (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id            uuid NOT NULL REFERENCES service_requests (id) ON DELETE CASCADE,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  parent_user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- The child disappears from the series when the parent deletes the child record; the series and the specialist's
  -- holds stay until one side cancels it (the pages show "child record removed").
  child_id              uuid REFERENCES child_profiles (id) ON DELETE SET NULL,
  -- Optional subject or goal, one line. The form asks not to write diagnoses or names.
  subject               text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 80),
  slots                 jsonb NOT NULL CHECK (jsonb_typeof(slots) = 'array' AND jsonb_array_length(slots) BETWEEN 1 AND 7),
  timezone              text NOT NULL CHECK (timezone ~ '^[A-Za-z]+/[A-Za-z_]+$' AND char_length(timezone) <= 40),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  cancelled_at          timestamptz,
  cancelled_by          uuid REFERENCES users (id) ON DELETE SET NULL,
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
-- One active series per request.
CREATE UNIQUE INDEX lesson_series_active_request_key ON lesson_series (request_id) WHERE status = 'active';
CREATE INDEX lesson_series_specialist_idx ON lesson_series (specialist_profile_id, status);
CREATE INDEX lesson_series_parent_idx ON lesson_series (parent_user_id, status);

CREATE TABLE lesson_slot_holds (
  series_id             uuid NOT NULL REFERENCES lesson_series (id) ON DELETE CASCADE,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  child_id              uuid REFERENCES child_profiles (id) ON DELETE SET NULL,
  cell                  smallint NOT NULL CHECK (cell BETWEEN 0 AND 335),
  PRIMARY KEY (series_id, cell)
);
CREATE UNIQUE INDEX lesson_slot_holds_specialist_key ON lesson_slot_holds (specialist_profile_id, cell);
CREATE UNIQUE INDEX lesson_slot_holds_child_key ON lesson_slot_holds (child_id, cell) WHERE child_id IS NOT NULL;

-- Both sides hear about bookings and cancellations; parents hear about new diary entries (0020).
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('request_new', 'request_status', 'request_message', 'verification_decision', 'organization_decision',
                  'lesson_booked', 'lesson_cancelled', 'diary_entry'));
