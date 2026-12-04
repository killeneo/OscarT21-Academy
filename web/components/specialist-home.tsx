import type { SessionUser } from "@/lib/auth/session";
import { getMessages, type Locale } from "@/lib/i18n";
import { getSpecialistAvailability } from "@/lib/lessons/availability-service";
import { listActiveSeries } from "@/lib/lessons/service";
import { listCategories } from "@/lib/search/specialists";
import { AppHeader } from "./app-header";
import { ArrowIcon } from "./icons";
import { LessonsCalendar } from "./lessons-calendar";
import cabinet from "./cabinet.module.css";
import styles from "./lessons.module.css";

/**
 * The specialist's start page: the week of regular lessons with their students and the next lesson. Only series of
 * the specialist's own profile are loaded; students are shown the way the parent labelled them (no names, no
 * diagnoses).
 */
export async function SpecialistHome({ lang, user }: { lang: Locale; user: SessionUser }) {
  const m = getMessages(lang);
  const l = m.lessons;
  const [series, free, categories] = await Promise.all([listActiveSeries(user.id), getSpecialistAvailability(user.id), listCategories({ includeHidden: true })]);
  const mine = series.filter((s) => s.side === "specialist");
  const categoryName = (slug: string) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (c.name[lang] ?? c.name.ru) : slug;
  };
  const viewTz = free?.timezone ?? mine[0]?.timezone ?? "Asia/Tashkent";

  return (
    <>
      <a className="skip-link" href="#main">
        {m.common.skipToContent}
      </a>
      <AppHeader lang={lang} brand={m.common.brand} displayName={user.displayName} userId={user.id} role={user.role} m={m} current="home" />
      <main id="main" className={cabinet.page}>
        <header className={cabinet.top}>
          <div>
            <p className={cabinet.eyebrow}>{m.cabinet.eyebrow}</p>
            <h1 className={cabinet.hello}>{l.homeTitle}</h1>
            <p className={cabinet.subtitle}>{l.homeSubtitle}</p>
          </div>
          <a href={`/${lang}/account`} className={cabinet.primary}>
            {m.search.navAccount} <ArrowIcon className={cabinet.arrow} />
          </a>
        </header>

        {!free || free.slots.length === 0 ? (
          <p className={styles.muted} style={{ marginBottom: 16 }}>
            {l.setFreeTime} <a href={`/${lang}/account#free-time`}>{l.availability.open}</a>
          </p>
        ) : null}

        <section className={styles.section} aria-labelledby="week-title">
          <h2 id="week-title" className={styles.sectionTitle}>
            {l.weekTitle}
          </h2>
          {mine.length === 0 ? <p className={styles.muted}>{l.emptySpecialist}</p> : null}
          <LessonsCalendar lang={lang} m={m} series={mine} viewTz={viewTz} side="specialist" categoryName={categoryName} />
        </section>
      </main>
    </>
  );
}
