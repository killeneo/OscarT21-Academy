-- 2026-12-07: gender for every person profile, and Kyrgyz (ky) and Kazakh (kk) interface languages.
--
-- users.gender: "male" or "female", asked in the parent questionnaire and the individual profile (the specialist
-- questionnaire keeps its own specialist_profiles.gender for the catalog, and the app writes both). It picks the
-- figure shown in place of a photo. Copied from the specialist profile where one exists. Nullable: accounts saved
-- before keep NULL until edited.
--
-- users.locale and the cached chat translations accept the two new languages. Additive only.
--
-- Rollback:
--   ALTER TABLE users DROP COLUMN gender;
--   ALTER TABLE users DROP CONSTRAINT users_locale_check,
--     ADD CONSTRAINT users_locale_check CHECK (locale IS NULL OR locale IN ('ru', 'uz', 'uz-cyrl', 'kaa', 'en'));
--   DELETE FROM request_message_translations WHERE target_lang IN ('ky', 'kk');
--   ALTER TABLE request_message_translations DROP CONSTRAINT request_message_translations_target_lang_check,
--     ADD CONSTRAINT request_message_translations_target_lang_check CHECK (target_lang IN ('ru', 'en', 'uz', 'uzbcyr'));
--   (users whose locale is 'ky' or 'kk' must be set to NULL first.)

ALTER TABLE users
  ADD COLUMN gender text CHECK (gender IN ('male', 'female'));

UPDATE users u SET gender = s.gender
  FROM specialist_profiles s
 WHERE s.user_id = u.id AND s.gender IS NOT NULL;

ALTER TABLE users DROP CONSTRAINT users_locale_check,
  ADD CONSTRAINT users_locale_check CHECK (locale IS NULL OR locale IN ('ru', 'uz', 'uz-cyrl', 'kaa', 'en', 'ky', 'kk'));

ALTER TABLE request_message_translations DROP CONSTRAINT request_message_translations_target_lang_check,
  ADD CONSTRAINT request_message_translations_target_lang_check CHECK (target_lang IN ('ru', 'en', 'uz', 'uzbcyr', 'ky', 'kk'));
