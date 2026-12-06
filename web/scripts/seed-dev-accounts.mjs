// Development-only: real (not demo) accounts to try the request flow end to end. Never run against production.
//   npm run db:seed-accounts
// Creates (or refreshes) synthetic accounts on the reserved .test domain, so no letter can leave Mailpit:
//   - specialist.dev@example.test: a confirmed, published specialist profile with services (can receive requests);
//   - parent.dev@example.test:     a parent who can send requests;
//   - multi.dev@example.test:      one person with several roles (learner, looking for a specialist, expert, mentor;
//                                  ADR 0013), without a professional profile yet.
// No passwords are set. Use "Забыли пароль?" on the login page: the link arrives in Mailpit (http://localhost:8025).
import pg from "pg";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to create development accounts in production.");
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (see web/.env.example).");
  process.exit(1);
}

const SPECIALIST = "specialist.dev@example.test";
const PARENT = "parent.dev@example.test";
const MULTI = "multi.dev@example.test";

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("BEGIN");
  // A person account with exactly `roles` (ADR 0013); users.role is kept in step by a database trigger.
  const upsertPerson = async (email, name, roles) => {
    const { rows } = await client.query(
      `INSERT INTO users (email, email_verified_at, display_name, account_kind, status, privacy_consent_at, privacy_consent_version,
                          onboarding_completed_at, city, locale)
       VALUES ($1, now(), $2, 'person', 'active', now(), 'dev-seed', now(), 'tashkent', 'ru')
       ON CONFLICT (email) WHERE email IS NOT NULL DO UPDATE SET display_name = $2, account_kind = 'person', status = 'active',
         email_verified_at = coalesce(users.email_verified_at, now()), updated_at = now()
       RETURNING id`,
      [email, name],
    );
    const id = rows[0].id;
    await client.query("DELETE FROM user_roles WHERE user_id = $1 AND NOT (role = ANY ($2::person_role[]))", [id, roles]);
    await client.query("INSERT INTO user_roles (user_id, role) SELECT $1, unnest($2::person_role[]) ON CONFLICT DO NOTHING", [id, roles]);
    return id;
  };

  const specId = await upsertPerson(SPECIALIST, "Нигора Тестова", ["specialist"]);
  await upsertPerson(PARENT, "Родитель Тестовый", ["parent"]);
  await upsertPerson(MULTI, "Азиз Тестов", ["learner", "client", "expert", "mentor"]);

  const { rows } = await client.query(
    `INSERT INTO specialist_profiles
       (user_id, display_name, category, headline, bio, city, formats, price_from, price_to, experience_years, age_min,
        age_max, education, workplace, qualification, rating_avg, reviews_count, popularity, verification_status,
        is_published, is_demo)
     VALUES ($1, 'Нигора Тестова', 'speech_therapist', 'Логопед для детей 3–10 лет: запуск речи и звукопроизношение',
             $2, 'tashkent', '{online,offline}', 150000, 250000, 8, 3, 10,
             'ТГПУ им. Низами, логопедия, 2016', 'Центр развития речи (тестовые данные)', 'Курс по нейропсихологии, 2023',
             0, 0, 100, 'confirmed', true, false)
     ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, headline = EXCLUDED.headline,
       bio = EXCLUDED.bio, verification_status = 'confirmed', is_published = true, is_demo = false, updated_at = now()
     RETURNING id`,
    [specId, "Тестовый профиль для разработки: на него можно отправить заявку.\nЗанятия в игровой форме, домашние задания для семьи."],
  );
  const profileId = rows[0].id;

  await client.query("DELETE FROM specialist_services WHERE specialist_profile_id = $1", [profileId]);
  for (const [title, description, format, price, minutes] of [
    ["Первичная консультация", "Знакомство, диагностика речи, план занятий.", "any", 150000, 45],
    ["Индивидуальное занятие", "Занятие с ребёнком и рекомендации родителям.", "offline", 200000, 60],
    ["Онлайн-занятие", "Занятие по видеосвязи, материалы присылаю заранее.", "online", 170000, 45],
  ]) {
    await client.query(
      "INSERT INTO specialist_services (specialist_profile_id, title, description, format, price, duration_minutes) VALUES ($1, $2, $3, $4, $5, $6)",
      [profileId, title, description, format, price, minutes],
    );
  }
  await client.query("COMMIT");
  console.log(`specialist: ${SPECIALIST} (profile /ru/specialists/${profileId})`);
  console.log(`parent:     ${PARENT}`);
  console.log(`multi-role: ${MULTI} (learner, client, expert, mentor)`);
  console.log('Set a password with "Забыли пароль?" on /ru/login; the link arrives in Mailpit: http://localhost:8025');
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  await client.end();
}
