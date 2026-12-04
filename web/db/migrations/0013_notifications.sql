-- Notifications (TZ section 4 steps 6 and 9, cabinet modules 4 and 5): on the site and, optionally, by e-mail.
-- A notification holds only a kind, the related object's id and a status code: no names, phones, comments or reasons.
-- The page builds its text from translations; the recipient opens the related page to see details they may see.
--
-- Rollback:
--   DROP TABLE notifications;
--   ALTER TABLE users DROP COLUMN notify_email, DROP COLUMN locale;

CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('request_new', 'request_status', 'verification_decision')),
  entity_id  uuid,
  status     text CHECK (status IS NULL OR status ~ '^[a-z_]{1,40}$'),
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC, id);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- E-mail copies of notifications can be switched off by the user. The language of those e-mails: set at sign-up when
-- known and changeable in settings; NULL means Russian.
ALTER TABLE users
  ADD COLUMN notify_email boolean NOT NULL DEFAULT true,
  ADD COLUMN locale       text CHECK (locale IS NULL OR locale IN ('ru', 'uz', 'uz-cyrl', 'kaa', 'en'));
