-- Fuller specialist questionnaire (2026-12-06). Additive only.
--
--   - First and last name instead of one "name for the profile". display_name stays (the catalog, search, requests and
--     the duplicate-name check read it) and is written by the application as "first last". Existing profiles get the
--     old display name as the first name and an empty last name; the form asks for the last name on the next save of
--     a draft. Like display_name, the names are checked by the moderator and locked once in review.
--   - Birth year, optional; shown on the profile only when the specialist ticks show_birth_year (off by default).
--   - Public contacts (phone, Telegram, e-mail), optional. Product decision: shown to every signed-in user on a
--     published profile, like the rest of the profile. Never taken from the users table.
--   - Skills and competences, professional interests: free text shown on the profile.
--   - Photo: files in the private store (lib/verification/storage.ts, area "photos"), named by id only. A new upload
--     waits in photo_pending_id until a moderator approves it; only photo_id is ever shown to others.
--   - profile_badges.conditions: technical and organizational conditions a person needs (e.g. a ramp, captions). It
--     is health-related, so it is kept only with the same separate consent as features (ADR 0012) and shown only with
--     show_in_profile.
--   - person_role 'project_participant': takes part in social and educational projects. Not a professional role.
--
-- Rollback (after deploying the previous code):
--   DELETE FROM user_roles WHERE role = 'project_participant';  -- the enum value itself cannot be dropped; it is unused
--   ALTER TABLE profile_badges DROP CONSTRAINT profile_badges_conditions_consent, DROP COLUMN conditions;
--   ALTER TABLE specialist_profiles DROP COLUMN first_name, DROP COLUMN last_name, DROP COLUMN birth_year,
--     DROP COLUMN show_birth_year, DROP COLUMN contact_phone, DROP COLUMN contact_telegram, DROP COLUMN contact_email,
--     DROP COLUMN skills, DROP COLUMN interests, DROP COLUMN photo_id, DROP COLUMN photo_pending_id;
--   (photo files under DOCUMENT_STORAGE_DIR/photos can then be deleted.)

ALTER TYPE person_role ADD VALUE IF NOT EXISTS 'project_participant';

ALTER TABLE specialist_profiles
  ADD COLUMN first_name       text NOT NULL DEFAULT '' CHECK (char_length(first_name) <= 60),
  ADD COLUMN last_name        text NOT NULL DEFAULT '' CHECK (char_length(last_name) <= 60),
  ADD COLUMN birth_year       smallint CHECK (birth_year IS NULL OR birth_year BETWEEN 1920 AND 2100),
  ADD COLUMN show_birth_year  boolean NOT NULL DEFAULT false,
  ADD COLUMN contact_phone    text NOT NULL DEFAULT '' CHECK (contact_phone = '' OR contact_phone ~ '^\+[0-9]{9,15}$'),
  ADD COLUMN contact_telegram text NOT NULL DEFAULT '' CHECK (contact_telegram = '' OR contact_telegram ~ '^[A-Za-z][A-Za-z0-9_]{4,31}$'),
  ADD COLUMN contact_email    text NOT NULL DEFAULT '' CHECK (char_length(contact_email) <= 254),
  ADD COLUMN skills           text NOT NULL DEFAULT '' CHECK (char_length(skills) <= 1000),
  ADD COLUMN interests        text NOT NULL DEFAULT '' CHECK (char_length(interests) <= 500),
  ADD COLUMN photo_id         uuid,
  ADD COLUMN photo_pending_id uuid;

UPDATE specialist_profiles SET first_name = left(display_name, 60) WHERE first_name = '';

ALTER TABLE profile_badges
  ADD COLUMN conditions text NOT NULL DEFAULT '' CHECK (char_length(conditions) <= 500),
  ADD CONSTRAINT profile_badges_conditions_consent CHECK (conditions = '' OR (consent_version IS NOT NULL AND consent_at IS NOT NULL));
