-- Profile badges (ADR 0012): icons a person picks in three groups — "my features and needs", "my way of communicating"
-- and "my professional roles". Additive only.
--
--   - One row per owner: an individual or a specialist about themself (child_id IS NULL), or a parent about one of
--     their children (child_id set; no professional roles for a child).
--   - Features and ways of communicating are health-related: they are kept only together with a separate consent
--     (version and time); a database check refuses them without it. Professional roles need no consent.
--   - show_in_profile is off by default. Off: only the owner sees the badges. On: a specialist's badges appear on their
--     catalog profile (signed-in users); an individual's or a child's appear to the specialist of their own requests.
--   - Rows go with the account or the child record (ON DELETE CASCADE). Contents are never logged.
--
-- Rollback:
--   DROP TABLE profile_badges;

CREATE TABLE profile_badges (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  child_id        uuid REFERENCES child_profiles (id) ON DELETE CASCADE,
  features        text[] NOT NULL DEFAULT '{}' CHECK (cardinality(features) <= 8),
  communication   text[] NOT NULL DEFAULT '{}' CHECK (cardinality(communication) <= 5),
  roles           text[] NOT NULL DEFAULT '{}' CHECK (cardinality(roles) <= 5),
  show_in_profile boolean NOT NULL DEFAULT false,
  consent_version text,
  consent_at      timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(features) + cardinality(communication) = 0 OR (consent_version IS NOT NULL AND consent_at IS NOT NULL)),
  CHECK (child_id IS NULL OR cardinality(roles) = 0)
);

CREATE UNIQUE INDEX profile_badges_self_key ON profile_badges (user_id) WHERE child_id IS NULL;
CREATE UNIQUE INDEX profile_badges_child_key ON profile_badges (child_id) WHERE child_id IS NOT NULL;
