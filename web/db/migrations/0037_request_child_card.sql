-- A parent may pass one child's card to the specialist with a request (2026-12-06, product owner's decision; ADR 0005).
--   - child_id: the parent's own child the request is about (checked by the application: own child, request not "for
--     self"). ON DELETE SET NULL: deleting the child stops the sharing.
--   - child_shared_at: when the parent ticked the consent to pass the card; required together with child_id.
-- The card itself is never copied: the specialist reads the child's current record through the request (name or
-- nickname, age, city, interests, education, the "important to know" notes), only while the request is not declined
-- or cancelled. Additive only.
--
-- Rollback:
--   ALTER TABLE service_requests DROP COLUMN child_id, DROP COLUMN child_shared_at;

ALTER TABLE service_requests
  ADD COLUMN child_id        uuid REFERENCES child_profiles (id) ON DELETE SET NULL,
  ADD COLUMN child_shared_at timestamptz,
  ADD CONSTRAINT service_requests_child_consent CHECK (child_id IS NULL OR child_shared_at IS NOT NULL);

CREATE INDEX service_requests_child_idx ON service_requests (child_id) WHERE child_id IS NOT NULL;
