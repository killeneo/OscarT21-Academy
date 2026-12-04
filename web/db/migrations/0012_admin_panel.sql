-- Basic administration panel (TZ section 8, MVP stage 2): categories editable by administrators, user suspension,
-- an audit log view. Only additive changes.
--
-- Rollback:
--   ALTER TABLE specialist_categories DROP COLUMN is_active, DROP COLUMN updated_at;
--   DROP INDEX users_created_idx;

-- A hidden category is no longer offered for new profiles, requests or filters; profiles that already use it keep it.
-- Categories are never deleted: profiles and requests reference them.
ALTER TABLE specialist_categories
  ADD COLUMN is_active  boolean NOT NULL DEFAULT true,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- The administrators' user list is ordered by sign-up date.
CREATE INDEX users_created_idx ON users (created_at DESC, id);
