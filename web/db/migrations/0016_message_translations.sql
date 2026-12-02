-- Machine translations of chat messages (ADR 0007), made on demand and cached so a message is paid for once per
-- language. A translation is a copy of the message text in another language: it is deleted when the message is
-- edited or deleted (by the service) and with the message (cascade).
--
-- Rollback: DROP TABLE request_message_translations;

CREATE TABLE request_message_translations (
  message_id      uuid NOT NULL REFERENCES request_messages (id) ON DELETE CASCADE,
  -- Provider language codes: ru, en, uz (Latin), uzbcyr (Uzbek Cyrillic).
  target_lang     text NOT NULL CHECK (target_lang IN ('ru', 'en', 'uz', 'uzbcyr')),
  body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 6000),
  source_lang     text CHECK (source_lang IS NULL OR source_lang ~ '^[a-z]{2,8}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, target_lang)
);
