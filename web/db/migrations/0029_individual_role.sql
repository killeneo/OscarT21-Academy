-- Role "individual": an adult who looks for help and learns for themself (ADR 0011). Additive only.
--
--   - user_role gets the value 'individual'. It is a self-service role like 'parent' (lib/auth/roles.ts CLIENT_ROLES):
--     requests, chat, lessons, diary, favourites, history and complaints, but no child records.
--   - individual_profiles: optional, private notes about what is important to know, from the same fixed,
--     non-diagnostic list as a child's needs (lib/cabinet/validate.ts SELF_NEEDS). Only with a separate consent whose
--     version and time are kept; the owner can clear them at any time, and they go with the account (ON DELETE
--     CASCADE). Never shown to specialists, moderators or publicly.
--   - lesson_slot_holds.learner_user_id: an individual books lessons for themself (lesson_series.child_id stays NULL);
--     the unique index stops them from being booked twice at the same time, like the child index does for children.
--   - users.a11y_prefs: the accessibility panel's settings (text size, contrast, motion, links) of a signed-in user,
--     so they follow the user to other devices. Any role; NULL means "not saved".
--
-- Rollback (PostgreSQL cannot drop an enum value, so the type is rebuilt):
--   ALTER TABLE users DROP COLUMN a11y_prefs;
--   DROP INDEX lesson_slot_holds_learner_key; ALTER TABLE lesson_slot_holds DROP COLUMN learner_user_id;
--   DROP TABLE individual_profiles;
--   UPDATE users SET role = 'parent' WHERE role = 'individual';   -- or suspend those accounts, as decided then
--   ALTER TABLE users ALTER COLUMN role DROP DEFAULT;
--   ALTER TYPE user_role RENAME TO user_role_old;
--   CREATE TYPE user_role AS ENUM ('parent', 'specialist', 'organization', 'moderator', 'admin');
--   ALTER TABLE users ALTER COLUMN role TYPE user_role USING role::text::user_role;
--   ALTER TABLE users ALTER COLUMN role SET DEFAULT 'parent';
--   DROP TYPE user_role_old;
--   (any other column of type user_role must be converted the same way; at 0029 users.role is the only one)

ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'individual';

CREATE TABLE individual_profiles (
  user_id               uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  needs                 text[] NOT NULL DEFAULT '{}' CHECK (cardinality(needs) <= 12),
  needs_consent_version text,
  needs_consent_at      timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- Notes are kept only together with the consent they were given under.
  CHECK (cardinality(needs) = 0 OR (needs_consent_version IS NOT NULL AND needs_consent_at IS NOT NULL))
);

ALTER TABLE lesson_slot_holds ADD COLUMN learner_user_id uuid REFERENCES users (id) ON DELETE CASCADE;
CREATE UNIQUE INDEX lesson_slot_holds_learner_key ON lesson_slot_holds (learner_user_id, cell) WHERE learner_user_id IS NOT NULL;

ALTER TABLE users ADD COLUMN a11y_prefs jsonb CHECK (a11y_prefs IS NULL OR (jsonb_typeof(a11y_prefs) = 'object' AND pg_column_size(a11y_prefs) <= 512));
