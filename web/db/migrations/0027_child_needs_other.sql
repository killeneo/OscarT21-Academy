-- "Other" in the list of what is important to know about a child (0026): a short free-text note, one line, up to 200
-- characters, shown only when the parent ticked "other". Same visibility as the rest of the child record: the parent
-- only, never shared with specialists or shown publicly. The form asks not to enter diagnoses or surnames. Additive.
--
-- Rollback:
--   UPDATE child_profiles SET needs = array_remove(needs, 'other');
--   ALTER TABLE child_profiles DROP COLUMN needs_other;

ALTER TABLE child_profiles
  ADD COLUMN needs_other text NOT NULL DEFAULT '' CHECK (char_length(needs_other) <= 200);
