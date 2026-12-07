-- Gender of a specialist (2026-12-06): asked in the questionnaire right after the birth year, "male" or "female".
-- It picks the illustrated figure shown in place of a photo (profile page, catalog card), so it is visible to everyone
-- who can see the profile. Nullable: profiles saved before keep NULL until edited. Additive only.
--
-- Rollback:
--   ALTER TABLE specialist_profiles DROP COLUMN gender;

ALTER TABLE specialist_profiles
  ADD COLUMN gender text CHECK (gender IN ('male', 'female'));
