-- Which child needs a specialist works with: the same fixed list as a child's "what is important to know" (0026), minus
-- "other" (free text cannot be matched). Slugs only, checked by the application (lib/cabinet/validate.ts
-- SPECIALIST_NEEDS). Public on the specialist's profile ("works with children who ...") and used by the catalog: a
-- parent who ticks "take my child's needs into account" sees only specialists who ticked all of that child's needs.
-- Service detail, not part of the verified questionnaire, so it can change in any non-locked state. Additive only.
--
-- Rollback:
--   ALTER TABLE specialist_profiles DROP COLUMN child_needs;

ALTER TABLE specialist_profiles
  ADD COLUMN child_needs text[] NOT NULL DEFAULT '{}' CHECK (cardinality(child_needs) <= 12);
