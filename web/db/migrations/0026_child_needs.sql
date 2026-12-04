-- What is important to know about a child: a fixed list of practical, non-diagnostic notes the parent ticks (for
-- example "needs a calm pace", "sensitive to noise"). Slugs only, checked by the application against a fixed list
-- (lib/cabinet/validate.ts CHILD_NEEDS); no free text and no diagnoses. Same visibility as the rest of the child
-- record: the parent only, never shared with specialists or shown publicly. Additive only.
--
-- Rollback:
--   ALTER TABLE child_profiles DROP COLUMN needs;

ALTER TABLE child_profiles
  ADD COLUMN needs text[] NOT NULL DEFAULT '{}' CHECK (cardinality(needs) <= 12);
