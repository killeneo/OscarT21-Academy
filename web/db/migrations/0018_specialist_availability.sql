-- A specialist's weekly free time: when they can take regular lessons. Same format as a child's availability (0017):
-- [{ "day": 1..7 (ISO, 1 = Monday), "start": minutes, "end": minutes }], sorted, without overlaps, on a 30-minute grid
-- (checked by the application, lib/cabinet/availability.ts); times are wall-clock in availability_tz. Additive only.
--
-- It is not shown in the public profile: it is used only to offer a parent the free slots once a request is accepted.
--
-- Rollback:
--   ALTER TABLE specialist_profiles DROP COLUMN availability, DROP COLUMN availability_tz;

ALTER TABLE specialist_profiles
  ADD COLUMN availability    jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(availability) = 'array' AND jsonb_array_length(availability) <= 42),
  ADD COLUMN availability_tz text NOT NULL DEFAULT 'Asia/Tashkent'
    CHECK (availability_tz ~ '^[A-Za-z]+/[A-Za-z_]+$' AND char_length(availability_tz) <= 40);
