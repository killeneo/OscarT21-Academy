-- Each public contact of a specialist gets its own "show in my profile" switch (2026-12-06), like the birth year.
-- Off by default for new profiles; contacts already typed in keep being shown (they were public until now).
-- Birth year and phone become required to send the questionnaire for review (checked by the application, not here,
-- so drafts and older profiles stay valid). Additive only.
--
-- Rollback:
--   ALTER TABLE specialist_profiles DROP COLUMN show_contact_phone, DROP COLUMN show_contact_telegram,
--     DROP COLUMN show_contact_email;

ALTER TABLE specialist_profiles
  ADD COLUMN show_contact_phone    boolean NOT NULL DEFAULT false,
  ADD COLUMN show_contact_telegram boolean NOT NULL DEFAULT false,
  ADD COLUMN show_contact_email    boolean NOT NULL DEFAULT false;

UPDATE specialist_profiles
   SET show_contact_phone = contact_phone <> '',
       show_contact_telegram = contact_telegram <> '',
       show_contact_email = contact_email <> ''
 WHERE contact_phone <> '' OR contact_telegram <> '' OR contact_email <> '';
