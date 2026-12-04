-- MVP cabinets (TZ modules 3, 4 and 7): several services per specialist, the parent's children / favourites / viewing
-- history, and organization profiles published after a moderator's approval. Additive only.
--
-- Rollback:
--   DROP TABLE specialist_services, favorite_specialists, profile_views, child_profiles;
--   ALTER TABLE organizations DROP COLUMN description, DROP COLUMN address, DROP COLUMN phone, DROP COLUMN website,
--     DROP COLUMN public_email, DROP COLUMN services, DROP COLUMN programs, DROP COLUMN status,
--     DROP COLUMN status_reason, DROP COLUMN submitted_at;
--   DROP TYPE organization_status;
--   (and restore the notifications kind check from 0013)

-- Module 3: one specialist, several services with their own price and format.
CREATE TABLE specialist_services (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  title                 text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description           text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  format                text NOT NULL CHECK (format IN ('online', 'offline', 'any')),
  price                 integer NOT NULL CHECK (price BETWEEN 0 AND 100000000),
  duration_minutes      smallint CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 10 AND 480),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX specialist_services_profile_idx ON specialist_services (specialist_profile_id, created_at, id);

-- Module 4: favourites and viewing history of a parent. Both are private to the user.
CREATE TABLE favorite_specialists (
  user_id               uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  created_at            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, specialist_profile_id)
);
CREATE INDEX favorite_specialists_user_idx ON favorite_specialists (user_id, created_at DESC);

CREATE TABLE profile_views (
  user_id               uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  specialist_profile_id uuid NOT NULL REFERENCES specialist_profiles (id) ON DELETE CASCADE,
  viewed_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, specialist_profile_id)
);
CREATE INDEX profile_views_user_idx ON profile_views (user_id, viewed_at DESC);

-- Module 4: children. Minimal and never public: an optional short label chosen by the parent (not a name), the birth
-- year (the age follows from it) and the help directions. No names, diagnoses or documents.
CREATE TABLE child_profiles (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label          text NOT NULL DEFAULT '' CHECK (char_length(label) <= 40),
  birth_year     smallint NOT NULL CHECK (birth_year BETWEEN 2000 AND 2100),
  directions     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(directions) <= 10),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX child_profiles_parent_idx ON child_profiles (parent_user_id, created_at);

-- Module 7: the organization profile. Public only when a moderator approved it; contacts are the organization's own
-- public contacts (not a person's).
CREATE TYPE organization_status AS ENUM ('draft', 'pending', 'approved', 'rejected', 'blocked');
ALTER TABLE organizations
  ADD COLUMN description   text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  ADD COLUMN address       text NOT NULL DEFAULT '' CHECK (char_length(address) <= 200),
  ADD COLUMN phone         text NOT NULL DEFAULT '' CHECK (phone = '' OR phone ~ '^\+[0-9]{9,15}$'),
  ADD COLUMN website       text NOT NULL DEFAULT '' CHECK (website = '' OR (website ~ '^https://[^\s<>"]+$' AND char_length(website) <= 200)),
  ADD COLUMN public_email  text NOT NULL DEFAULT '' CHECK (char_length(public_email) <= 254),
  ADD COLUMN services      text NOT NULL DEFAULT '' CHECK (char_length(services) <= 2000),
  ADD COLUMN programs      text NOT NULL DEFAULT '' CHECK (char_length(programs) <= 2000),
  ADD COLUMN status        organization_status NOT NULL DEFAULT 'draft',
  ADD COLUMN status_reason text NOT NULL DEFAULT '' CHECK (char_length(status_reason) <= 1000),
  ADD COLUMN submitted_at  timestamptz;
CREATE INDEX organizations_public_idx ON organizations (city, name) WHERE status = 'approved';
CREATE INDEX organizations_queue_idx ON organizations (status, submitted_at);

-- Organization owners are told about moderators' decisions like specialists are.
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('request_new', 'request_status', 'verification_decision', 'organization_decision'));
