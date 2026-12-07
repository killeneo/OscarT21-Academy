-- Who an organization works with (chosen at sign-up and in the organization profile): zero or more of the eight
-- groups of lib/profile/audiences.ts. About the organization's audience, not about a person; public once the
-- organization is approved. Additive only.
--
-- Rollback:
--   ALTER TABLE organizations DROP COLUMN audiences;

ALTER TABLE organizations
  ADD COLUMN audiences text[] NOT NULL DEFAULT '{}'
  CHECK (audiences <@ ARRAY['mobility', 'hearing', 'vision', 'intellectual', 'autism', 'cerebral_palsy', 'speech', 'invisible']::text[]);
