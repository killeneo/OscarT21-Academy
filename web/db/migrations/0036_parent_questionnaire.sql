-- Questionnaire of a parent or legal representative (2026-12-06), and more about each child.
--   - parent_profiles: one row per account with the parent role. Name, district (free text; the city stays in
--     users.city), contacts with a switch each (shown only to a specialist the parent sent a request to, once that
--     sharing exists; never in a public catalog), the relation to the child, the family's goals and what the family
--     is ready to take part in (fixed slugs, checked here and in the application).
--   - child_profiles: the child's city (may differ from the parent's), interests and abilities, education and current
--     occupation (short free text; the form asks for no diagnosis, surname or contacts). Visible to the parent only.
-- Additive only.
--
-- Rollback:
--   DROP TABLE parent_profiles;
--   ALTER TABLE child_profiles DROP COLUMN city, DROP COLUMN interests, DROP COLUMN education;

CREATE TABLE parent_profiles (
  user_id            uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  first_name         text NOT NULL CHECK (char_length(first_name) BETWEEN 1 AND 60),
  last_name          text NOT NULL CHECK (char_length(last_name) BETWEEN 1 AND 60),
  district           text NOT NULL DEFAULT '' CHECK (char_length(district) <= 100),
  contact_phone      text NOT NULL CHECK (contact_phone ~ '^\+[0-9]{9,15}$'),
  contact_email      text NOT NULL CHECK (char_length(contact_email) BETWEEN 3 AND 254),
  show_contact_phone boolean NOT NULL DEFAULT false,
  show_contact_email boolean NOT NULL DEFAULT false,
  relation           text NOT NULL CHECK (relation IN ('mother', 'father', 'guardian', 'trustee', 'legal_rep', 'other_rep')),
  goals              text[] NOT NULL DEFAULT '{}' CHECK (goals <@ ARRAY['education', 'tutor', 'specialists', 'rehabilitation',
                       'socialization', 'career', 'employment', 'independent_living', 'family_support']::text[]),
  opportunities      text[] NOT NULL DEFAULT '{}' CHECK (opportunities <@ ARRAY['events', 'experience_exchange', 'communities',
                       'volunteering', 'initiatives', 'mentoring']::text[]),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE child_profiles
  ADD COLUMN city      text CHECK (city IS NULL OR city ~ '^[a-z_]{1,30}$'),
  ADD COLUMN interests text NOT NULL DEFAULT '' CHECK (char_length(interests) <= 500),
  ADD COLUMN education text NOT NULL DEFAULT '' CHECK (char_length(education) <= 500);
