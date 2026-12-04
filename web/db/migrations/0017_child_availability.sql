-- A child's weekly availability (when the child can have lessons), kept on the parent's private child record, and a
-- longer "convenient time" field on requests so the parent can send a copy of it to the specialist. Additive only.
--
-- availability: [{ "day": 1..7 (ISO, 1 = Monday), "start": minutes, "end": minutes }], sorted, without overlaps and on a
-- 30-minute grid (checked by the application, lib/cabinet/availability.ts); times are wall-clock in availability_tz.
--
-- Rollback:
--   ALTER TABLE child_profiles DROP COLUMN availability, DROP COLUMN availability_tz;
--   UPDATE service_requests SET contact_time = left(contact_time, 100) WHERE char_length(contact_time) > 100;
--   ALTER TABLE service_requests DROP CONSTRAINT service_requests_contact_time_check;
--   ALTER TABLE service_requests ADD CONSTRAINT service_requests_contact_time_check CHECK (char_length(contact_time) <= 100);

ALTER TABLE child_profiles
  ADD COLUMN availability    jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(availability) = 'array' AND jsonb_array_length(availability) <= 42),
  ADD COLUMN availability_tz text NOT NULL DEFAULT 'Asia/Tashkent'
    CHECK (availability_tz ~ '^[A-Za-z]+/[A-Za-z_]+$' AND char_length(availability_tz) <= 40);

ALTER TABLE service_requests DROP CONSTRAINT IF EXISTS service_requests_contact_time_check;
ALTER TABLE service_requests ADD CONSTRAINT service_requests_contact_time_check CHECK (char_length(contact_time) <= 300);
