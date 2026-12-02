-- Lesson diary, test version (ADR 0008): per lesson of a series, the topic, homework, an optional grade and a comment.
-- Written by the specialist of the series; read by the parent of the series. No diagnoses (the form says so).
-- Additive only.
--
-- Rollback:
--   DROP TABLE diary_entries;

CREATE TABLE diary_entries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id      uuid NOT NULL REFERENCES lesson_series (id) ON DELETE CASCADE,
  lesson_date    date NOT NULL,
  topic          text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 200),
  homework       text NOT NULL DEFAULT '' CHECK (char_length(homework) <= 1000),
  grade          smallint CHECK (grade IS NULL OR grade BETWEEN 1 AND 5),
  comment        text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
  author_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, lesson_date)
);
CREATE INDEX diary_entries_series_idx ON diary_entries (series_id, lesson_date DESC);
