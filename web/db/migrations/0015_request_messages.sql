-- Chat between the two sides of a service request (ADR 0006). Opens when the specialist accepts the request;
-- read-only once the request is completed or cancelled. Messages can be edited and deleted by their author, can
-- answer another message of the same request, and can carry PDF / JPEG / PNG attachments kept in private storage.
-- Moderators and administrators may read a chat only through an audited view.
--
-- Rollback (loses all messages; attachment files in DOCUMENT_STORAGE_DIR/chat stay on disk):
--   DROP TABLE request_message_reads, request_message_attachments, request_messages;
--   DROP SEQUENCE request_message_seq;
--   DELETE FROM notifications WHERE kind = 'request_message';
--   (and restore the notifications kind check from 0014)

-- Every insert, edit and deletion takes a new value, so a client polling with "after = the last value I saw" also
-- receives edits and deletions, not only new messages.
CREATE SEQUENCE request_message_seq;

CREATE TABLE request_messages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id     uuid NOT NULL REFERENCES service_requests (id) ON DELETE CASCADE,
  author_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- Empty only for a message that consists of attachments or was deleted (the service enforces the first case).
  body           text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  reply_to_id    uuid,
  seq            bigint NOT NULL DEFAULT nextval('request_message_seq'),
  created_at     timestamptz NOT NULL DEFAULT now(),
  edited_at      timestamptz,
  -- Deletion keeps a tombstone so answers to the message stay in place; the text and the files are removed.
  deleted_at     timestamptz,
  UNIQUE (request_id, id),
  -- An answer can only point to a message of the same request.
  FOREIGN KEY (request_id, reply_to_id) REFERENCES request_messages (request_id, id),
  CHECK (deleted_at IS NULL OR body = '')
);
CREATE INDEX request_messages_request_idx ON request_messages (request_id, created_at, id);
CREATE INDEX request_messages_seq_idx ON request_messages (request_id, seq);

-- Metadata only; the file lives in private storage under the row id. message_id NULL = uploaded, not sent yet
-- (visible to the uploader only, removed after a day).
CREATE TABLE request_message_attachments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id       uuid NOT NULL REFERENCES service_requests (id) ON DELETE CASCADE,
  message_id       uuid,
  uploader_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  file_name        text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
  mime_type        text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes       integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
  sha256           bytea NOT NULL CHECK (octet_length(sha256) = 32),
  created_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (request_id, message_id) REFERENCES request_messages (request_id, id) ON DELETE CASCADE
);
CREATE INDEX request_message_attachments_message_idx ON request_message_attachments (message_id);
CREATE INDEX request_message_attachments_pending_idx ON request_message_attachments (request_id, uploader_user_id) WHERE message_id IS NULL;

-- How far each side has read (drives unread counters).
CREATE TABLE request_message_reads (
  request_id   uuid NOT NULL REFERENCES service_requests (id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL,
  PRIMARY KEY (request_id, user_id)
);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('request_new', 'request_status', 'request_message', 'verification_decision', 'organization_decision'));
